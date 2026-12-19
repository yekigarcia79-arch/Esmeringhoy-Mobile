package dev.esmeringhoy.mobile

import android.content.Intent
import androidx.core.content.ContextCompat
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.modules.core.DeviceEventManagerModule
import org.json.JSONObject
import java.util.concurrent.Executors

/**
 * React Native bridge to the C++ engine.
 *
 * Every blocking call runs on a single background executor, which also keeps
 * track loads ordered: two overlapping loads would fight over the decoder.
 * Events are forwarded to JS as {name, payload} where payload is the JSON the
 * engine emitted.
 */
class EsmEngineModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    private val worker = Executors.newSingleThreadExecutor { runnable ->
        Thread(runnable, "esm-engine-calls")
    }

    @Volatile
    private var engine: EsmEngine? = null

    // Playback runs here. The C++ engine still owns cache, import and lyrics.
    @Volatile
    private var exo: ExoEngine? = null

    override fun getName(): String = "EsmEngine"

    // JS receives every engine event. Registered once and removed on
    // invalidate so a reloaded bridge cannot leak listeners.
    private val eventForwarder: (String, String) -> Unit = { name, payload ->
        val event = Arguments.createMap().apply {
            putString("name", name)
            putString("payload", payload)
        }
        try {
            reactContext
                .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                .emit(EVENT_NAME, event)
        } catch (error: Throwable) {
            android.util.Log.w(TAG, "event forward failed", error)
        }
    }

    init {
        EngineEvents.addListener(eventForwarder)
    }

    @ReactMethod
    fun create(baseUrl: String?, promise: Promise) {
        worker.execute {
            try {
                // One engine per process: a second ExoEngine would orphan the
                // first one's SimpleCache and the next player build would fail
                // with "Another SimpleCache instance uses the folder".
                val reused = EsmEngineHolder.exo
                if (reused != null && engine != null) {
                    android.util.Log.i(TAG, "create: reusing the live engine")
                    exo = reused
                    promise.resolve(true)
                    return@execute
                }
                val dataDir = reactContext.filesDir.absolutePath
                android.util.Log.i(TAG, "create: dataDir=$dataDir")
                val created = EsmEngine.create(dataDir, baseUrl ?: EsmEngine.DEFAULT_BASE_URL)
                engine = created
                EsmEngineHolder.engine = created
                exo = ExoEngine(reactContext, baseUrl ?: EsmEngine.DEFAULT_BASE_URL)
                EsmEngineHolder.exo = exo
                // The foreground service is started on first playback, not
                // here: Android 15 rejects a mediaPlayback service that has
                // nothing to play.
                android.util.Log.i(TAG, "create: engine ready")
                promise.resolve(true)
            } catch (error: Throwable) {
                android.util.Log.e(TAG, "create failed", error)
                promise.reject("engine_create_failed", error)
            }
        }
    }

    @ReactMethod
    fun setToken(token: String?, promise: Promise) {
        engine?.setToken(token)
        exo?.setToken(token)
        promise.resolve(null)
    }

    @ReactMethod
    fun setVolume(volume: Double, promise: Promise) {
        engine?.setVolume(volume.toFloat())
        exo?.setVolume(volume.toFloat())
        promise.resolve(null)
    }

    @ReactMethod
    fun load(trackJson: String, promise: Promise) {
        worker.execute {
            val ok = exo?.load(trackJson) ?: false
            if (ok) startPlaybackService()
            promise.resolve(ok)
        }
    }

    @ReactMethod
    fun playNext(promise: Promise) = worker.execute { promise.resolve(exo?.advance("next") ?: false) }

    @ReactMethod
    fun playPrevious(promise: Promise) =
        worker.execute { promise.resolve(exo?.advance("prev") ?: false) }

    @ReactMethod
    fun togglePause(promise: Promise) = promise.resolve(exo?.togglePause() ?: false)

    @ReactMethod
    fun seek(secs: Double, promise: Promise) = promise.resolve(exo?.seek(secs) ?: false)

    @ReactMethod
    fun stop(promise: Promise) {
        exo?.stop()
        engine?.stop()
        promise.resolve(null)
    }

    @ReactMethod
    fun state(promise: Promise) = promise.resolve(exo?.state() ?: engine?.state() ?: "{}")

    @ReactMethod
    fun cacheStats(promise: Promise) = promise.resolve(engine?.cacheStats() ?: "{}")

    @ReactMethod
    fun setCacheLimit(gb: Double, promise: Promise) {
        // Playback and its track files live in ExoEngine now, so the storage
        // controls have to move the limit that actually governs the files the
        // You screen reports.
        val applied = exo?.setTrackLimitBytes((gb * 1024 * 1024 * 1024).toLong())
            ?: engine?.setCacheLimit(gb.toLong())
            ?: false
        promise.resolve(applied)
    }

    @ReactMethod
    fun clearCache(promise: Promise) {
        // Double, not Long: React Native's Arguments.fromJavaArgs throws
        // "Cannot convert argument of type class java.lang.Long" and that
        // exception kills the process from the JS thread.
        val freed = exo?.clearTracks() ?: engine?.clearCache() ?: 0L
        promise.resolve(freed.toDouble())
    }

    @ReactMethod
    fun warmUrls(tracksJson: String, promise: Promise) {
        exo?.warmUrls(tracksJson)
        promise.resolve(null)
    }

    /** Downloads a list of tracks; `key` names the batch in progress events. */
    @ReactMethod
    fun downloadTracks(tracksJson: String, key: String, promise: Promise) {
        exo?.downloadTracks(tracksJson, key)
        promise.resolve(null)
    }

    /** The order a skip would follow — prefetched while the current one plays. */
    @ReactMethod
    fun setPrefetch(tracksJson: String, promise: Promise) {
        exo?.setPrefetch(tracksJson)
        promise.resolve(null)
    }

    @ReactMethod
    fun downloadedIds(promise: Promise) = promise.resolve(exo?.downloadedIds() ?: "[]")

    @ReactMethod
    fun removeTracks(tracksJson: String, promise: Promise) =
        promise.resolve(exo?.removeTracks(tracksJson) ?: 0.0)

    @ReactMethod
    fun preloadTargets(tracksJson: String, promise: Promise) {
        engine?.preloadTargets(tracksJson)
        promise.resolve(null)
    }

    @ReactMethod
    fun preloadStatus(promise: Promise) = promise.resolve(engine?.preloadStatus() ?: "[]")

    @ReactMethod
    fun importPlaylist(text: String, limit: Double, promise: Promise) =
        promise.resolve(engine?.importPlaylist(text, limit.toInt()) ?: "{\"rows\":[],\"skipped\":0}")

    @ReactMethod
    fun parseLyrics(lrc: String, promise: Promise) =
        promise.resolve(engine?.parseLyrics(lrc) ?: "{\"synced\":false,\"lines\":[]}")

    @ReactMethod
    fun release(promise: Promise) {
        worker.execute {
            exo?.release()
            exo = null
            EsmEngineHolder.exo = null
            engine?.release()
            engine = null
            EsmEngineHolder.engine = null
            promise.resolve(null)
        }
    }

    // Required by NativeEventEmitter consumers and by RN's module validation.
    // Events actually travel through RCTDeviceEventEmitter, so these are no-ops.
    @ReactMethod
    fun addListener(eventName: String) = Unit

    @ReactMethod
    fun removeListeners(count: Double) = Unit

    /**
     * Starts the MediaSession/notification host. Called on the first
     * successful load — never at startup, because a mediaPlayback foreground
     * service with nothing playing is rejected on Android 15 and would take
     * the app down with it.
     */
    private fun startPlaybackService() {
        try {
            val intent = Intent(reactContext, PlaybackService::class.java)
            ContextCompat.startForegroundService(reactContext, intent)
        } catch (error: Throwable) {
            // Playback still works without the service; only lock-screen and
            // notification controls are lost.
            android.util.Log.w(TAG, "playback service did not start", error)
        }
    }

    override fun invalidate() {
        EngineEvents.removeListener(eventForwarder)
        worker.shutdown()
        super.invalidate()
    }

    companion object {
        const val EVENT_NAME = "EsmEngineEvent"
        private const val TAG = "EsmEngine"
    }
}
