package dev.esmeringhoy.mobile

import android.content.Context
import android.graphics.SurfaceTexture
import android.view.TextureView
import android.view.View
import com.facebook.react.bridge.Dynamic
import com.facebook.react.uimanager.SimpleViewManager
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.annotations.ReactProp

/**
 * The picture half of the player.
 *
 * A bare TextureView, not a PlayerView: the engine owns the media3 player and
 * only needs a surface to draw on. Everything else — starting, seeking, pausing
 * — is driven by the audio player's position through [ExoEngine.syncVideo], the
 * same way the desktop client keeps its muted <video> glued to its <audio>.
 *
 * A TextureView rather than a SurfaceView on purpose: a SurfaceView is
 * composited behind the window, so the app's own opaque layers hid it — a
 * black rectangle where the picture should be. A TextureView is drawn inside
 * the view hierarchy like any other view, which is what a picture under a
 * translucent scrim needs.
 */
class EsmVideoView(context: Context) : TextureView(context) {

    private var videoId: String? = null
    private var position: Double = 0.0
    private var paused: Boolean = false

    init {
        surfaceTextureListener = object : SurfaceTextureListener {
            override fun onSurfaceTextureAvailable(
                texture: SurfaceTexture,
                width: Int,
                height: Int,
            ) {
                videoId?.let { EsmEngineHolder.exo?.setVideo(it, position) }
            }

            override fun onSurfaceTextureSizeChanged(
                texture: SurfaceTexture,
                width: Int,
                height: Int,
            ) = Unit

            override fun onSurfaceTextureDestroyed(texture: SurfaceTexture): Boolean = true

            override fun onSurfaceTextureUpdated(texture: SurfaceTexture) = Unit
        }
    }

    override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
        super.onSizeChanged(w, h, oldw, oldh)
    }

    fun setVideo(next: String?) {
        videoId = next
        if (next.isNullOrEmpty()) return
        EsmEngineHolder.exo?.setVideo(next, position)
    }

    fun setPosition(next: Double) {
        position = next
        EsmEngineHolder.exo?.syncVideo(next, paused)
    }

    fun setPaused(next: Boolean) {
        paused = next
        EsmEngineHolder.exo?.syncVideo(position, next)
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        EsmEngineHolder.exo?.attachVideoView(this)
        videoId?.let { EsmEngineHolder.exo?.setVideo(it, position) }
    }

    override fun onWindowVisibilityChanged(visibility: Int) {
        super.onWindowVisibilityChanged(visibility)
        EsmEngineHolder.exo?.setVideoVisible(visibility == View.VISIBLE)
    }

    override fun onDetachedFromWindow() {
        EsmEngineHolder.exo?.attachVideoView(null)
        super.onDetachedFromWindow()
    }
}

class EsmVideoViewManager : SimpleViewManager<EsmVideoView>() {

    override fun getName(): String = "EsmVideoView"

    override fun createViewInstance(reactContext: ThemedReactContext): EsmVideoView =
        // No background: a TextureView refuses a drawable, and the black the
        // picture sits on comes from the panel that holds it.
        EsmVideoView(reactContext)

    @ReactProp(name = "videoId")
    fun setVideoId(view: EsmVideoView, id: String?) {
        view.setVideo(id)
    }

    // Named syncPosition, not position: a prop called `position` collides
    // with the style key of the same name and arrives as the string "absolute".
    @ReactProp(name = "syncPosition")
    fun setPosition(view: EsmVideoView, position: Dynamic) {
        view.setPosition(position.asDouble())
    }

    @ReactProp(name = "paused", defaultBoolean = false)
    fun setPaused(view: EsmVideoView, paused: Boolean) {
        view.setPaused(paused)
    }
}
