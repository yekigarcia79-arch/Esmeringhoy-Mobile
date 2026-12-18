package dev.esmeringhoy.mobile

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.os.IBinder
import android.support.v4.media.MediaMetadataCompat
import android.support.v4.media.session.MediaSessionCompat
import android.support.v4.media.session.PlaybackStateCompat
import android.util.Base64
import androidx.core.app.NotificationCompat
import org.json.JSONObject

/**
 * Foreground playback service.
 *
 * Owns the MediaSession, the notification and audio focus. Playback itself
 * runs in [ExoEngine] (the pipeline that actually produces audio), with the
 * C++ [EsmEngine] as a fallback for older builds; either way the session
 * mirrors engine events rather than keeping its own state.
 */
class PlaybackService : Service() {

    companion object {
        private const val CHANNEL_ID = "esmeringhoy_playback"
        private const val NOTIFICATION_ID = 41

        const val ACTION_TOGGLE = "dev.esmeringhoy.mobile.TOGGLE"
        const val ACTION_NEXT = "dev.esmeringhoy.mobile.NEXT"
        const val ACTION_PREVIOUS = "dev.esmeringhoy.mobile.PREVIOUS"
        const val ACTION_STOP = "dev.esmeringhoy.mobile.STOP"

        @Volatile
        var isRunning: Boolean = false
            private set
    }

    private lateinit var session: MediaSessionCompat
    private val artworkLoader = java.util.concurrent.Executors.newSingleThreadExecutor()
    private val engine: EsmEngine?
        get() = EsmEngineHolder.engine

    // The real audio pipeline. The C++ engine remains the fallback for cache,
    // import and lyrics, but it must not be driven while ExoPlayer is playing:
    // two sinks would render two streams at once.
    private val exo: ExoEngine?
        get() = EsmEngineHolder.exo

    private fun togglePlayback() {
        exo?.togglePause() ?: engine?.togglePause()
    }

    private fun skipNext() {
        exo?.advance("next") ?: engine?.playNext()
    }

    private fun skipPrevious() {
        exo?.advance("prev") ?: engine?.playPrevious()
    }

    private fun seekTo(seconds: Double) {
        exo?.seek(seconds) ?: engine?.seek(seconds)
    }

    private fun stopPlayback() {
        exo?.stop()
        engine?.stop()
    }
    private var currentTitle: String = ""
    private var currentArtist: String = ""
    private var currentAlbum: String = ""
    private var currentArtwork: Bitmap? = null
    private var currentDurationMs: Long = 0L
    private var isPlaying: Boolean = false

    private val eventHandler: (String, String) -> Unit = { name, payload ->
        when (name) {
            "player:track-changed" -> onTrackChanged(payload)
            "player:position" -> onPosition(payload)
            "player:idle" -> onIdle()
            "player:error" -> onError(payload)
        }
    }

    override fun onCreate() {
        super.onCreate()
        createChannel()
        session = MediaSessionCompat(this, "Esmeringhoy").apply {
            setCallback(object : MediaSessionCompat.Callback() {
                override fun onPlay() {
                    exo?.play() ?: togglePlayback()
                }

                override fun onPause() {
                    exo?.pause() ?: togglePlayback()
                }

                override fun onSkipToNext() {
                    skipNext()
                }

                override fun onSkipToPrevious() {
                    skipPrevious()
                }

                override fun onSeekTo(pos: Long) {
                    seekTo(pos / 1000.0)
                }

                override fun onStop() {
                    stopPlayback()
                    stopSelf()
                }
            })
            isActive = true
            setSessionActivity(
                PendingIntent.getActivity(
                    this@PlaybackService,
                    0,
                    Intent(this@PlaybackService, MainActivity::class.java),
                    PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
                ),
            )
        }
        EngineEvents.addListener(eventHandler)
        // The first track change can happen before this service exists (the
        // module loads, then starts the service). Seed the session from the
        // pipeline's current state so the notification is never blank.
        hydrate(EsmEngineHolder.exo?.state())
        isRunning = true
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_TOGGLE -> togglePlayback()
            ACTION_NEXT -> skipNext()
            ACTION_PREVIOUS -> skipPrevious()
            ACTION_STOP -> {
                stopPlayback()
                stopSelf()
            }
            else -> Unit
        }
        startForeground(NOTIFICATION_ID, buildNotification())
        return START_STICKY
    }

    /**
     * Swiping the app out of recents is the listener saying they are done.
     * Without this the foreground service outlives the task and the sound
     * keeps going from the notification shade after the app looks closed.
     */
    override fun onTaskRemoved(rootIntent: Intent?) {
        stopPlayback()
        stopSelf()
        super.onTaskRemoved(rootIntent)
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onDestroy() {
        EngineEvents.removeListener(eventHandler)
        artworkLoader.shutdownNow()
        session.isActive = false
        session.release()
        isRunning = false
        // The service is going away because the task was removed or the
        // notification's stop was pressed. The audio lives in the engine, not
        // in the service, so it has to be taken down here or the track keeps
        // playing with nothing on screen and no notification.
        stopPlayback()
        super.onDestroy()

        // Swiping the app away leaves no task behind, and with no task there is
        // nothing to come back to: the process goes with it instead of sitting
        // in the background. A service stopped while the app still has a task
        // (playback ended, notification stop) leaves the process alone.
        val manager = getSystemService(android.app.ActivityManager::class.java)
        if (manager?.appTasks.isNullOrEmpty()) {
            android.os.Process.killProcess(android.os.Process.myPid())
        }
    }

    // ------------------------------------------------------------- events
    private fun onTrackChanged(payload: String) {
        val doc = JSONObject(payload)
        val track = doc.optJSONObject("track") ?: return
        applyMetadata(track, doc.optDouble("duration", 0.0))
        pushState(PlaybackStateCompat.STATE_PLAYING, 0L)
        refreshNotification()
    }

    private fun hydrate(stateJson: String?) {
        if (stateJson == null) return
        try {
            val doc = JSONObject(stateJson)
            val track = doc.optJSONObject("track") ?: return
            applyMetadata(track, doc.optDouble("duration", 0.0))
        } catch (_: Throwable) {
            // A malformed snapshot is not worth taking the service down for.
        }
    }

    private fun applyMetadata(track: JSONObject, durationSecs: Double) {
        currentTitle = track.optString("title", "Unknown")
        currentArtist = track.optString("artist", "")
        currentAlbum = track.optString("album", "")
        val secs = if (durationSecs > 0) durationSecs else track.optDouble("duration", 0.0)
        currentDurationMs = (secs * 1000).toLong()
        val thumb = track.optString("thumb", "")
        currentArtwork = decodeArtwork(thumb)
        pushMetadata()
        if (currentArtwork == null && thumb.isNotEmpty()) fetchArtwork(thumb)
    }

    /**
     * The lock screen and the system media panel read this, not the
     * notification text: without a duration the scrubber sits at 0:00 and
     * without artwork the panel shows a placeholder.
     */
    private fun pushMetadata() {
        val art = currentArtwork
        val builder = MediaMetadataCompat.Builder()
            .putString(MediaMetadataCompat.METADATA_KEY_TITLE, currentTitle)
            .putString(MediaMetadataCompat.METADATA_KEY_ARTIST, currentArtist)
            .putString(MediaMetadataCompat.METADATA_KEY_ALBUM, currentAlbum)
            .putLong(MediaMetadataCompat.METADATA_KEY_DURATION, currentDurationMs)
        if (art != null) {
            builder.putBitmap(MediaMetadataCompat.METADATA_KEY_ALBUM_ART, art)
            builder.putBitmap(MediaMetadataCompat.METADATA_KEY_ART, art)
        }
        session.setMetadata(builder.build())
    }

    /** Artwork that arrives as a URL rather than a data: URL is fetched here. */
    private fun fetchArtwork(url: String) {
        if (!url.startsWith("http")) {
            android.util.Log.w("PlaybackService", "artwork unusable: ${url.take(24)}")
            return
        }
        artworkLoader.execute {
            val bitmap = runCatching {
                java.net.URL(url).openStream().use { stream ->
                    BitmapFactory.decodeStream(stream)
                }
            }.getOrNull()
            if (bitmap == null) {
                android.util.Log.w("PlaybackService", "artwork fetch failed: ${url.take(60)}")
                return@execute
            }
            currentArtwork = bitmap
            onMainThread {
                pushMetadata()
                refreshNotification()
            }
        }
    }

    private fun onMainThread(block: () -> Unit) {
        android.os.Handler(mainLooper).post(block)
    }

    private fun onPosition(payload: String) {
        val doc = JSONObject(payload)
        val stateName = doc.optString("state", "playing")
        val posMs = (doc.optDouble("pos", 0.0) * 1000).toLong()
        val durMs = (doc.optDouble("duration", 0.0) * 1000).toLong()
        isPlaying = stateName == "playing"
        // The pipeline learns the real length when the file opens; the panel
        // needs it to show a scrubber, so copy it into the metadata once.
        if (durMs > 0 && kotlin.math.abs(durMs - currentDurationMs) > 1000) {
            currentDurationMs = durMs
            pushMetadata()
        }
        val state = when (stateName) {
            "playing" -> PlaybackStateCompat.STATE_PLAYING
            "paused" -> PlaybackStateCompat.STATE_PAUSED
            "loading" -> PlaybackStateCompat.STATE_BUFFERING
            else -> PlaybackStateCompat.STATE_PAUSED
        }
        pushState(state, posMs)
    }

    private fun onIdle() {
        isPlaying = false
        pushState(PlaybackStateCompat.STATE_STOPPED, 0L)
        refreshNotification()
    }

    private fun onError(payload: String) {
        val message = JSONObject(payload).optString("message", "playback error")
        android.util.Log.w("PlaybackService", "playback error: $message")
        // Keep the track on screen: only the state says it failed, so the panel
        // still shows what was playing instead of an error-code title.
        pushState(PlaybackStateCompat.STATE_ERROR, 0L)
        refreshNotification()
    }

    private fun pushState(state: Int, positionMs: Long) {
        session.setPlaybackState(
            PlaybackStateCompat.Builder()
                .setActions(
                    PlaybackStateCompat.ACTION_PLAY or
                        PlaybackStateCompat.ACTION_PAUSE or
                        PlaybackStateCompat.ACTION_PLAY_PAUSE or
                        PlaybackStateCompat.ACTION_SKIP_TO_NEXT or
                        PlaybackStateCompat.ACTION_SKIP_TO_PREVIOUS or
                        PlaybackStateCompat.ACTION_SEEK_TO or
                        PlaybackStateCompat.ACTION_STOP
                )
                .setState(state, positionMs, if (state == PlaybackStateCompat.STATE_PLAYING) 1f else 0f)
                .build()
        )
    }

    // ------------------------------------------------------- notification
    private fun createChannel() {
        val manager = getSystemService(NotificationManager::class.java)
        if (manager.getNotificationChannel(CHANNEL_ID) == null) {
            manager.createNotificationChannel(
                NotificationChannel(
                    CHANNEL_ID,
                    "Playback",
                    NotificationManager.IMPORTANCE_LOW
                ).apply { setShowBadge(false) }
            )
        }
    }

    private fun buildNotification(): Notification {
        val contentIntent = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )

        val builder = NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_media_play)
            .setContentTitle(currentTitle.ifEmpty { "Esmeringhoy" })
            .setContentText(currentArtist)
            .setContentIntent(contentIntent)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOnlyAlertOnce(true)
            .setOngoing(isPlaying)
            .addAction(
                android.R.drawable.ic_media_previous,
                "Previous",
                serviceIntent(ACTION_PREVIOUS, 1)
            )
            .addAction(
                if (isPlaying) android.R.drawable.ic_media_pause else android.R.drawable.ic_media_play,
                if (isPlaying) "Pause" else "Play",
                serviceIntent(ACTION_TOGGLE, 2)
            )
            .addAction(
                android.R.drawable.ic_media_next,
                "Next",
                serviceIntent(ACTION_NEXT, 3)
            )

        currentArtwork?.let { builder.setLargeIcon(it) }

        val style = androidx.media.app.NotificationCompat.MediaStyle()
            .setMediaSession(session.sessionToken)
            .setShowActionsInCompactView(0, 1, 2)
        builder.setStyle(style)
        return builder.build()
    }

    private fun serviceIntent(action: String, requestCode: Int): PendingIntent {
        val intent = Intent(this, PlaybackService::class.java).setAction(action)
        return PendingIntent.getService(
            this,
            requestCode,
            intent,
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
    }

    private fun refreshNotification() {
        val manager = getSystemService(NotificationManager::class.java)
        manager.notify(NOTIFICATION_ID, buildNotification())
    }

    /** Artwork arrives as a data: URL from the backend thumbnail route. */
    private fun decodeArtwork(thumb: String): Bitmap? {
        if (!thumb.startsWith("data:")) return null
        val comma = thumb.indexOf(',')
        if (comma < 0) return null
        return try {
            val payload = thumb.substring(comma + 1).replace(Regex("\\s"), "")
            val bytes = Base64.decode(payload, Base64.DEFAULT)
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
        } catch (_: Throwable) {
            null
        }
    }
}
