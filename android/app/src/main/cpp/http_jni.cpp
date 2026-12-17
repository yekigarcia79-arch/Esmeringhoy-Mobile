// HTTP transport backed by Kotlin/OkHttp.
//
// Rationale (documented in shared/MIGRATION.md): the NDK ships no TLS stack.
// Building OpenSSL or BoringSSL into the APK would add ~4 MB and a second
// certificate store that ignores the user's proxy/VPN settings. The socket
// layer therefore lives in Kotlin, while every decision above it — request
// shape, Range chunking, resume, validation, JSON — stays in C++.
//
// Contract with Kotlin:
//   EsmHttp.perform(method, url, headersJson, body) -> envelope
//   envelope = {"status":200,"headers":{...},"body":"<base64>"}
#include <jni.h>

#include <mutex>

#include "esm/common.h"
#include "esm/http.h"
#include "jni_common.h"
#include "json.hpp"

namespace esm {
namespace {

using nlohmann::json;

struct HttpBridge {
  jclass cls = nullptr;
  jmethodID perform = nullptr;
};

HttpBridge g_http;
std::mutex g_http_mu;

bool ensure_bridge(JNIEnv* env) {
  std::lock_guard<std::mutex> lock(g_http_mu);
  if (g_http.cls != nullptr) return true;

  jclass local = env->FindClass("dev/esmeringhoy/mobile/EsmHttp");
  if (local == nullptr) {
    env->ExceptionClear();
    return false;
  }
  g_http.cls = static_cast<jclass>(env->NewGlobalRef(local));
  env->DeleteLocalRef(local);
  if (g_http.cls == nullptr) return false;

  g_http.perform = env->GetStaticMethodID(
      g_http.cls, "perform",
      "(Ljava/lang/String;Ljava/lang/String;Ljava/lang/String;Ljava/lang/String;)Ljava/lang/String;");
  if (g_http.perform == nullptr) {
    env->ExceptionClear();
    return false;
  }
  return true;
}

class JniHttpTransport : public IHttpTransport {
 public:
  Result<HttpResponse> perform(const HttpRequest& req, CancelToken* cancel,
                               const ChunkSink& on_chunk) override {
    if (cancel != nullptr && cancel->cancelled()) return error("download cancelled");

    jni::ScopedEnv scoped;
    if (!scoped.ok()) return error("no JNI environment");
    JNIEnv* env = scoped.env();
    if (!ensure_bridge(env)) return error("HTTP bridge unavailable");

    json header_obj = json::object();
    for (const auto& h : req.headers) header_obj[header_key(h.first)] = h.second;

    jstring jmethod = env->NewStringUTF(req.method.c_str());
    jstring jurl = env->NewStringUTF(req.url.c_str());
    jstring jheaders = env->NewStringUTF(header_obj.dump().c_str());
    jstring jbody = env->NewStringUTF(req.has_body ? req.body.c_str() : "");
    if (jmethod == nullptr || jurl == nullptr || jheaders == nullptr || jbody == nullptr) {
      if (jmethod) env->DeleteLocalRef(jmethod);
      if (jurl) env->DeleteLocalRef(jurl);
      if (jheaders) env->DeleteLocalRef(jheaders);
      if (jbody) env->DeleteLocalRef(jbody);
      return error("out of memory building request");
    }

    auto result = static_cast<jstring>(
        env->CallStaticObjectMethod(g_http.cls, g_http.perform, jmethod, jurl, jheaders, jbody));
    env->DeleteLocalRef(jmethod);
    env->DeleteLocalRef(jurl);
    env->DeleteLocalRef(jheaders);
    env->DeleteLocalRef(jbody);

    if (env->ExceptionCheck()) {
      env->ExceptionClear();
      return error("HTTP call threw");
    }
    if (result == nullptr) return error("HTTP call returned null");

    const char* chars = env->GetStringUTFChars(result, nullptr);
    std::string envelope = chars != nullptr ? std::string(chars) : std::string{};
    if (chars != nullptr) env->ReleaseStringUTFChars(result, chars);
    env->DeleteLocalRef(result);

    json doc = json::parse(envelope, nullptr, /*allow_exceptions=*/false);
    if (doc.is_discarded() || !doc.is_object()) return error("malformed HTTP envelope");

    HttpResponse res;
    res.status = doc.value("status", 0);
    if (doc.contains("headers") && doc["headers"].is_object()) {
      for (auto it = doc["headers"].begin(); it != doc["headers"].end(); ++it) {
        if (it.value().is_string()) res.headers[header_key(it.key())] = it.value().get<std::string>();
      }
    }
    res.body = doc.contains("body") && doc["body"].is_string()
                   ? base64_decode(doc["body"].get<std::string>())
                   : std::string{};

    // Granularity note: the body arrives whole, so a progress callback fires
    // once per Range request rather than per network block. download_ranged
    // already requests 1 MiB chunks, so the status line still moves.
    if (on_chunk && !res.body.empty()) {
      if (!on_chunk(res.body.data(), res.body.size())) return error("download cancelled");
    }
    return res;
  }
};

}  // namespace

std::shared_ptr<IHttpTransport> make_jni_http_transport() {
  return std::make_shared<JniHttpTransport>();
}

}  // namespace esm
