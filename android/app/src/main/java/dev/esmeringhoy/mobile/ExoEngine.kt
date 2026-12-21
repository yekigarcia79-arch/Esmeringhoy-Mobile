package dev.esmeringhoy.mobile

import android.content.Context
import android.net.Uri
import android.os.Handler
import android.os.Looper
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.Player
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.cache.CacheDataSink
import androidx.media3.datasource.cache.CacheDataSource
import androidx.media3.datasource.cache.LeastRecentlyUsedCacheEvictor
import androidx.media3.datasource.cache.SimpleCache
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.database.StandaloneDatabaseProvider
import androidx.media3.common.PlaybackParameters
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import android.view.TextureView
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
        // Signed googlevideo URLs are good for about six hours; three leaves
        // room for clock skew and for YouTube shortening one.
        private const val URL_TTL_MS = 3L * 60 * 60 * 1000
        // Two tracks ahead: enough that a skip is always local, few enough
        // that the cache is not spent on music nobody asked for.
        private const val PREFETCH_AHEAD = 2
        private const val PREFETCH_KEY = "_ahead"
        private const val WARM_LIMIT = 12
        // A 6 MB track is six windows; past this the URL is not coming back
        // and the row should settle on how much did arrive.
        private const val DOWNLOAD_REFRESH_LIMIT = 24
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
    // a repeat tap into a connect instead of a handshake with YouTube. They are
    // also written to disk, because the expensive part of a cold start is the
    // very first tap: without this the app pays two YouTube round trips before
    // any audio can be requested.
    private val urls = java.util.concurrent.ConcurrentHashMap<String, Signed>()

    /** When a URL was minted. Signed googlevideo URLs die around six hours. */
    private class Signed(val url: String, val at: Long)

    // Sound and picture, in the order they are worth having: the itags the
    // music client offers for the same video, from the best it decodes down.
    private val AUDIO_ITAGS = intArrayOf(140, 139, 251, 250, 249)
    private val VIDEO_ITAGS = intArrayOf(135, 134, 133, 160, 136, 137, 248, 247, 278, 244, 243, 242)

    private val resolveFile = File(context.filesDir, "resolve-cache.json")

    // One download at a time. This is a phone on a phone's connection: a queue
    // of parallel fetches would make playback (which shares the link) slower,
    // not faster.
    private val downloadQueue = java.util.concurrent.ConcurrentLinkedDeque<Job>()
    private val downloadRunning = java.util.concurrent.atomic.AtomicBoolean(false)
    // Ids being fetched right now, so the play path, the prefetch and a manual
    // download cannot write the same part file at once.
    private val inFlight = java.util.concurrent.ConcurrentHashMap.newKeySet<String>()
    // Per-batch progress: a playlist download reports its own count instead of
    // guessing from other batches running at the same time.
    private val batches = java.util.concurrent.ConcurrentHashMap<String, Batch>()

    private class Job(val videoId: String, val key: String)
    private class Batch(val total: Int, val done: Int, val failed: Int)

    @Volatile private var streaming = false
    @Volatile private var streamRetries = 0
    @Volatile private var volume = 0.7f
    @Volatile private var track: JSONObject? = null
    @Volatile private var status: String = "idle"
    // Mirrored from the player on the main thread. state() and the session
    // callbacks run elsewhere and must never touch ExoPlayer: it throws
    // "Player is accessed on the wrong thread".
    @Volatile private var posMs: Long = 0
    // A seek asked for while the next stream is still opening has to be
    // re-applied once it is ready, and the clock has to hold the target until
    // then — otherwise it drops to 0:00 for the second the load takes.
    @Volatile private var pendingSeekMs: Long = -1
    @Volatile private var pendingSeekAt: Long = 0
    @Volatile private var durMs: Long = 0
    @Volatile private var advancing = false

    // The picture: a second, muted player whose only job is to draw frames.
    // Playback stays with [player]; the video is nudged onto its position.
    @Volatile private var videoPlayer: ExoPlayer? = null
    @Volatile private var videoView: TextureView? = null
    // What the picture should be, kept even while no surface is attached: the
    // view and the request arrive in either order.
    @Volatile private var videoId: String? = null
    @Volatile private var videoPos: Double = 0.0
    @Volatile private var loadedVideo: String? = null
    // Seeks are the expensive part of keeping a picture in step: each one
    // flushes a decoder. One every second and a half, and only when the drift
    // has become visible, keeps the two together without the video stuttering.
    @Volatile private var lastSeekAt: Long = 0
    private val videos = HashMap<String, Signed>()
    private var tickCount = 0
    // Wall clock of the last tap, so the log can say how long the first note
    // took. A number in logcat is the only way to know a change helped.
    @Volatile private var loadStartedAt = 0L
    @Volatile private var reportedAudio = true

    // Bumped on every load/stop; a download that sees a newer generation
    // abandons its part file.
    private val loadGeneration = AtomicLong(0)

    // Prefetch bookkeeping: one attempt per window per track, retried at most
    // every ten seconds inside it.
    @Volatile private var prefetchFor: String? = null
    @Volatile private var prefetchAt = 0L

    // The order the app expects to play next, handed over on every start of a
    // list. Empty means nothing is known and the server's nextId is used.
    @Volatile private var prefetchChain: List<String> = emptyList()

    private val tracksDir = File(context.filesDir, "tracks").apply { mkdirs() }

    init {
        loadResolves()
    }

    /**
     * Signed URLs and the visitor identity survive a restart.
     *
     * A cold start used to pay two YouTube round trips — visitor identity,
     * then the player call — before ExoPlayer could touch a byte of audio.
     * Both stay valid for hours and are bound to this handset, so they are
     * worth keeping in a file next to the tracks.
     */
    private fun loadResolves() {
        try {
            if (!resolveFile.exists()) return
            val doc = JSONObject(resolveFile.readText())
            doc.optString("visitorData").takeIf { it.isNotEmpty() }?.let { visitorData = it }
            // The storage limit is the listener's choice, so it outlives the
            // process: a chip that forgets what it was told is not a control.
            doc.optLong("limitBytes", 0L).takeIf { it > 0 }?.let { tracksLimit = it }
            val saved = doc.optJSONObject("urls") ?: return
            val cutoff = System.currentTimeMillis() - URL_TTL_MS
            val keys = saved.keys()
            while (keys.hasNext()) {
                val id = keys.next()
                val entry = saved.optJSONObject(id) ?: continue
                val at = entry.optLong("at", 0L)
                val url = stripRangeWindow(entry.optString("url", ""))
                if (url.isEmpty() || at < cutoff) continue
                urls[id] = Signed(url, at)
            }
            android.util.Log.i("ExoEngine", "resolved ${urls.size} warm URLs from disk")
        } catch (error: Throwable) {
            android.util.Log.w("ExoEngine", "resolve cache unreadable", error)
        }
    }

    /** Called from the command thread only; the map is read on any thread. */
    private fun saveResolves() {
        try {
            val list = JSONObject()
            val cutoff = System.currentTimeMillis() - URL_TTL_MS
            for ((id, signed) in urls) {
                if (signed.at < cutoff) continue
                list.put(id, JSONObject().put("url", signed.url).put("at", signed.at))
            }
            val doc = JSONObject()
                .put("visitorData", visitorData ?: "")
                .put("limitBytes", tracksLimit)
                .put("urls", list)
            resolveFile.writeText(doc.toString())
        } catch (error: Throwable) {
            android.util.Log.w("ExoEngine", "resolve cache write failed", error)
        }
    }

    private val httpClient = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(60, TimeUnit.SECONDS)
        .retryOnConnectionFailure(true)
        .build()

    private val ticker = object : Runnable {
        override fun run() {
            val p = player ?: return
            // A player that is still preparing reports zero for both, and
            // writing that through is the 0:00 flash on every track change.
            if (p.playbackState == Player.STATE_READY) {
                val pending = pendingSeekMs
                if (pending >= 0) {
                    if (kotlin.math.abs(p.currentPosition - pending) > 1500) p.seekTo(pending)
                    else pendingSeekMs = -1
                    posMs = pending
                } else {
                    posMs = p.currentPosition.coerceAtLeast(0)
                }
            }
            if (p.duration > 0) durMs = p.duration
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
        // The player reads through EsmStreamSource, not straight from the URL
        // the API handed out: the CDN serves one megabyte per signed URL, so a
        // bare connection stops a minute into every track that is not already
        // downloaded.
        val http = DefaultHttpDataSource.Factory().apply {
            setUserAgent(USER_AGENT)
            setConnectTimeoutMs(15_000)
            setReadTimeoutMs(60_000)
            setAllowCrossProtocolRedirects(true)
            token?.let { setDefaultRequestProperties(mapOf("authorization" to "Bearer $it")) }
        }
        val stream = EsmStreamSource.Factory(
            http,
            ::fetchStreamUrl,
            { track?.optString("videoId").orEmpty() },
        )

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
            .setUpstreamDataSourceFactory(stream)
            .setCacheWriteDataSinkFactory(CacheDataSink.Factory().setCache(store))
            .setFlags(CacheDataSource.FLAG_IGNORE_CACHE_ON_ERROR)

        // bufferForPlayback is what a tap waits for: the old 1 s default is
        // the difference between a press that answers and one that hangs.
        // Half a second of audio is enough to start cleanly, and a rebuffer
        // gets a full second so a wobbling link does not stutter twice.
        val loadControl = DefaultLoadControl.Builder()
            .setBufferDurationsMs(15_000, 60_000, 500, 1_000)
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
                if (isPlaying && !reportedAudio) {
                    reportedAudio = true
                    val took = System.currentTimeMillis() - loadStartedAt
                    android.util.Log.i("ExoEngine", "first audio after ${took}ms")
                    // Prefetch starts only once this track is audible. Started
                    // any earlier it competes with the start for the phone's
                    // one connection and turns a fast tap into a slow one.
                    io.execute { scheduleAhead(track?.optString("videoId").orEmpty()) }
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
            loadStartedAt = System.currentTimeMillis()
            reportedAudio = false
            val incoming = (json.optDouble("duration", 0.0) * 1000).toLong()
            if (incoming > 0) durMs = incoming
            if (android.os.SystemClock.elapsedRealtime() - pendingSeekAt > 2000) pendingSeekMs = -1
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

        // Already on the command thread: go straight to the resolve instead of
        // queueing behind whatever else is waiting there.
        streamOnIo(videoId)
    }

    /**
     * Resolves signed URLs for tracks that are already on screen, so tapping
     * one is a connect rather than a round trip to YouTube first.
     */
    fun warmUrls(tracksJson: String) {
        io.execute {
            val list = runCatching { JSONArray(tracksJson) }.getOrNull() ?: return@execute
            for (index in 0 until minOf(list.length(), WARM_LIMIT)) {
                val id = list.optJSONObject(index)?.optString("videoId").orEmpty()
                if (id.isEmpty() || urls.containsKey(id)) continue
                if (File(tracksDir, "$id.m4a").length() > 0) continue
                fetchStreamUrl(id)
            }
        }
    }

    // ------------------------------------------------------------ downloads
    /**
     * Downloads a list of tracks to this device.
     *
     * Each call is its own batch under `key`, so the playlist row that asked
     * for one reports its own count while other downloads and prefetches run
     * underneath it. Progress arrives as `download:progress` and ends with
     * `download:done`, both carrying `{key, done, total, failed}`.
     */
    fun downloadTracks(json: String, key: String) {
        val ids = idsFrom(json)
        if (ids.isEmpty()) return
        val unique = ids.distinct()
        val already = unique.count { File(tracksDir, "$it.m4a").length() > 0 }
        startBatch(key, unique.size, already)
        if (already >= unique.size) return
        for (id in unique) {
            if (File(tracksDir, "$id.m4a").length() > 0) continue
            downloadQueue.addLast(Job(id, key))
        }
        pump()
    }

    /**
     * The tracks a skip would land on, in order.
     *
     * Recorded only: the fetch starts when the current track is audible, so a
     * prefetch can never be the reason a tap is slow.
     */
    fun setPrefetch(json: String) {
        prefetchChain = idsFrom(json)
    }

    /** Ids whose audio is on this device, as a JSON array. */
    fun downloadedIds(): String {
        val list = JSONArray()
        tracksDir.listFiles()?.forEach { file ->
            if (file.isFile && file.name.endsWith(".m4a") && file.length() > 0) {
                list.put(file.name.removeSuffix(".m4a"))
            }
        }
        return list.toString()
    }

    /** Deletes the files for these ids; answers how many tracks went. */
    fun removeTracks(json: String): Double {
        val ids = idsFrom(json)
        var removed = 0.0
        for (id in ids) {
            if (File(tracksDir, "$id.m4a").delete()) removed += 1.0
            File(tracksDir, "$id.part").delete()
        }
        return removed
    }

    private fun idsFrom(json: String): List<String> {
        val list = runCatching { JSONArray(json) }.getOrNull() ?: return emptyList()
        val ids = ArrayList<String>(list.length())
        for (index in 0 until list.length()) {
            val item = list.opt(index)
            val id = when (item) {
                is String -> item
                is JSONObject -> item.optString("videoId")
                else -> ""
            }
            if (id.isNotEmpty()) ids.add(id)
        }
        return ids
    }

    private fun scheduleAhead(current: String) {
        if (prefetchChain.isEmpty()) return
        val wanted = prefetchChain
            .filter { it != current && File(tracksDir, "$it.m4a").length() == 0L }
            .take(PREFETCH_AHEAD)
        if (wanted.isEmpty()) return
        for (id in wanted.asReversed()) {
            // Front of the queue: the very next track matters more than the
            // tail of a playlist download that is already in progress.
            downloadQueue.addFirst(Job(id, PREFETCH_KEY))
        }
        pump()
    }

    private fun startBatch(key: String, total: Int, done: Int) {
        val payload = JSONObject()
            .put("key", key)
            .put("done", done)
            .put("total", total)
            .put("failed", 0)
        if (done >= total) {
            EngineEvents.emit("download:done", payload.toString())
            batches.remove(key)
            return
        }
        batches[key] = Batch(total, done, 0)
        EngineEvents.emit("download:progress", payload.toString())
    }

    private fun finish(key: String, failed: Boolean) {
        val batch = batches[key] ?: return
        val done = batch.done + 1
        val failures = batch.failed + if (failed) 1 else 0
        val payload = JSONObject()
            .put("key", key)
            .put("done", done)
            .put("total", batch.total)
            .put("failed", failures)
        val complete = done + failures >= batch.total
        EngineEvents.emit(if (complete) "download:done" else "download:progress", payload.toString())
        if (complete) batches.remove(key) else batches[key] = Batch(batch.total, done, failures)
    }

    private fun pump() {
        if (!downloadRunning.compareAndSet(false, true)) return
        io.execute { runQueue() }
    }

    private fun runQueue() {
        while (true) {
            val job = downloadQueue.pollFirst() ?: break
            if (!inFlight.add(job.videoId)) {
                // The play path is already fetching this id; it is not this
                // batch's failure to report.
                finish(job.key, false)
                continue
            }
            var ok = false
            try {
                // strict=false: a download belongs to the user's request, not
                // to whichever track happens to be playing, so a new load must
                // not abandon it half written.
                ok = ensureCached(loadGeneration.get(), job.videoId, discardOnAbort = false, strict = false) != null
            } catch (error: Throwable) {
                android.util.Log.w("ExoEngine", "download ${job.videoId} failed", error)
            } finally {
                inFlight.remove(job.videoId)
            }
            finish(job.key, !ok)
        }
        downloadRunning.set(false)
        if (downloadQueue.isNotEmpty()) pump()
    }

    /**
     * Track file on disk, downloading it when it is not there yet.
     *
     * A part file from an earlier attempt is resumed rather than discarded: the
     * proxy resets long connections, and re-fetching a whole track for one
     * dropped chunk is what made playback feel slow.
     */
    private fun ensureCached(
        generation: Long,
        videoId: String,
        discardOnAbort: Boolean = true,
        strict: Boolean = true,
    ): File? {
        File(tracksDir, "$videoId.m4a").takeIf { it.length() > 0 }?.let { return it }

        val part = File(tracksDir, "$videoId.part")
        val complete = download(generation, videoId, part, strict)
        if (strict && generation != loadGeneration.get()) {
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
     * Last-minute safety net for playback the app did not drive (the media
     * panel's next button, a queue built by the server): in the final 40 s of
     * a track, fetch whatever the server says comes next.
     *
     * The app-driven chain in [scheduleAhead] is the fast path and already
     * runs when a track starts, so this mostly covers the plain queue.
     */
    private fun maybePrefetch() {
        val current = track?.optString("videoId").orEmpty()
        if (current.isEmpty() || durMs <= 0) return
        if (prefetchChain.isNotEmpty()) return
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
        if (!inFlight.add(next)) return
        try {
            val file = ensureCached(loadGeneration.get(), next, discardOnAbort = false, strict = false)
            if (file != null) android.util.Log.i("ExoEngine", "prefetched $next")
        } finally {
            inFlight.remove(next)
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

    private fun download(generation: Long, videoId: String, part: File, strict: Boolean = true): Boolean {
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
                    if (strict && generation != loadGeneration.get()) {
                        return false
                    }
                    var done = false
                    var stop = false
                    var retry = false
                    try {
                        // Stripped here rather than at resolve time: a URL
                        // restored from disk or from an older build still
                        // carries the window that caps it at one megabyte.
                        val source = direct?.let { stripRangeWindow(it) }
                            ?: "$baseUrl/api/stream/$videoId?codec=aac"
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
                                    "stream HTTP ${response.code} at $offset " +
                                        "(${if (direct == null) "proxy" else "cdn"}, " +
                                        "cache=${response.header("cf-cache-status")}): $why",
                                )
                                // A signed URL expires (about six hours) and a
                                // fresh one costs one request, so re-resolve
                                // before giving the track up.
                                // One window is one megabyte. A fresh
                                // signature for the same visitor is often the
                                // same string, so the identity is dropped too:
                                // a new session is what actually earns a URL
                                // that will serve the next chunk.
                                if (refreshes < DOWNLOAD_REFRESH_LIMIT) {
                                    refreshes++
                                    visitorData = null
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
                            if (totalBytes < 0 && cr > 0) {
                                android.util.Log.i(
                                    "ExoEngine",
                                    "chunk 1 from ${if (direct == null) "proxy" else "cdn"}: " +
                                        "${response.code} ${response.header("content-range")} " +
                                        "(${bytes.size} bytes)",
                                )
                            }
                            if (cr > 0) totalBytes = cr
                            if (response.code == 200) totalBytes = offset
                            if (totalBytes > 0 && offset >= totalBytes) done = true
                            else if (bytes.size < CHUNK_BYTES) done = true
                        }
                    } catch (error: Throwable) {
                        // Connection reset mid-chunk: resume from `offset`.
                        failures++
                        android.util.Log.w("ExoEngine", "chunk failed at $offset ($failures)", error)
                        if (refreshes < DOWNLOAD_REFRESH_LIMIT) {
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
        io.execute { streamOnIo(videoId) }
    }

    private fun streamOnIo(videoId: String) {
        val source = fetchStreamUrl(videoId)?.let { stripRangeWindow(it) }
            ?: "$baseUrl/api/stream/$videoId?codec=aac"
        streaming = true
        onMain {
            val p = player ?: build()
            p.setMediaItem(MediaItem.fromUri(source))
            p.prepare()
            p.playWhenReady = true
            p.play()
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
    /** The picture behind a track, resolved by the site and kept briefly. */
    private fun resolveVideoUrl(videoId: String, fresh: Boolean = false): String? {
        if (!fresh) videos[videoId]?.takeIf { System.currentTimeMillis() - it.at < URL_TTL_MS }?.let {
            return it.url
        }
        videos.remove(videoId)
        val resolved = resolveOnDevice(videoId, VIDEO_ITAGS) ?: resolvePictureViaServer(videoId)
        if (resolved != null) videos[videoId] = Signed(resolved, System.currentTimeMillis())
        return resolved
    }

    private fun resolvePictureViaServer(videoId: String): String? {
        if (token == null) return null
        return try {
            val request = Request.Builder()
                .url("$baseUrl/api/stream-url/$videoId")
                .header("user-agent", USER_AGENT)
                .header("authorization", "Bearer $token")
                .build()
            httpClient.newCall(request).execute().use { response ->
                if (!response.isSuccessful) {
                    val why = runCatching { response.body?.string()?.take(120) }.getOrNull()
                    android.util.Log.w("EsmVideo", "stream-url HTTP ${response.code}: $why")
                    return null
                }
                val body = response.body?.string() ?: return null
                JSONObject(body).optString("videoUrl", "").ifEmpty { null }
            }
        } catch (error: Throwable) {
            android.util.Log.w("EsmVideo", "picture lookup failed", error)
            null
        }
    }

    private fun fetchStreamUrl(videoId: String, fresh: Boolean = false): String? {
        if (!fresh) urls[videoId]?.takeIf { System.currentTimeMillis() - it.at < URL_TTL_MS }?.let {
            return it.url
        }
        urls.remove(videoId)
        val resolved = resolveOnDevice(videoId) ?: resolveViaServer(videoId)
        if (resolved != null) {
            urls[videoId] = Signed(resolved, System.currentTimeMillis())
            persistResolves()
        }
        return resolved
    }

    /** The file write is a few hundred bytes; it runs behind the resolve. */
    private fun persistResolves() {
        io.execute { saveResolves() }
    }

    private fun resolveOnDevice(videoId: String, want: IntArray = AUDIO_ITAGS): String? {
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
                for (itag in want) {
                    for (i in 0 until formats.length()) {
                        val format = formats.optJSONObject(i) ?: continue
                        if (format.optInt("itag") != itag) continue
                        val url = stripRangeWindow(format.optString("url", ""))
                        if (url.isNotEmpty()) {
                            if (want === VIDEO_ITAGS) android.util.Log.i("EsmVideo", "picture itag $itag")
                            return url
                        }
                    }
                }
                null
            }
        } catch (error: Throwable) {
            android.util.Log.w("ExoEngine", "player resolve failed for $videoId", error)
            null
        }
    }

    /**
     * Drops the `range` the player API signed into the URL.
     *
     * adaptiveFormats can hand back a URL whose signature covers exactly one
     * byte window (`&range=0-1048575`). Serving that window works, and every
     * request past it — which is what a download does by definition — answers
     * 403. The signature covers the file either way, so the window goes and
     * the request's own Range header decides what comes back.
     */
    private fun stripRangeWindow(url: String): String {
        if (url.isEmpty() || !url.contains("range=")) return url
        val stripped = url.split('&').filterNot { it.startsWith("range=") }.joinToString("&")
        android.util.Log.i("ExoEngine", "stripped the signed range window from the CDN URL")
        return stripped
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
        io.execute { saveResolves() }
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
        pendingSeekMs = target
        pendingSeekAt = android.os.SystemClock.elapsedRealtime()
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

    // ---- video ---------------------------------------------------------

    /** Where the picture is drawn. Null releases the video player entirely. */
    fun attachVideoView(view: TextureView?) {
        onMain {
            videoView = view
            if (view == null) {
                videoPlayer?.pause()
                videoPlayer?.setVideoTextureView(null)
                return@onMain
            }
            videoPlayer?.setVideoTextureView(view)
            // The request may have come while no surface existed.
            videoId?.let { startVideo(it, videoPos) }
        }
    }

    /**
     * Start drawing the music video for a track.
     *
     * The video stream the API proxies carries no audio of its own — the sound
     * keeps coming from [player]. That is why nothing here touches playback:
     * it opens the picture, seeks it to where the song is, and plays it muted.
     */
    fun setVideo(id: String, positionSec: Double) {
        videoId = id
        videoPos = positionSec
        onMain { if (videoView != null) startVideo(id, positionSec) }
    }

    private fun startVideo(id: String, positionSec: Double) {
        val surface = videoView ?: return
        videoPos = positionSec
        val created = videoPlayer ?: newVideoPlayer().also { videoPlayer = it }
        created.setVideoTextureView(surface)
        if (loadedVideo != id) {
            loadedVideo = id
            // The picture URL is a network lookup, and this runs on the main
            // thread: it goes to the command thread, and comes back here to
            // hand the player something to open.
            io.execute {
                val url = resolveVideoUrl(id)
                onMain {
                    if (videoPlayer != created || loadedVideo != id) return@onMain
                    if (url == null) {
                        android.util.Log.w("EsmVideo", "no picture url for $id")
                        return@onMain
                    }
                    created.setMediaItem(
                        MediaItem.fromUri(url),
                        (positionSec.coerceAtLeast(0.0) * 1000).toLong(),
                    )
                    created.prepare()
                    lastSeekAt = android.os.SystemClock.elapsedRealtime()
                    created.playWhenReady = true
                }
            }
            return
        }
        created.playWhenReady = true
    }

    /**
     * Keep the picture on the song: a seek when it has drifted past what the
     * eye can forgive, and the same pause the audio is in.
     */
    fun syncVideo(positionSec: Double, paused: Boolean) {
        videoPos = positionSec
        onMain {
            val created = videoPlayer ?: return@onMain
            val target = (positionSec.coerceAtLeast(0.0) * 1000).toLong()
            val now = android.os.SystemClock.elapsedRealtime()
            val drift = created.currentPosition - target
            if (kotlin.math.abs(drift) > 2000 && now - lastSeekAt > 1500) {
                lastSeekAt = now
                created.playbackParameters = PlaybackParameters(1f)
                created.seekTo(target)
            } else {
                val speed = when {
                    drift > 300 -> 0.95f
                    drift < -300 -> 1.05f
                    else -> 1f
                }
                if (created.playbackParameters.speed != speed) {
                    created.playbackParameters = PlaybackParameters(speed)
                }
            }
            if (created.playWhenReady == paused) created.playWhenReady = !paused
        }
    }

    /** The window went away (home, another app): stop decoding frames. */
    fun setVideoVisible(visible: Boolean) {
        if (!visible) onMain { videoPlayer?.pause() }
    }

    fun stopVideo() {
        videoId = null
        videoPos = 0.0
        onMain { releaseVideo() }
    }

    private fun newVideoPlayer(): ExoPlayer {
        val http = DefaultHttpDataSource.Factory().apply {
            setUserAgent(USER_AGENT)
            setConnectTimeoutMs(15_000)
            setReadTimeoutMs(60_000)
            setAllowCrossProtocolRedirects(true)
            token?.let { setDefaultRequestProperties(mapOf("authorization" to "Bearer $it")) }
        }
        // The picture comes from the same kind of signed URL as the sound,
        // and goes stale the same way. EsmStreamSource asks for a new one
        // when the old is refused, so a long video does not stop halfway.
        val stream = EsmStreamSource.Factory(
            http,
            { id: String, fresh: Boolean -> resolveVideoUrl(id, fresh) },
            { videoId ?: "" },
        )
        val load = DefaultLoadControl.Builder()
            .setBufferDurationsMs(15_000, 60_000, 1_500, 3_000)
            .build()
        return ExoPlayer.Builder(context)
            .setMediaSourceFactory(DefaultMediaSourceFactory(stream))
            .setLoadControl(load)
            .build()
            .apply {
                volume = 0f
                // Fill the frame: a cinematic upload is wider than 16:9, and
                // letterboxing it inside the panel reads as a bug, not a ratio.
                videoScalingMode = C.VIDEO_SCALING_MODE_SCALE_TO_FIT_WITH_CROPPING
                addListener(object : Player.Listener {
                    override fun onPlayerError(error: androidx.media3.common.PlaybackException) {
                        android.util.Log.e("EsmVideo", "error ${error.errorCodeName}", error)
                    }
                })
            }
    }

    private fun releaseVideo() {
        videoPlayer?.release()
        videoPlayer = null
        loadedVideo = null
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
        // One id per skip, shared by every retry of it: a connection reset
        // after the server already advanced must not advance a second time.
        val body = JSONObject()
            .put("cmd", cmd)
            .put("reqId", java.util.UUID.randomUUID().toString())
            .toString()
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
            // One line per skip: what was asked for, what came back, and which
            // queue head follows. Two lines for one swipe is a double-fire.
            android.util.Log.i(
                "ExoEngineSkip",
                "cmd=$cmd at=${System.currentTimeMillis()} -> " +
                    "${current?.optString("title")} / ${current?.optString("videoId")} " +
                    "next=${JSONObject(text).optJSONArray("queue")?.optJSONObject(0)?.optString("title")}",
            )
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

