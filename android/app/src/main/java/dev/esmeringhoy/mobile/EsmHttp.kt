package dev.esmeringhoy.mobile

import android.util.Base64
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.util.concurrent.TimeUnit

/**
 * Socket layer for the C++ engine.
 *
 * The engine builds every request, decides Range windows, resumes downloads
 * and validates containers. Only the actual transfer happens here, so the app
 * uses platform TLS and respects the device's proxy/VPN configuration instead
 * of bundling a second TLS stack.
 *
 * Called from native code on a worker thread — never on the main thread.
 */
object EsmHttp {

    private val client: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .writeTimeout(30, TimeUnit.SECONDS)
        .followRedirects(true)
        .build()

    private val jsonMedia = "application/json; charset=utf-8".toMediaType()
    private val binMedia = "application/octet-stream".toMediaType()

    @JvmStatic
    fun perform(method: String, url: String, headersJson: String, body: String): String {
        return try {
            val builder = Request.Builder().url(url)
            val headers = JSONObject(headersJson)
            var contentType = "application/json"
            headers.keys().forEach { key ->
                val value = headers.optString(key)
                if (key.equals("content-type", ignoreCase = true)) contentType = value
                builder.header(key, value)
            }

            val requestBody = when {
                !body.isNullOrEmpty() -> {
                    val media = if (contentType.contains("json")) jsonMedia else binMedia
                    body.toRequestBody(media)
                }
                method == "POST" || method == "PUT" -> "".toRequestBody(jsonMedia)
                else -> null
            }
            builder.method(method, requestBody)

            client.newCall(builder.build()).execute().use { response ->
                val bytes = response.body?.bytes() ?: ByteArray(0)
                val headerObj = JSONObject()
                response.headers.forEach { (name, value) ->
                    headerObj.put(name.lowercase(), value)
                }
                JSONObject()
                    .put("status", response.code)
                    .put("headers", headerObj)
                    .put("body", Base64.encodeToString(bytes, Base64.NO_WRAP))
                    .toString()
            }
        } catch (error: Exception) {
            JSONObject()
                .put("status", 0)
                .put("headers", JSONObject())
                .put("body", "")
                .put("error", error.message ?: error.javaClass.simpleName)
                .toString()
        }
    }
}
