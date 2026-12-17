package dev.esmeringhoy.mobile

import java.util.concurrent.CopyOnWriteArrayList

/**
 * Event fan-out from the C++ engine and ExoPlayer.
 *
 * The native side looks this class up once (see jni_common.cpp) and calls
 * [emit] from worker threads, so the handlers must be cheap and must not touch
 * views directly. [EsmEngineModule] marshals onto the RN thread and
 * [PlaybackService] mirrors the MediaSession — both need events, so this is a
 * fan-out rather than a single listener slot.
 */
object EngineEvents {
    private val listeners = CopyOnWriteArrayList<(name: String, payloadJson: String) -> Unit>()

    fun addListener(handler: (String, String) -> Unit) {
        listeners.addIfAbsent(handler)
    }

    fun removeListener(handler: (String, String) -> Unit) {
        listeners.remove(handler)
    }

    @JvmStatic
    fun emit(name: String, payloadJson: String) {
        for (listener in listeners) {
            try {
                listener(name, payloadJson)
            } catch (error: Throwable) {
                // A dead consumer must never take the audio path down.
                android.util.Log.w("EngineEvents", "listener failed", error)
            }
        }
    }
}
