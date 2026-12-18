package dev.esmeringhoy.mobile

import android.content.Context
import android.net.Uri
import android.os.Handler
import android.os.Looper
import androidx.media3.common.MediaItem
import androidx.media3.common.Player
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.cache.CacheDataSink
import androidx.media3.datasource.cache.CacheDataSource
import androidx.media3.datasource.cache.LeastRecentlyUsedCacheEvictor
import androidx.media3.datasource.cache.SimpleCache
import androidx.media3.datasource.okhttp.OkHttpDataSource
import androidx.media3.database.StandaloneDatabaseProvider
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import okhttp3.OkHttpClient
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicLong

/**
 * Playback pipeline.
 *
 * The C++ engine's MediaCodec stack never produced audio on device, so audio
 * runs through ExoPlayer. It does not stream the proxy directly: a long-lived
 * connection to `/api/stream` is reset by Cloudflare mid-track, which is what
 * made playback stop or stall after 30–60 s.
 *
 * Instead a track is fetched the way the desktop engine does it — 1 MiB range
 * requests, short-lived, resumable — into `filesDir/tracks/<id>.m4a`, and
 * ExoPlayer plays the local file. If the download cannot complete (proxy
 * refuses ranges, no network), it falls back to streaming the URL so the app
 * degrades instead of going silent.
 *
 * `state()` returns the JSON src/services/engine.ts parses, and the same
 * player:* events are emitted so the notification, MediaSession and React
 * Native all mirror one source.
 */
class ExoEngine(private val context: Context, private val baseUrl: String) {

    companion object {
        private const val USER_AGENT = "Esmeringhoy-Android/1.0"
        private const val CHUNK_BYTES = 1L shl 20
        private val JSON_MEDIA_TYPE = "application/json; charset=utf-8".toMediaType()
        private const val MAX_TRACKS_BYTES = 1_500L * 1024 * 1024
        // The next queued track is fetched this early so it is on disk before
        // the current one ends.
        private const val PREFETCH_WINDOW_MS = 40_000L
    }

    private val main = Handler(Looper.getMainLooper())

    @Volatile private var tracksLimit = MAX_TRACKS_BYTES

    // Downloads and queue commands block on HTTP. They never run on the main
    // thread, or a skip would turn into an ANR while the server answers.
    private val io = Executors.newSingleThreadExecutor { runnable ->
        Thread(runnable, "exo-commands")
    }

    @Volatile private var token: String? = null
    @Volatile private var visitorData: String? = null
    // Signed CDN URLs, one resolve each and valid for hours: keeping them turns
    // a repeat tap into a connect instead of a handshake with YouTube.
    private val urls = java.util.concurrent.ConcurrentHashMap<String, String>()
    @Volatile private var streaming = false
    @Volatile private var streamRetries = 0
    @Volatile private var volume = 0.7f
    @Volatile private var track: JSONObject? = null
    @Volatile private var status: String = "idle"
    // Mirrored from the player on the main thread. state() and the session
    // callbacks run elsewhere and must never touch ExoPlayer: it throws
    // "Player is accessed on the wrong thread".
    @Volatile private var posMs: Long = 0
    @Volatile private var durMs: Long = 0
    @Volatile private var advancing = false
    private var tickCount = 0

    // Bumped on every load/stop; a download that sees a newer generation
    // abandons its part file.
    private val loadGeneration = AtomicLong(0)

    // Prefetch bookkeeping: one attempt per window per track, retried at most
    // every ten seconds inside it.
    @Volatile private var prefetchFor: String? = null
    @Volatile private var prefetchAt = 0L
    private val prefetching = java.util.concurrent.ConcurrentHashMap.newKeySet<String>()

    private val tracksDir = File(context.filesDir, "tracks").apply { mkdirs() }

    private val httpClient = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(60, TimeUnit.SECONDS)
        .retryOnConnectionFailure(true)
        .build()

    private val ticker = object : Runnable {
        override fun run() {
            val p = player ?: return
            posMs = p.currentPosition.coerceAtLeast(0)
            durMs = p.duration.coerceAtLeast(0)
            tickCount++
            if (tickCount % 4 == 0) {
                emitPosition()
                maybePrefetch()
            }
            main.postDelayed(this, 250)
        }
    }

    @Volatile private var player: ExoPlayer? = null
    private var cache: SimpleCache? = null

    fun setToken(value: String?) {
        token = value
    }

    fun setVolume(value: Float) {
        volume = value
        onMain { player?.volume = value }
    }

    private fun onMain(block: () -> Unit) {
        if (Looper.myLooper() == Looper.getMainLooper()) block() else main.post(block)
    }

    private fun build(): ExoPlayer {
        val http = OkHttpDataSource.Factory(httpClient).apply {
            setUserAgent(USER_AGENT)
            token?.let { setDefaultRequestProperties(mapOf("authorization" to "Bearer $it")) }
        }

        // Local files skip the network; the cache only matters for the
        // streaming fallback and for partial reads while a file is written.
        fun open(dir: String): SimpleCache = SimpleCache(
            File(context.cacheDir, dir),
            LeastRecentlyUsedCacheEvictor(512L * 1024 * 1024),
            StandaloneDatabaseProvider(context),
        )

        // A second SimpleCache on the same folder throws on the main thread and
        // takes the app with it; degrade to a spare folder instead of crashing.
        val store = cache ?: runCatching { open("media") }
            .getOrElse { error ->
                android.util.Log.w("ExoEngine", "cache folder busy, using spare", error)
                open("media2")
            }
            .also { cache = it }

        val cached = CacheDataSource.Factory()
            .setCache(store)
            .setUpstreamDataSourceFactory(http)
            .setCacheWriteDataSinkFactory(CacheDataSink.Factory().setCache(store))
            .setFlags(CacheDataSource.FLAG_IGNORE_CACHE_ON_ERROR)

        val loadControl = DefaultLoadControl.Builder()
            .setBufferDurationsMs(20_000, 120_000, 1_000, 2_000)
            .build()

        // DefaultDataSource is what routes file:// items to the file source and
        // http(s) items through the cache: handing CacheDataSource straight to
        // the media source factory sends local files to OkHttp and fails with
        // "Malformed URL".
        val created = ExoPlayer.Builder(context)
            .setMediaSourceFactory(DefaultMediaSourceFactory(DefaultDataSource.Factory(context, cached)))
            .setLoadControl(loadControl)
            .build()
        created.volume = volume
        created.addListener(object : Player.Listener {
            override fun onPlaybackStateChanged(state: Int) {
                when (state) {
                    Player.STATE_BUFFERING -> status = "loading"
                    Player.STATE_READY -> status = if (created.isPlaying) "playing" else "paused"
                    Player.STATE_ENDED -> {
                        status = "idle"
                        // The server owns the queue: report the end and play
                        // whatever it names next.
                        onEnded()
                    }
                    else -> status = "idle"
                }
            }

            override fun onIsPlayingChanged(isPlaying: Boolean) {
                if (status != "loading" && status != "idle") {
                    status = if (isPlaying) "playing" else "paused"
                }
                emitPosition()
            }

            override fun onPlayerError(error: androidx.media3.common.PlaybackException) {
                status = "idle"
                // A half-written or refused local file heals by being removed;
                // the next play re-downloads it.
                dropLocalCopy()
                // googlevideo refuses a signed URL at random (a 403 for one
                // range on one URL and not on the next), so a stream that dies
                // gets a fresh URL before the track is called dead.
                val id = track?.optString("videoId").orEmpty()
                if (streaming && id.isNotEmpty() && streamRetries < 4) {
                    streamRetries++
                    android.util.Log.w("ExoEngine", "stream retry $streamRetries for $id")
                    visitorData = null
                    urls.remove(id)
                    stream(id)
                    return
                }
                EngineEvents.emit(
                    "player:error",
                    JSONObject().put("message", error.errorCodeName).toString(),
                )
            }
        })
        player = created
        main.post(ticker)
        return created
    }

    private fun emitPosition() {
        EngineEvents.emit(
            "player:position",
            JSONObject()
                .put("pos", posMs / 1000.0)
                .put("duration", durMs / 1000.0)
                .put("state", status)
                .toString(),
        )
    }

    fun load(trackJson: String): Boolean {
        return try {
            val json = JSONObject(trackJson)
            val videoId = json.optString("videoId")
            if (videoId.isEmpty()) return false
            track = json
            status = "loading"
            posMs = 0
            durMs = (json.optDouble("duration", 0.0) * 1000).toLong()
            EngineEvents.emit(
                "player:track-changed",
                JSONObject()
                    .put("track", json)
                    .put("duration", json.optDouble("duration", 0.0))
                    .toString(),
            )
            val generation = loadGeneration.incrementAndGet()
            streaming = false
            streamRetries = 0
            io.execute { prepareAndPlay(generation, videoId) }
            true
        } catch (error: Throwable) {
            android.util.Log.e("ExoEngine", "load failed", error)
            false
        }
    }

    /**
     * A cached file plays instantly; anything else streams the moment its URL
     * is known while the download fills the cache underneath. Waiting for a
     * whole file before the first note is what made a tap feel slow.
     */
    private fun prepareAndPlay(generation: Long, videoId: String) {
        if (generation != loadGeneration.get()) return

        val cached = File(tracksDir, "$videoId.m4a").takeIf { it.length() > 0 }
        if (cached != null) {
            playFile(cached)
            return
        }

        stream(videoId)
    }

    /**
     * Resolves signed URLs for tracks that are already on screen, so tapping
     * one is a connect rather than a round trip to YouTube first.
     */
    fun warmUrls(tracksJson: String) {
        io.execute {
            val list = runCatching { JSONArray(tracksJson) }.getOrNull() ?: return@execute
            for (index in 0 until minOf(list.length(), 8)) {
                val id = list.optJSONObject(index)?.optString("videoId").orEmpty()
                if (id.isEmpty() || urls.containsKey(id)) continue
                if (File(tracksDir, "$id.m4a").length() > 0) continue
                fetchStreamUrl(id)
            }
        }
    }

    /**
     * Track file on disk, downloading it when it is not there yet.
     *
     * A part file from an earlier attempt is resumed rather than discarded: the
     * proxy resets long connections, and re-fetching a whole track for one
     * dropped chunk is what made playback feel slow.
     */
    private fun ensureCached(generation: Long, videoId: String, discardOnAbort: Boolean = true): File? {
        File(tracksDir, "$videoId.m4a").takeIf { it.length() > 0 }?.let { return it }

        val part = File(tracksDir, "$videoId.part")
        val complete = download(generation, videoId, part)
        if (generation != loadGeneration.get()) {
            // A prefetch keeps its part file so the next attempt resumes it.
            if (discardOnAbort) part.delete()
            return null
        }
        if (complete && part.length() > 0) {
            val target = File(tracksDir, "$videoId.m4a")
            target.delete()
            if (part.renameTo(target)) {
                android.util.Log.i("ExoEngine", "cached $videoId (${target.length()} bytes)")
                trimTracks(target)
                return target
            }
        }
        part.delete()
        return null
    }

    /**
     * Warms the next queued track in the final 40 s of the current one. The
     * server owns the queue, so the id comes from /api/state (`nextId`), and
     * every downloaded file goes through the same cache limit and resume path.
     *
     * shortcut: prefetch only covers the plain queue (the server sends no
     * nextId while a playlist or shuffle owns playback), <add playlist
     * prefetching when the server exposes its next track there too>.
     */
    private fun maybePrefetch() {
        val current = track?.optString("videoId").orEmpty()
        if (current.isEmpty() || durMs <= 0) return
        val remaining = durMs - posMs
        if (remaining > PREFETCH_WINDOW_MS || remaining <= 0) return
        val now = System.currentTimeMillis()
        if (prefetchFor == current && now - prefetchAt < 10_000) return
        prefetchFor = current
        prefetchAt = now
        io.execute { prefetchNext(current) }
    }

    private fun prefetchNext(current: String) {
        val next = fetchNextId() ?: return
        if (next.isEmpty() || next == current) return
        if (File(tracksDir, "$next.m4a").length() > 0) return
        if (!prefetching.add(next)) return
        try {
            val file = ensureCached(loadGeneration.get(), next, discardOnAbort = false)
            if (file != null) android.util.Log.i("ExoEngine", "prefetched $next")
        } finally {
            prefetching.remove(next)
        }
    }

    private fun fetchNextId(): String? {
        if (token == null) return null
        return try {
            val request = Request.Builder()
                .url("$baseUrl/api/state")
                .header("user-agent", USER_AGENT)
                .header("authorization", "Bearer ${token}")
                .build()
            httpClient.newCall(request).execute().use { response ->
                if (!response.isSuccessful) return null
                val body = response.body?.string() ?: return null
                JSONObject(body).optString("nextId", "").ifEmpty { null }
            }
        } catch (error: Throwable) {
            android.util.Log.w("ExoEngine", "nextId lookup failed", error)
            null
        }
    }

    private fun download(generation: Long, videoId: String, part: File): Boolean {
        var offset = if (part.exists()) part.length() else 0L
        var failures = 0
        // The proxy only ever serves the first megabyte of a track: the CDN
        // refuses Cloudflare's egress IP after that. The bytes have to come
        // from the phone's own connection, so the server hands over a signed
        // URL and the chunks are fetched from the CDN directly. The proxy URL
        // stays as the fallback for a server that has no /api/stream-url yet.
        var direct = fetchStreamUrl(videoId)
        var refreshes = 0
        // Known from the first content-range and used to tell a finished file
        // from one that stopped because a request was refused.
        var totalBytes = -1L
        try {
            java.io.FileOutputStream(part, true).use { out ->
                while (true) {
                    if (generation != loadGeneration.get()) {
                        return false
                    }
                    var done = false
                    var stop = false
                    var retry = false
                    try {
                        val source = direct ?: "$baseUrl/api/stream/$videoId?codec=aac"
                        val request = Request.Builder()
                            .url(source)
                            .header("user-agent", USER_AGENT)
                            .header("range", "bytes=$offset-${offset + CHUNK_BYTES - 1}")
                            .apply { token?.let { header("authorization", "Bearer $it") } }
                            .build()

                        httpClient.newCall(request).execute().use { response ->
                            if (response.code == 416) {
                                android.util.Log.w("ExoEngine", "chunk $offset: 416 range unsatisfiable")
                                stop = true
                                return@use
                            }
                            if (!response.isSuccessful) {
                                // The proxy explains itself in the body ("upstream
                                // 403", "resolve failed: …"); that text is the only
                                // way to tell a dead URL from a YouTube refusal.
                                val why = runCatching {
                                    response.body?.string()?.take(160)
                                }.getOrNull().orEmpty()
                                android.util.Log.w(
                                    "ExoEngine",
                                    "stream HTTP ${response.code} at $offset: $why",
                                )
                                // A signed URL expires (about six hours) and a
                                // fresh one costs one request, so re-resolve
                                // before giving the track up.
                                if (refreshes < 12) {
                                    refreshes++
                                    direct = fetchStreamUrl(videoId, fresh = true)
                                    retry = direct != null
                                }
                                stop = !retry
                                return@use
                            }
                            val bytes = response.body?.bytes() ?: run {
                                android.util.Log.w("ExoEngine", "chunk $offset: no body, code=${response.code}")
                                stop = true
                                return@use
                            }
                            if (bytes.isEmpty()) {
                                stop = true
                                return@use
                            }
                            out.write(bytes)
                            out.flush()
                            offset += bytes.size
                            failures = 0
                            val cr = response.header("content-range")
                                ?.substringAfterLast('/')?.toLongOrNull() ?: -1L
                            if (cr > 0) totalBytes = cr
                            if (response.code == 200) totalBytes = offset
                            if (totalBytes > 0 && offset >= totalBytes) done = true
                            else if (bytes.size < CHUNK_BYTES) done = true
                        }
                    } catch (error: Throwable) {
                        // Connection reset mid-chunk: resume from `offset`.
                        failures++
                        android.util.Log.w("ExoEngine", "chunk failed at $offset ($failures)", error)
                        if (refreshes < 12) {
                            refreshes++
                            visitorData = null
                            direct = fetchStreamUrl(videoId, fresh = true)
                        }
                        if (failures >= 10) return false
                        try {
                            Thread.sleep(minOf(400L * failures, 2_500L))
                        } catch (_: InterruptedException) {
                            return false
                        }
                    }
                    if (done) return totalBytes <= 0 || offset >= totalBytes
                    // A part file is only worth keeping when it is the whole
                    // track; half a song plays until it runs out and cannot be
                    // resumed, because the player would call it complete.
                    if (stop) return totalBytes > 0 && offset >= totalBytes
                    // Anything else is "keep going": a chunk that filled but
                    // did not end the file leaves more to fetch.

                }
            }
        } catch (error: Throwable) {
            android.util.Log.w("ExoEngine", "download failed at $offset", error)
            return false
        }
        return false
    }

    private fun playFile(file: File) {
        onMain {
            val p = player ?: build()
            p.setMediaItem(MediaItem.fromUri(Uri.fromFile(file)))
            p.prepare()
            p.playWhenReady = true
            p.play()
        }
    }

    private fun stream(videoId: String) {
        io.execute {
            val source = fetchStreamUrl(videoId) ?: "$baseUrl/api/stream/$videoId?codec=aac"
            streaming = true
            onMain {
                val p = player ?: build()
                p.setMediaItem(MediaItem.fromUri(source))
                p.prepare()
                p.playWhenReady = true
                p.play()
            }
        }
    }

    /**
     * Signed CDN URL for a track, or null to fall back to the proxy.
     *
     * Resolved on the phone, not on the server. googlevideo binds a URL to the
     * IP that asked for it, and Cloudflare's egress IP only ever earns the
     * first megabyte of a track before YouTube starts answering 403. Asking
     * from the handset's own connection produces a URL that serves the whole
     * file, which is why the download below can fetch every chunk.
     */
    private fun fetchStreamUrl(videoId: String, fresh: Boolean = false): String? {
        if (!fresh) urls[videoId]?.let { return it }
        urls.remove(videoId)
        val resolved = resolveOnDevice(videoId) ?: resolveViaServer(videoId)
        if (resolved != null) urls[videoId] = resolved
        return resolved
    }

    private fun resolveOnDevice(videoId: String): String? {
        val vd = visitorData ?: obtainVisitorData()?.also { visitorData = it } ?: return null
        val client = JSONObject()
            .put("clientName", "VISIONOS")
            .put("clientVersion", "1.02.00")
            .put("hl", "en")
            .put("gl", "US")
            .put("visitorData", vd)
        val body = JSONObject()
            .put("context", JSONObject().put("client", client))
            .put("videoId", videoId)
            .put("contentCheckOk", true)
            .put("racyCheckOk", true)
        return try {
            val request = Request.Builder()
                .url("https://music.youtube.com/youtubei/v1/player?prettyPrint=false")
                .header("content-type", "application/json")
                .header("user-agent", USER_AGENT)
                .header("x-youtube-client-name", "101")
                .header("x-youtube-client-version", "1.02.00")
                .header("x-goog-visitor-id", vd)
                .post(body.toString().toRequestBody(JSON_MEDIA_TYPE))
                .build()
            httpClient.newCall(request).execute().use { response ->
                if (!response.isSuccessful) {
                    android.util.Log.w("ExoEngine", "player HTTP ${response.code} for $videoId")
                    return null
                }
                val json = JSONObject(response.body?.string() ?: return null)
                val formats = json.optJSONObject("streamingData")?.optJSONArray("adaptiveFormats")
                    ?: return null
                for (want in intArrayOf(140, 139, 251, 250, 249)) {
                    for (i in 0 until formats.length()) {
                        val format = formats.optJSONObject(i) ?: continue
                        if (format.optInt("itag") != want) continue
                        val url = format.optString("url", "")
                        if (url.isNotEmpty()) return url
                    }
                }
                null
            }
        } catch (error: Throwable) {
            android.util.Log.w("ExoEngine", "player resolve failed for $videoId", error)
            null
        }
    }

    private fun obtainVisitorData(): String? {
        val client = JSONObject()
            .put("clientName", "WEB_REMIX")
            .put("clientVersion", "1.20241120.01.00")
            .put("hl", "en")
            .put("gl", "US")
        val body = JSONObject()
            .put("context", JSONObject().put("client", client))
            .put("query", "music")
        return try {
            val request = Request.Builder()
                .url("https://music.youtube.com/youtubei/v1/search?prettyPrint=false")
                .header("content-type", "application/json")
                .header("user-agent", USER_AGENT)
                .header("x-youtube-client-name", "67")
                .header("x-youtube-client-version", "1.20241120.01.00")
                .post(body.toString().toRequestBody(JSON_MEDIA_TYPE))
                .build()
            httpClient.newCall(request).execute().use { response ->
                if (!response.isSuccessful) return null
                findVisitorData(JSONObject(response.body?.string() ?: return null), 0)
            }
        } catch (error: Throwable) {
            android.util.Log.w("ExoEngine", "visitorData failed", error)
            null
        }
    }

    private fun findVisitorData(node: Any?, depth: Int): String? {
        if (depth > 12) return null
        when (node) {
            is JSONObject -> {
                val hit = node.optString("visitorData", "")
                if (hit.isNotEmpty()) return hit
                val keys = node.keys()
                while (keys.hasNext()) {
                    findVisitorData(node.opt(keys.next()), depth + 1)?.let { return it }
                }
            }
            is org.json.JSONArray -> {
                for (i in 0 until node.length()) {
                    findVisitorData(node.opt(i), depth + 1)?.let { return it }
                }
            }
        }
        return null
    }

    private fun resolveViaServer(videoId: String): String? {
        if (token == null) return null
        return try {
            val request = Request.Builder()
                .url("$baseUrl/api/stream-url/$videoId?codec=aac")
                .header("user-agent", USER_AGENT)
                .header("authorization", "Bearer $token")
                .build()
            httpClient.newCall(request).execute().use { response ->
                if (!response.isSuccessful) {
                    val why = runCatching { response.body?.string()?.take(120) }.getOrNull()
                    android.util.Log.w("ExoEngine", "stream-url HTTP ${response.code}: $why")
                    return null
                }
                val body = response.body?.string() ?: return null
                JSONObject(body).optString("url", "").ifEmpty { null }
            }
        } catch (error: Throwable) {
            android.util.Log.w("ExoEngine", "stream-url lookup failed", error)
            null
        }
    }

    private fun dropLocalCopy() {
        val id = track?.optString("videoId").orEmpty()
        if (id.isEmpty()) return
        io.execute {
            File(tracksDir, "$id.m4a").delete()
            File(tracksDir, "$id.part").delete()
        }
    }

    fun setTrackLimitBytes(bytes: Long): Boolean {
        if (bytes <= 0) return false
        tracksLimit = bytes
        trimTracks(null)
        return true
    }

    /** Returns freed bytes. */
    fun clearTracks(): Long {
        var freed = 0L
        try {
            tracksDir.listFiles()?.forEach { file ->
                freed += file.length()
                file.delete()
            }
        } catch (_: Throwable) {
            return freed
        }
        return freed
    }

    private fun trimTracks(keep: File?) {
        try {
            val files = tracksDir.listFiles { candidate -> candidate.extension == "m4a" } ?: return
            var total = files.sumOf { it.length() }
            if (total <= tracksLimit) return
            for (file in files.sortedBy { it.lastModified() }) {
                if (total <= tracksLimit) break
                if (file == keep) continue
                total -= file.length()
                file.delete()
            }
        } catch (error: Throwable) {
            android.util.Log.w("ExoEngine", "trim failed", error)
        }
    }

    fun play(): Boolean {
        if (player == null) return false
        onMain {
            player?.playWhenReady = true
            player?.play()
        }
        return true
    }

    fun pause(): Boolean {
        if (player == null) return false
        onMain { player?.pause() }
        return true
    }

    /** True when playback was playing and is now paused. */
    fun togglePause(): Boolean {
        if (player == null) return false
        val wasPlaying = status == "playing"
        onMain {
            val p = player ?: return@onMain
            if (p.isPlaying) p.pause() else p.play()
        }
        return wasPlaying
    }

    fun seek(secs: Double): Boolean {
        if (player == null) return false
        val target = (secs.coerceAtLeast(0.0) * 1000).toLong()
        posMs = target
        onMain { player?.seekTo(target) }
        return true
    }

    fun stop() {
        loadGeneration.incrementAndGet()
        onMain { player?.stop() }
        status = "idle"
        posMs = 0
        track = null
    }

    /**
     * Server-queue commands. Non-blocking: the HTTP round trip and the load
     * that follows happen on the command thread, so a skip from the
     * notification cannot stall the main thread.
     */
    fun advance(cmd: String): Boolean {
        io.execute {
            try {
                doAdvance(cmd)
            } catch (error: Throwable) {
                android.util.Log.w("ExoEngine", "advance($cmd) failed", error)
            }
        }
        return true
    }

    private fun onEnded() {
        if (advancing) return
        advancing = true
        io.execute {
            try {
                doAdvance("ended")
            } catch (error: Throwable) {
                android.util.Log.w("ExoEngine", "auto-advance failed", error)
            } finally {
                advancing = false
            }
        }
    }

    private fun doAdvance(cmd: String) {
        val body = JSONObject().put("cmd", cmd).toString()
        val request = Request.Builder()
            .url("$baseUrl/api/cmd")
            .post(body.toRequestBody("application/json".toMediaType()))
            .header("content-type", "application/json")
            .header("user-agent", USER_AGENT)
            .apply { token?.let { header("authorization", "Bearer $it") } }
            .build()

        // This phone's link resets TLS handshakes often enough that a single
        // attempt made next/prev look dead. A reset during the handshake means
        // the request never reached the server, so sending it again is safe;
        // anything that got through is left alone rather than skipped twice.
        var response: okhttp3.Response? = null
        var lastError: Throwable? = null
        for (attempt in 0 until 3) {
            try {
                response = httpClient.newCall(request).execute()
                break
            } catch (error: Throwable) {
                lastError = error
                val beforeSend = error is java.net.SocketException || error is javax.net.ssl.SSLException
                if (!beforeSend || attempt == 2) throw error
                Thread.sleep(250L * (attempt + 1))
            }
        }
        val answer = response ?: throw (lastError ?: IllegalStateException("advance failed"))

        answer.use { response ->
            val text = response.body?.string().orEmpty()
            val current = JSONObject(text).optJSONObject("current")
            if (current == null || current.optString("videoId").isEmpty()) {
                stop()
                EngineEvents.emit(
                    "player:idle",
                    JSONObject().put("reason", "queue-exhausted").toString(),
                )
                return
            }
            load(current.toString())
        }
    }

    private val cachedFiles: Int
        get() = tracksDir.listFiles()?.count { it.isFile && it.name.endsWith(".m4a") } ?: 0

    private val cachedBytes: Long
        get() = tracksDir.listFiles()
            ?.filter { it.isFile && it.name.endsWith(".m4a") }
            ?.sumOf { it.length() } ?: 0L

    fun state(): String {
        val p = player
        val json = JSONObject()
            .put("state", if (p == null) "idle" else status)
            .put("pos", posMs / 1000.0)
            .put("duration", if (durMs > 0) durMs / 1000.0 else 0.0)
            .put("volume", volume.toDouble())
            .put("track", track ?: JSONObject.NULL)
            .put("cache", JSONObject().put("bytes", cachedBytes).put("entries", cachedFiles).put("cap", tracksLimit))
        return json.toString()
    }

    fun release() {
        loadGeneration.incrementAndGet()
        main.removeCallbacks(ticker)
        io.shutdownNow()
        onMain {
            player?.release()
            player = null
            cache?.release()
            cache = null
        }
        status = "idle"
        track = null
    }
}
