package dev.esmeringhoy.mobile

import android.content.SharedPreferences
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

/**
 * Keystore-backed storage for the session token.
 *
 * The token never touches AsyncStorage or SharedPreferences in the clear: the
 * file is encrypted with a key held in the Android Keystore, which is the
 * mobile equivalent of the desktop keyring entry.
 */
class SecureStoreModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    override fun getName(): String = "EsmSecureStore"

    private val prefs: SharedPreferences by lazy {
        val masterKey = MasterKey.Builder(reactContext)
            .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
            .build()
        EncryptedSharedPreferences.create(
            reactContext,
            "esm_secure",
            masterKey,
            EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
            EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM,
        )
    }

    @ReactMethod
    fun setItem(key: String, value: String, promise: Promise) {
        try {
            prefs.edit().putString(key, value).apply()
            promise.resolve(true)
        } catch (error: Throwable) {
            promise.reject("secure_store_write", error)
        }
    }

    @ReactMethod
    fun getItem(key: String, promise: Promise) {
        try {
            promise.resolve(prefs.getString(key, null))
        } catch (error: Throwable) {
            promise.reject("secure_store_read", error)
        }
    }

    @ReactMethod
    fun removeItem(key: String, promise: Promise) {
        try {
            prefs.edit().remove(key).apply()
            promise.resolve(true)
        } catch (error: Throwable) {
            promise.reject("secure_store_delete", error)
        }
    }

    @ReactMethod
    fun addListener(eventName: String) = Unit

    @ReactMethod
    fun removeListeners(count: Double) = Unit

}
