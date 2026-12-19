package dev.esmeringhoy.mobile

import android.net.Uri
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.BaseDataSource
import androidx.media3.datasource.DataSpec
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.datasource.HttpDataSource
import java.io.IOException

/**
 * HTTP source that survives the CDN's one-megabyte window.
 *
 * googlevideo signs a URL for a limited amount of audio: the first request
 * from any signed URL is served, and everything queued behind it on the same
 * URL comes back 403. A player opening a single connection therefore hears the
 * opening minute of a track and stops, which is exactly what "the track never
 * starts" looked like from the phone.
 *
 * Every refusal is answered by resolving a fresh URL for the same video and
 * continuing from the byte the reader had reached, so playback and the cache
 * above it see one unbroken stream. Resolves are cheap and the phone already
 * does them for the downloader; this only moves the same trick underneath the
 * player.
 */
@UnstableApi
class EsmStreamSource(
    private val factory: DefaultHttpDataSource.Factory,
    /** Fresh signed URL for this video, or null when none can be had. */
    private val resolve: (fresh: Boolean) -> String?,
) : BaseDataSource(/* isNetwork = */ true) {

    companion object {
        // Per open, not per track: a long track opens once and refreshes many
        // times, so this only has to bound a truly stuck URL.
        private const val MAX_REFRESH = 40
    }

    private var upstream: DefaultHttpDataSource? = null
    private var current: DataSpec? = null
    private var uri: Uri? = null
    private var opened = false
    private var refreshes = 0
    private var bytesRead = 0L

    override fun open(dataSpec: DataSpec): Long {
        check(!opened) { "Already open" }
        var spec = dataSpec
        var fresh = false
        refreshes = 0
        bytesRead = 0
        while (true) {
            val source = factory.createDataSource()
            try {
                transferInitializing(spec)
                val length = source.open(spec)
                upstream = source
                current = spec
                uri = spec.uri
                opened = true
                transferStarted(spec)
                return length
            } catch (error: HttpDataSource.InvalidResponseCodeException) {
                source.close()
                if (!refusable(error.responseCode) || refreshes >= MAX_REFRESH) throw error
                fresh = true
                refreshes++
                android.util.Log.i(
                    "ExoEngine",
                    "stream window spent (${error.responseCode}) at ${spec.position}, refreshing #$refreshes",
                )
                // A window the CDN will not serve from this URL: ask for a new
                // one, and keep the byte offset the reader asked for.
                val next = resolve(fresh) ?: throw error
                spec = spec.withUri(Uri.parse(next))
            } catch (error: Throwable) {
                source.close()
                throw error
            }
        }
    }

    override fun read(buffer: ByteArray, offset: Int, length: Int): Int {
        var attempts = 0
        while (true) {
            val source = upstream ?: return -1
            try {
                val read = source.read(buffer, offset, length)
                if (read > 0) {
                    bytesRead += read
                    bytesTransferred(read)
                }
                return read
            } catch (error: IOException) {
                // The window ran out mid-stream: continue from where the
                // reader stopped, on a URL that will serve the next megabyte.
                if (attempts >= 2 || refreshes >= MAX_REFRESH) throw error
                attempts++
                refreshes++
                android.util.Log.i("ExoEngine", "stream cut at ${current?.position}, refreshing #$refreshes")
                reopen()
            }
        }
    }

    /** Reopens the current read position on a freshly signed URL. */
    private fun reopen() {
        val spec = current ?: return
        val source = upstream
        upstream = null
        runCatching { source?.close() }
        val next = resolve(true) ?: throw IOException("no URL for ${spec.uri}")
        val from = spec.position + bytesRead
        val remaining = if (spec.length > 0) spec.length - bytesRead else -1L
        val retry = spec.subrange(from, remaining).withUri(Uri.parse(next))
        val replacement = factory.createDataSource()
        try {
            replacement.open(retry)
        } catch (error: Throwable) {
            runCatching { replacement.close() }
            throw error
        }
        upstream = replacement
        current = retry
        uri = retry.uri
    }

    override fun close() {
        try {
            upstream?.close()
        } finally {
            upstream = null
            current = null
            if (opened) {
                opened = false
                transferEnded()
            }
        }
    }

    override fun getUri(): Uri? = uri

    private fun refusable(code: Int): Boolean = code == 403 || code == 410 || code == 416

    class Factory(
        private val http: DefaultHttpDataSource.Factory,
        private val resolve: (videoId: String, fresh: Boolean) -> String?,
        private val videoId: () -> String,
    ) : androidx.media3.datasource.DataSource.Factory {
        override fun createDataSource(): EsmStreamSource =
            EsmStreamSource(http) { fresh -> resolve(videoId(), fresh) }
    }
}
