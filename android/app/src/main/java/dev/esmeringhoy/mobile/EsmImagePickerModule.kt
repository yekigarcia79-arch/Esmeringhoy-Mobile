package dev.esmeringhoy.mobile

import android.app.Activity
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.media.ExifInterface
import android.net.Uri
import android.os.Build
import android.provider.MediaStore
import android.util.Base64
import com.facebook.react.bridge.ActivityEventListener
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import java.io.ByteArrayOutputStream
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * Picks a picture from the gallery and crops it to the square the profile
 * shows.
 *
 * The system picker hands back a content:// URI, which is only readable while
 * this process holds the grant; the module therefore keeps the URI it was
 * given and does the crop itself instead of asking JavaScript to decode and
 * re-encode a multi-megapixel photo. The preview sent to JavaScript is
 * downscaled to at most 1080 px so the crop sheet can show it without
 * shipping a 12 MP bitmap across the bridge, and the crop is taken from the
 * original at up to 2048 px so the 256 px avatar is still sharp.
 */
class EsmImagePickerModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext), ActivityEventListener {

    private var pending: Promise? = null
    private var picked: Uri? = null
    private var previewWidth = 0
    private var previewHeight = 0

    init {
        reactContext.addActivityEventListener(this)
    }

    override fun getName(): String = "EsmImagePicker"

    @ReactMethod
    fun pick(promise: Promise) {
        val activity = currentActivity
        if (activity == null) {
            promise.reject("no_activity", "The app is not in the foreground.")
            return
        }
        if (pending != null) {
            promise.reject("busy", "A picture is already being chosen.")
            return
        }
        // Android 13+ has the system photo picker, which shows the gallery
        // grid without any storage permission. Older releases get the
        // document picker, which grants the same one-file read access.
        val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            Intent(MediaStore.ACTION_PICK_IMAGES).setType("image/*")
        } else {
            Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("image/*")
        }
        pending = promise
        try {
            activity.startActivityForResult(intent, REQUEST_PICK)
        } catch (error: Throwable) {
            pending = null
            promise.reject("pick_failed", error)
        }
    }

    override fun onActivityResult(activity: Activity, requestCode: Int, resultCode: Int, data: Intent?) {
        if (requestCode != REQUEST_PICK) return
        val promise = pending ?: return
        pending = null
        if (resultCode != Activity.RESULT_OK) {
            // Backing out of the picker is not an error: the sheet simply
            // stays on the picture it already had.
            promise.resolve(null)
            return
        }
        val uri = data?.data
        if (uri == null) {
            promise.reject("no_image", "No picture was returned.")
            return
        }
        Thread {
            try {
                val map = preview(uri)
                promise.resolve(map)
            } catch (error: Throwable) {
                promise.reject("pick_failed", error)
            }
        }.start()
    }

    override fun onNewIntent(intent: Intent) = Unit

    /**
     * Crops the square (x, y, size) — in preview pixels — out of the original
     * and answers a 256 px JPEG data URL. The preview is the oriented,
     * downscaled copy JavaScript has been dragging around, so the mapping
     * back to the original is a plain scale once the original is oriented the
     * same way.
     */
    @ReactMethod
    fun crop(x: Double, y: Double, size: Double, out: Int, promise: Promise) {
        val uri = picked
        if (uri == null || previewWidth <= 0 || previewHeight <= 0) {
            promise.reject("no_image", "Choose a picture first.")
            return
        }
        val side = out.coerceIn(64, 512)
        Thread {
            try {
                val bitmap = decode(uri, MAX_CROP_PX)
                val sx = bitmap.width.toFloat() / previewWidth
                val sy = bitmap.height.toFloat() / previewHeight
                val left = (x * sx).roundToInt().coerceIn(0, bitmap.width - 1)
                val top = (y * sy).roundToInt().coerceIn(0, bitmap.height - 1)
                val span = (size * sx).roundToInt().coerceIn(1, min(bitmap.width - left, bitmap.height - top))
                val region = Bitmap.createBitmap(bitmap, left, top, span, span)
                val scaled = Bitmap.createScaledBitmap(region, side, side, true)
                val dataUrl = jpegDataUrl(scaled, 86)
                if (region !== bitmap) region.recycle()
                if (scaled !== region) scaled.recycle()
                bitmap.recycle()
                promise.resolve(
                    Arguments.createMap().apply {
                        putString("dataUrl", dataUrl)
                        putInt("width", side)
                        putInt("height", side)
                    },
                )
            } catch (error: Throwable) {
                promise.reject("crop_failed", error)
            }
        }.start()
    }

    private fun preview(uri: Uri): com.facebook.react.bridge.WritableMap {
        val resolver = reactContext.contentResolver
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        resolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, bounds) }
        val origWidth = bounds.outWidth
        val origHeight = bounds.outHeight
        if (origWidth <= 0 || origHeight <= 0) {
            throw IllegalStateException("That file is not a picture.")
        }
        val bitmap = decode(uri, PREVIEW_MAX_PX)
        previewWidth = bitmap.width
        previewHeight = bitmap.height
        picked = uri
        val dataUrl = jpegDataUrl(bitmap, 88)
        val map = Arguments.createMap().apply {
            putString("uri", uri.toString())
            putInt("width", bitmap.width)
            putInt("height", bitmap.height)
            putInt("origWidth", origWidth)
            putInt("origHeight", origHeight)
            putString("dataUrl", dataUrl)
        }
        bitmap.recycle()
        return map
    }

    /** Decodes the picture, oriented upright, with its long side at most [maxPx]. */
    private fun decode(uri: Uri, maxPx: Int): Bitmap {
        val resolver = reactContext.contentResolver
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        resolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, bounds) }
        val longest = max(bounds.outWidth, bounds.outHeight)
        if (longest <= 0) throw IllegalStateException("That file is not a picture.")
        var sample = 1
        while (longest / sample > maxPx) sample *= 2
        val options = BitmapFactory.Options().apply { inSampleSize = sample }
        val decoded = resolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, options) }
            ?: throw IllegalStateException("That picture could not be read.")
        return orient(uri, decoded)
    }

    /**
     * Camera photos are stored sideways and carry the rotation in EXIF. The
     * preview and the crop both go through here, so the square the listener
     * framed is the square that is saved.
     */
    private fun orient(uri: Uri, bitmap: Bitmap): Bitmap {
        val orientation = try {
            reactContext.contentResolver.openInputStream(uri)?.use { stream ->
                ExifInterface(stream).getAttributeInt(
                    ExifInterface.TAG_ORIENTATION,
                    ExifInterface.ORIENTATION_NORMAL,
                )
            } ?: ExifInterface.ORIENTATION_NORMAL
        } catch (error: Throwable) {
            ExifInterface.ORIENTATION_NORMAL
        }
        val matrix = Matrix()
        when (orientation) {
            ExifInterface.ORIENTATION_ROTATE_90 -> matrix.setRotate(90f)
            ExifInterface.ORIENTATION_ROTATE_180 -> matrix.setRotate(180f)
            ExifInterface.ORIENTATION_ROTATE_270 -> matrix.setRotate(-90f)
            ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> matrix.setScale(-1f, 1f)
            ExifInterface.ORIENTATION_FLIP_VERTICAL -> matrix.setScale(1f, -1f)
            ExifInterface.ORIENTATION_TRANSPOSE -> {
                matrix.setRotate(90f)
                matrix.postScale(-1f, 1f)
            }
            ExifInterface.ORIENTATION_TRANSVERSE -> {
                matrix.setRotate(-90f)
                matrix.postScale(-1f, 1f)
            }
            else -> return bitmap
        }
        val rotated = Bitmap.createBitmap(bitmap, 0, 0, bitmap.width, bitmap.height, matrix, true)
        if (rotated !== bitmap) bitmap.recycle()
        return rotated
    }

    private fun jpegDataUrl(bitmap: Bitmap, quality: Int): String {
        val out = ByteArrayOutputStream()
        bitmap.compress(Bitmap.CompressFormat.JPEG, quality, out)
        val base64 = Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
        return "data:image/jpeg;base64,$base64"
    }

    private companion object {
        const val REQUEST_PICK = 4117
        const val PREVIEW_MAX_PX = 1080
        const val MAX_CROP_PX = 2048
    }
}
