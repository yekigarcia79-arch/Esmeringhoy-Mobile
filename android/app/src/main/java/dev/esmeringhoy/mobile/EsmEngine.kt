package dev.esmeringhoy.mobile

/**
 * Kotlin facade over the C++ engine (libesm_engine.so).
 *
 * Threading contract:
 *  - [load], [playNext], [playPrevious] block for as long as the track takes
 *    to open (streaming waits up to ~6 s). Call them on [engineDispatcher].
 *  - [state], [togglePause], [seek], [setVolume] are cheap and safe anywhere.
 *
 * The engine is the single source of truth for playback state; the UI mirrors
 * the events it emits instead of keeping its own copy.
 */
class EsmEngine private constructor(private var handle: Long) {

    companion object {
        init {
            System.loadLibrary("esm_engine")
        }

        const val DEFAULT_BASE_URL = "https://esmeringhoy.pages.dev"

        fun create(dataDir: String, baseUrl: String = DEFAULT_BASE_URL): EsmEngine {
            val handle = nativeCreate(dataDir, baseUrl, "Esmeringhoy-Android/1.0")
            require(handle != 0L) { "engine failed to start" }
            return EsmEngine(handle)
        }

        @JvmStatic private external fun nativeCreate(dataDir: String, baseUrl: String, userAgent: String): Long
        @JvmStatic private external fun nativeDestroy(handle: Long)
        @JvmStatic private external fun nativeSetToken(handle: Long, token: String?)
        @JvmStatic private external fun nativeSetVolume(handle: Long, volume: Float)
        @JvmStatic private external fun nativeLoadAndPlay(handle: Long, trackJson: String): Boolean
        @JvmStatic private external fun nativePlayNext(handle: Long): Boolean
        @JvmStatic private external fun nativePlayPrevious(handle: Long): Boolean
        @JvmStatic private external fun nativeTogglePause(handle: Long): Boolean
        @JvmStatic private external fun nativeSeek(handle: Long, secs: Double): Boolean
        @JvmStatic private external fun nativeStop(handle: Long)
        @JvmStatic private external fun nativeState(handle: Long): String
        @JvmStatic private external fun nativeCacheStats(handle: Long): String
        @JvmStatic private external fun nativeSetCacheLimit(handle: Long, gb: Long): Boolean
        @JvmStatic private external fun nativeClearCache(handle: Long): Long
        @JvmStatic private external fun nativePreloadTargets(handle: Long, tracksJson: String)
        @JvmStatic private external fun nativePreloadStatus(handle: Long): String
        @JvmStatic private external fun nativeImportPlaylist(handle: Long, text: String, limit: Int): String
        @JvmStatic private external fun nativeParseLyrics(handle: Long, lrc: String): String
    }

    private val lock = Any()

    fun setToken(token: String?) = synchronized(lock) {
        if (handle != 0L) nativeSetToken(handle, token)
    }

    fun setVolume(volume: Float) = synchronized(lock) {
        if (handle != 0L) nativeSetVolume(handle, volume.coerceIn(0f, 1f))
    }

    /** Blocks while the track opens. Use a background dispatcher. */
    fun load(trackJson: String): Boolean = synchronized(lock) {
        handle != 0L && nativeLoadAndPlay(handle, trackJson)
    }

    fun playNext(): Boolean = synchronized(lock) { handle != 0L && nativePlayNext(handle) }

    fun playPrevious(): Boolean = synchronized(lock) { handle != 0L && nativePlayPrevious(handle) }

    /** True when playback is now paused. */
    fun togglePause(): Boolean = synchronized(lock) { handle != 0L && nativeTogglePause(handle) }

    fun seek(secs: Double): Boolean = synchronized(lock) { handle != 0L && nativeSeek(handle, secs) }

    fun stop() = synchronized(lock) { if (handle != 0L) nativeStop(handle) }

    /** JSON: state, pos, duration, volume, track, cache. */
    fun state(): String = synchronized(lock) {
        if (handle == 0L) "{}" else nativeState(handle)
    }

    fun cacheStats(): String = synchronized(lock) {
        if (handle == 0L) "{}" else nativeCacheStats(handle)
    }

    fun setCacheLimit(gb: Long): Boolean = synchronized(lock) {
        handle != 0L && nativeSetCacheLimit(handle, gb)
    }

    /** Returns freed bytes. */
    fun clearCache(): Long = synchronized(lock) { if (handle == 0L) 0 else nativeClearCache(handle) }

    fun preloadTargets(tracksJson: String) = synchronized(lock) {
        if (handle != 0L) nativePreloadTargets(handle, tracksJson)
    }

    fun preloadStatus(): String = synchronized(lock) {
        if (handle == 0L) "[]" else nativePreloadStatus(handle)
    }

    fun importPlaylist(text: String, limit: Int = 500): String = synchronized(lock) {
        if (handle == 0L) "{\"rows\":[],\"skipped\":0}" else nativeImportPlaylist(handle, text, limit)
    }

    fun parseLyrics(lrc: String): String = synchronized(lock) {
        if (handle == 0L) "{\"synced\":false,\"lines\":[]}" else nativeParseLyrics(handle, lrc)
    }

    fun release() = synchronized(lock) {
        if (handle != 0L) {
            nativeDestroy(handle)
            handle = 0L
        }
    }
}
