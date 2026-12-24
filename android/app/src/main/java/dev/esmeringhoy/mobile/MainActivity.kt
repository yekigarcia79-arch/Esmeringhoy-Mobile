package dev.esmeringhoy.mobile

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.fabricEnabled
import com.facebook.react.defaults.DefaultReactActivityDelegate

class MainActivity : ReactActivity() {

    override fun getMainComponentName(): String = "Esmeringhoy"

    override fun createReactActivityDelegate(): ReactActivityDelegate =
        DefaultReactActivityDelegate(this, mainComponentName, fabricEnabled)

    override fun onCreate(savedInstanceState: Bundle?) {
        // null on purpose: React Native's template does the same, because
        // restoring fragment state makes the React root re-attach to a stale
        // surface after process death.
        super.onCreate(null)
        applyStatusBarInset()
        requestNotificationPermission()
        android.util.Log.i("EsmEngine", "MainActivity.onCreate")
    }

    /**
     * The activity is launched with singleTask, so an activation link lands on
     * the existing instance as a fresh intent. getIntent() keeps returning the
     * original launch intent until it is replaced, and React Native's Linking
     * reads that.
     */
    override fun onNewIntent(intent: Intent) {
        setIntent(intent)
        super.onNewIntent(intent)
    }

    /**
     * Android 13+ hides every notification — the playback notification
     * included — until POST_NOTIFICATIONS is granted at runtime. Declaring it
     * in the manifest is not enough.
     */
    private fun requestNotificationPermission() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return
        if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) ==
            PackageManager.PERMISSION_GRANTED
        ) {
            return
        }
        requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), REQUEST_NOTIFICATIONS)
    }

    /**
     * The app draws edge to edge on Android 15+, which puts the first line of
     * every screen under the clock. StatusBar.currentHeight reports 0 here, so
     * the inset comes from the window instead: pad the content view by the
     * status bar and cutout height once insets arrive.
     *
     * Edge-to-edge also stops adjustResize from shrinking the window for the
     * keyboard, so the IME inset is applied by hand: a sheet's Save button has
     * to stay above the keys instead of hiding behind them.
     */
    private fun applyStatusBarInset() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return
        window.decorView.setOnApplyWindowInsetsListener { view, insets ->
            val bars = insets.getInsets(
                android.view.WindowInsets.Type.statusBars() or
                    android.view.WindowInsets.Type.displayCutout(),
            )
            val ime = insets.getInsets(android.view.WindowInsets.Type.ime())
            view.setPadding(bars.left, bars.top, bars.right, ime.bottom)
            insets
        }
    }

    override fun onDestroy() {
        if (isFinishing) {
            // Closing the app closes the sound with it. The service is only the
            // notification; the audio lives in the engine, so stopping the
            // service alone left the track playing with nothing on screen.
            EsmEngineHolder.exo?.stop()
            EsmEngineHolder.engine?.stop()
            stopService(Intent(this, PlaybackService::class.java))
        }
        super.onDestroy()
    }

    private companion object {
        const val REQUEST_NOTIFICATIONS = 41
    }
}
