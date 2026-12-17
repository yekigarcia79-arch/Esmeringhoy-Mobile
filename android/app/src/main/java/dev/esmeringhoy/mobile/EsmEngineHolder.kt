package dev.esmeringhoy.mobile

/**
 * Single engine instance shared by the React Native module and the playback
 * service.
 *
 * The service is started from the module, so it cannot be handed the engine
 * through an Intent (that would need the handle to be Parcelable). One
 * process-wide reference is simpler and keeps the C++ engine the only owner
 * of cache/import/lyrics state.
 *
 * [exo] is the pipeline that actually produces audio; the MediaSession and the
 * notification drive it. [engine] stays as the fallback for cache, import and
 * lyrics.
 */
object EsmEngineHolder {
    @Volatile
    var engine: EsmEngine? = null

    @Volatile
    var exo: ExoEngine? = null
}
