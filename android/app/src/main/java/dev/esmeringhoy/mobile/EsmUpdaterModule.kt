package dev.esmeringhoy.mobile

import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.modules.core.DeviceEventManagerModule
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import java.io.FileOutputStream
import java.security.MessageDigest
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * The Android half of the GitHub Releases updater.
 *
 * Everything that touches the filesystem, the package manager or the installer
 * lives here: JavaScript decides *whether* an update exists and *what* to
 * download, this module does the download with progress, checks the file
 * against the installed app (package name, signing certificate, version code,
 * optional SHA-256) and hands the verified APK to Android's own installer.
 *
 * Nothing is installed silently: `install` only opens the system package
 * installer, and only after the user has allowed "install unknown apps" for
 * this app. The installed app is never touched before that succeeds.
 */
class EsmUpdaterModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    private val worker = Executors.newSingleThreadExecutor { runnable ->
        Thread(runnable, "esm-updater")
    }

    private val client: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(20, TimeUnit.SECONDS)
        .readTimeout(60, TimeUnit.SECONDS)
        .writeTimeout(30, TimeUnit.SECONDS)
        .followRedirects(true)
        .followSslRedirects(true)
        .build()

    @Volatile
    private var cancelled = false

    override fun getName(): String = "EsmUpdater"

    private val updatesDir: File
        get() = File(reactContext.cacheDir, "updates").apply { mkdirs() }

    private fun emitProgress(received: Long, total: Long) {
        val map = Arguments.createMap().apply {
            putDouble("received", received.toDouble())
            putDouble("total", total.toDouble())
            putDouble("percent", if (total > 0) (received.toDouble() / total.toDouble()) * 100.0 else 0.0)
        }
        try {
            reactContext
                .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                .emit(PROGRESS_EVENT, map)
        } catch (_: Throwable) {
            // The bridge can be gone while the app is tearing down; progress is
            // not worth crashing a download over.
        }
    }

    @ReactMethod
    fun getVersion(promise: Promise) {
        try {
            val info = packageInfo(reactContext.packageName, 0)
            val map = Arguments.createMap().apply {
                putString("versionName", info.versionName ?: "")
                putDouble("versionCode", versionCodeOf(info).toDouble())
                putString("packageName", reactContext.packageName)
            }
            promise.resolve(map)
        } catch (error: Throwable) {
            promise.reject("version_failed", error.message ?: "Could not read the app version.", error)
        }
    }

    @ReactMethod
    fun canInstall(promise: Promise) {
        try {
            val allowed = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                reactContext.packageManager.canRequestPackageInstalls()
            } else {
                true
            }
            promise.resolve(allowed)
        } catch (error: Throwable) {
            promise.resolve(false)
        }
    }

    @ReactMethod
    fun openInstallSettings(promise: Promise) {
        try {
            val intent = Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES).apply {
                data = Uri.parse("package:${reactContext.packageName}")
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            reactContext.startActivity(intent)
            promise.resolve(true)
        } catch (error: Throwable) {
            promise.reject("settings_failed", error.message ?: "Could not open the install settings.", error)
        }
    }

    @ReactMethod
    fun cancelDownload(promise: Promise) {
        cancelled = true
        promise.resolve(true)
    }

    /**
     * Downloads `url` (HTTPS only) into the app's cache and answers the file
     * path, its size and its SHA-256. A failed or cancelled transfer leaves no
     * partial file behind.
     */
    @ReactMethod
    fun download(url: String, fileName: String, promise: Promise) {
        if (!url.startsWith("https://")) {
            promise.reject("bad_url", "Updates must be downloaded over HTTPS.")
            return
        }
        val safeName = fileName.replace(Regex("[^A-Za-z0-9._-]"), "_").ifEmpty { "update.apk" }
        worker.execute {
            cancelled = false
            val target = File(updatesDir, safeName)
            val partial = File(updatesDir, "$safeName.part")
            try {
                if (partial.exists()) partial.delete()
                if (target.exists()) target.delete()
                val request = Request.Builder()
                    .url(url)
                    .header("user-agent", USER_AGENT)
                    .header("accept", "application/octet-stream")
                    .build()
                client.newCall(request).execute().use { response ->
                    if (!response.isSuccessful) {
                        promise.reject("download_failed", "The update server answered HTTP ${response.code}.")
                        return@execute
                    }
                    val body = response.body
                    if (body == null) {
                        promise.reject("download_failed", "The update server sent an empty file.")
                        return@execute
                    }
                    val total = body.contentLength()
                    val digest = MessageDigest.getInstance("SHA-256")
                    var received = 0L
                    var lastEmit = 0L
                    FileOutputStream(partial).use { out ->
                        body.byteStream().use { input ->
                            val buffer = ByteArray(64 * 1024)
                            while (true) {
                                if (cancelled) {
                                    throw IllegalStateException("cancelled")
                                }
                                val read = input.read(buffer)
                                if (read <= 0) break
                                out.write(buffer, 0, read)
                                digest.update(buffer, 0, read)
                                received += read
                                val now = System.currentTimeMillis()
                                if (now - lastEmit >= 120) {
                                    lastEmit = now
                                    emitProgress(received, total)
                                }
                            }
                            out.flush()
                        }
                    }
                    if (total > 0 && received != total) {
                        partial.delete()
                        promise.reject("download_failed", "The download stopped early. Try again.")
                        return@execute
                    }
                    if (target.exists()) target.delete()
                    if (!partial.renameTo(target)) {
                        partial.delete()
                        promise.reject("download_failed", "Could not save the update file.")
                        return@execute
                    }
                    emitProgress(received, if (total > 0) total else received)
                    val hex = digest.digest().joinToString("") { "%02x".format(it) }
                    val map = Arguments.createMap().apply {
                        putString("path", target.absolutePath)
                        putDouble("bytes", received.toDouble())
                        putString("sha256", hex)
                    }
                    promise.resolve(map)
                }
            } catch (error: Throwable) {
                partial.delete()
                if (cancelled) {
                    promise.reject("cancelled", "The download was cancelled.")
                } else {
                    promise.reject("download_failed", error.message ?: "The download failed.", error)
                }
            }
        }
    }

    /**
     * Checks a downloaded APK before it is offered to the installer:
     *  - the package name is this app's,
     *  - the signing certificate is the one this app was installed with,
     *  - the version code is newer than the installed one,
     *  - and, when the release published a checksum, the SHA-256 matches it.
     */
    @ReactMethod
    fun verify(path: String, expectedSha256: String, promise: Promise) {
        worker.execute {
            try {
                val file = File(path)
                if (!file.isFile || file.length() == 0L) {
                    promise.reject("verify_failed", "The update file is missing.")
                    return@execute
                }
                val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                    PackageManager.GET_SIGNING_CERTIFICATES
                } else {
                    @Suppress("DEPRECATION")
                    PackageManager.GET_SIGNATURES
                }
                val archive = reactContext.packageManager.getPackageArchiveInfo(path, flags)
                if (archive == null) {
                    promise.reject("verify_failed", "The downloaded file is not a valid Android app.")
                    return@execute
                }
                val installed = packageInfo(reactContext.packageName, flags)
                val archivePackage = archive.packageName ?: ""
                val samePackage = archivePackage == reactContext.packageName
                val signerMatch = signerDigest(archive).isNotEmpty() && signerDigest(archive) == signerDigest(installed)
                val archiveCode = versionCodeOf(archive)
                val installedCode = versionCodeOf(installed)
                val newer = archiveCode > installedCode
                val actualSha = sha256Of(file)
                val expected = expectedSha256.trim().lowercase()
                val checksumMatch = expected.isEmpty() || expected == actualSha

                val reason = when {
                    !samePackage -> "That update is for a different app."
                    !signerMatch -> "That update was signed with a different key and cannot replace this app."
                    !newer -> "That update is not newer than the version installed."
                    !checksumMatch -> "The update file failed its checksum check."
                    else -> ""
                }
                val map = Arguments.createMap().apply {
                    putBoolean("ok", reason.isEmpty())
                    putString("reason", reason)
                    putString("packageName", archivePackage)
                    putBoolean("signerMatch", signerMatch)
                    putDouble("versionCode", archiveCode.toDouble())
                    putString("versionName", archive.versionName ?: "")
                    putString("sha256", actualSha)
                    putBoolean("checksumMatch", checksumMatch)
                }
                promise.resolve(map)
            } catch (error: Throwable) {
                promise.reject("verify_failed", error.message ?: "Could not verify the update.", error)
            }
        }
    }

    /**
     * Opens Android's package installer for a verified APK. When the user has
     * not allowed installs from this app yet, answers `needsPermission` instead
     * of throwing so the UI can send them to the setting.
     */
    @ReactMethod
    fun install(path: String, promise: Promise) {
        try {
            val file = File(path)
            if (!file.isFile) {
                promise.reject("install_failed", "The update file is missing.")
                return
            }
            val allowed = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                reactContext.packageManager.canRequestPackageInstalls()
            } else {
                true
            }
            if (!allowed) {
                val map = Arguments.createMap().apply {
                    putBoolean("started", false)
                    putBoolean("needsPermission", true)
                }
                promise.resolve(map)
                return
            }
            val uri = FileProvider.getUriForFile(reactContext, "${reactContext.packageName}.updates", file)
            val intent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri, "application/vnd.android.package-archive")
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            reactContext.startActivity(intent)
            val map = Arguments.createMap().apply {
                putBoolean("started", true)
                putBoolean("needsPermission", false)
            }
            promise.resolve(map)
        } catch (error: Throwable) {
            promise.reject("install_failed", error.message ?: "Could not open the installer.", error)
        }
    }

    @ReactMethod
    fun cleanup(promise: Promise) {
        worker.execute {
            try {
                updatesDir.listFiles()?.forEach { it.delete() }
                promise.resolve(true)
            } catch (_: Throwable) {
                promise.resolve(false)
            }
        }
    }

    private fun packageInfo(name: String, flags: Int): PackageInfo {
        val pm = reactContext.packageManager
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            pm.getPackageInfo(name, PackageManager.PackageInfoFlags.of(flags.toLong()))
        } else {
            @Suppress("DEPRECATION")
            pm.getPackageInfo(name, flags)
        }
    }

    private fun versionCodeOf(info: PackageInfo): Long =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) info.longVersionCode else {
            @Suppress("DEPRECATION")
            info.versionCode.toLong()
        }

    private fun signerDigest(info: PackageInfo): String {
        val signatures = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            val signing = info.signingInfo ?: return ""
            if (signing.hasMultipleSigners()) signing.apkContentsSigners else signing.signingCertificateHistory
        } else {
            @Suppress("DEPRECATION")
            info.signatures
        } ?: return ""
        val first = signatures.firstOrNull() ?: return ""
        return MessageDigest.getInstance("SHA-256").digest(first.toByteArray()).joinToString("") { "%02x".format(it) }
    }

    private fun sha256Of(file: File): String {
        val digest = MessageDigest.getInstance("SHA-256")
        file.inputStream().use { input ->
            val buffer = ByteArray(64 * 1024)
            while (true) {
                val read = input.read(buffer)
                if (read <= 0) break
                digest.update(buffer, 0, read)
            }
        }
        return digest.digest().joinToString("") { "%02x".format(it) }
    }

    override fun invalidate() {
        cancelled = true
        super.invalidate()
    }

    companion object {
        const val PROGRESS_EVENT = "EsmUpdaterProgress"
        private const val USER_AGENT = "Esmeringhoy-Android/1.0"
    }
}
