// JNI surface for the React Native module.
//
// Every call is made from Kotlin on a background thread except the cheap
// state reads. The C++ engine stays the single source of playback truth: RN
// never keeps its own position, queue or playing flag, it mirrors events.
//
// Package: dev.esmeringhoy.mobile
// Class:   EsmEngine (external fun declarations)
#include <jni.h>

#include <android/log.h>

#include <exception>
#include <memory>
#include <mutex>
#include <string>
#include <vector>

#include "esm/api.h"
#include "esm/cache.h"
#include "esm/common.h"
#include "esm/engine.h"
#include "esm/lyrics.h"
#include "esm/model.h"
#include "esm/prefs.h"
#include "esm/preloader.h"
#include "esm/queue.h"
#include "esm/spotify.h"
#include "jni_common.h"
#include "json.hpp"

#define ESM_LOG_TAG "EsmEngineNative"
#define ESM_LOGE(...) __android_log_print(ANDROID_LOG_ERROR, ESM_LOG_TAG, __VA_ARGS__)

namespace {

using nlohmann::json;

struct Session {
  std::string data_dir;
  std::unique_ptr<esm::PrefsStore> prefs_store;
  esm::Prefs prefs;
  std::unique_ptr<esm::ApiClient> api;
  std::unique_ptr<esm::TrackCache> cache;
  std::unique_ptr<esm::QueueClient> queue;
  std::unique_ptr<esm::Engine> engine;
  std::unique_ptr<esm::Preloader> preloader;
};

std::string jstring_to_std(JNIEnv* env, jstring value) {
  if (value == nullptr) return {};
  const char* chars = env->GetStringUTFChars(value, nullptr);
  std::string out = chars != nullptr ? std::string(chars) : std::string{};
  if (chars != nullptr) env->ReleaseStringUTFChars(value, chars);
  return out;
}

jstring std_to_jstring(JNIEnv* env, const std::string& value) {
  return env->NewStringUTF(value.c_str());
}

Session* session_from(jlong handle) { return reinterpret_cast<Session*>(handle); }

json cache_stats_json(const esm::TrackCache& cache) {
  const esm::CacheStats stats = cache.stats();
  return json{{"bytes", stats.bytes}, {"entries", stats.entries}, {"cap", cache.cap()}};
}

}  // namespace

extern "C" {

JNIEXPORT jint JNICALL JNI_OnLoad(JavaVM* vm, void* /*reserved*/) {
  esm::jni::set_java_vm(vm);
  JNIEnv* env = nullptr;
  if (vm->GetEnv(reinterpret_cast<void**>(&env), JNI_VERSION_1_6) == JNI_OK) {
    esm::jni::register_bridge_classes(env);
  }
  return JNI_VERSION_1_6;
}

JNIEXPORT jlong JNICALL
Java_dev_esmeringhoy_mobile_EsmEngine_nativeCreate(JNIEnv* env, jobject /*thiz*/,
                                                   jstring data_dir, jstring base_url,
                                                   jstring user_agent) {
  // A C++ exception must never cross the JNI boundary: it aborts the process
  // and the user sees "the app force closed" with no stack trace.
  try {
    auto session = std::make_unique<Session>();
    session->data_dir = jstring_to_std(env, data_dir);
    const std::string base = jstring_to_std(env, base_url);
    const std::string agent = jstring_to_std(env, user_agent);

    session->prefs_store = std::make_unique<esm::PrefsStore>(session->data_dir + "/settings.json");
    session->prefs = session->prefs_store->load();

    session->api = std::make_unique<esm::ApiClient>(
        esm::make_jni_http_transport(), base.empty() ? esm::ApiClient::kDefaultBaseUrl : base,
        agent);
    session->cache = std::make_unique<esm::TrackCache>(
        session->data_dir + "/cache", esm::cache_cap_bytes(session->prefs.cache_limit_gb));
    session->queue = std::make_unique<esm::QueueClient>(session->api.get());

    auto emit = [](const std::string& name, const json& payload) {
      esm::jni::emit_event(name, payload.dump());
    };
    session->engine = std::make_unique<esm::Engine>(session->api.get(), session->cache.get(),
                                                    session->queue.get(), esm::create_audio_output(),
                                                    emit);
    session->engine->set_volume(session->prefs.volume);

    session->preloader = std::make_unique<esm::Preloader>(
        session->api.get(), session->cache.get(), [](const esm::PreloadEntry& entry) {
          json payload{{"videoId", entry.video_id},
                       {"status", esm::preload_status_name(entry.status)}};
          esm::jni::emit_event("preload:status", payload.dump());
        });

    return reinterpret_cast<jlong>(session.release());
  } catch (const std::exception& error) {
    ESM_LOGE("nativeCreate failed: %s", error.what());
    return 0;
  } catch (...) {
    ESM_LOGE("nativeCreate failed: unknown exception");
    return 0;
  }
}

JNIEXPORT void JNICALL Java_dev_esmeringhoy_mobile_EsmEngine_nativeDestroy(JNIEnv* /*env*/,
                                                                          jobject /*thiz*/,
                                                                          jlong handle) {
  delete session_from(handle);
}

JNIEXPORT void JNICALL Java_dev_esmeringhoy_mobile_EsmEngine_nativeSetToken(JNIEnv* env,
                                                                           jobject /*thiz*/,
                                                                           jlong handle,
                                                                           jstring token) {
  auto* s = session_from(handle);
  if (s == nullptr) return;
  if (token == nullptr) {
    s->api->set_token(std::nullopt);
  } else {
    s->api->set_token(jstring_to_std(env, token));
  }
}

JNIEXPORT void JNICALL Java_dev_esmeringhoy_mobile_EsmEngine_nativeSetVolume(JNIEnv* /*env*/,
                                                                            jobject /*thiz*/,
                                                                            jlong handle,
                                                                            jfloat volume) {
  auto* s = session_from(handle);
  if (s == nullptr) return;
  s->engine->set_volume(volume);
  s->prefs.volume = s->engine->volume();
  s->prefs_store->save(s->prefs);
}

JNIEXPORT jboolean JNICALL Java_dev_esmeringhoy_mobile_EsmEngine_nativeLoadAndPlay(
    JNIEnv* env, jobject /*thiz*/, jlong handle, jstring track_json) {
  auto* s = session_from(handle);
  if (s == nullptr) return JNI_FALSE;
  try {
    json doc = json::parse(jstring_to_std(env, track_json), nullptr, false);
    auto track = esm::track_from_snapshot(doc);
    if (!track.has_value()) return JNI_FALSE;
    return s->engine->load_and_play(*track).ok() ? JNI_TRUE : JNI_FALSE;
  } catch (const std::exception& error) {
    ESM_LOGE("loadAndPlay failed: %s", error.what());
    return JNI_FALSE;
  } catch (...) {
    return JNI_FALSE;
  }
}

JNIEXPORT jboolean JNICALL Java_dev_esmeringhoy_mobile_EsmEngine_nativePlayNext(JNIEnv* /*env*/,
                                                                               jobject /*thiz*/,
                                                                               jlong handle) {
  auto* s = session_from(handle);
  if (s == nullptr) return JNI_FALSE;
  return s->engine->play_next().ok() ? JNI_TRUE : JNI_FALSE;
}

JNIEXPORT jboolean JNICALL Java_dev_esmeringhoy_mobile_EsmEngine_nativePlayPrevious(
    JNIEnv* /*env*/, jobject /*thiz*/, jlong handle) {
  auto* s = session_from(handle);
  if (s == nullptr) return JNI_FALSE;
  return s->engine->play_previous().ok() ? JNI_TRUE : JNI_FALSE;
}

JNIEXPORT jboolean JNICALL Java_dev_esmeringhoy_mobile_EsmEngine_nativeTogglePause(
    JNIEnv* /*env*/, jobject /*thiz*/, jlong handle) {
  auto* s = session_from(handle);
  if (s == nullptr) return JNI_FALSE;
  return s->engine->toggle_pause() ? JNI_TRUE : JNI_FALSE;
}

JNIEXPORT jboolean JNICALL Java_dev_esmeringhoy_mobile_EsmEngine_nativeSeek(JNIEnv* /*env*/,
                                                                            jobject /*thiz*/,
                                                                            jlong handle,
                                                                            jdouble secs) {
  auto* s = session_from(handle);
  if (s == nullptr) return JNI_FALSE;
  return s->engine->seek(secs).ok() ? JNI_TRUE : JNI_FALSE;
}

JNIEXPORT void JNICALL Java_dev_esmeringhoy_mobile_EsmEngine_nativeStop(JNIEnv* /*env*/,
                                                                       jobject /*thiz*/,
                                                                       jlong handle) {
  auto* s = session_from(handle);
  if (s == nullptr) return;
  s->engine->stop();
}

JNIEXPORT jstring JNICALL Java_dev_esmeringhoy_mobile_EsmEngine_nativeState(JNIEnv* env,
                                                                            jobject /*thiz*/,
                                                                            jlong handle) {
  auto* s = session_from(handle);
  if (s == nullptr) return std_to_jstring(env, "{}");
  try {
    const auto view = s->engine->state();
    json doc{{"state", view.state},
             {"pos", view.pos},
             {"duration", view.duration},
             {"volume", view.volume},
             {"track", view.track.has_value() ? esm::track_to_json(*view.track) : json(nullptr)},
             {"cache", cache_stats_json(*s->cache)}};
    return std_to_jstring(env, doc.dump());
  } catch (const std::exception& error) {
    ESM_LOGE("state failed: %s", error.what());
    return std_to_jstring(env, "{\"state\":\"idle\",\"pos\":0,\"duration\":0,\"volume\":0.7,"
                               "\"track\":null,\"cache\":{\"bytes\":0,\"entries\":0,\"cap\":0}}");
  } catch (...) {
    return std_to_jstring(env, "{}");
  }
}

JNIEXPORT jstring JNICALL Java_dev_esmeringhoy_mobile_EsmEngine_nativeCacheStats(JNIEnv* env,
                                                                                 jobject /*thiz*/,
                                                                                 jlong handle) {
  auto* s = session_from(handle);
  if (s == nullptr) return std_to_jstring(env, "{}");
  return std_to_jstring(env, cache_stats_json(*s->cache).dump());
}

JNIEXPORT jboolean JNICALL Java_dev_esmeringhoy_mobile_EsmEngine_nativeSetCacheLimit(
    JNIEnv* /*env*/, jobject /*thiz*/, jlong handle, jlong gb) {
  auto* s = session_from(handle);
  if (s == nullptr) return JNI_FALSE;
  const auto chosen = static_cast<std::uint64_t>(gb);
  if (!esm::valid_cache_choice(chosen)) return JNI_FALSE;
  s->cache->set_cap(esm::cache_cap_bytes(chosen));
  s->prefs.cache_limit_gb = chosen;
  s->prefs_store->save(s->prefs);
  return JNI_TRUE;
}

JNIEXPORT jlong JNICALL Java_dev_esmeringhoy_mobile_EsmEngine_nativeClearCache(JNIEnv* /*env*/,
                                                                               jobject /*thiz*/,
                                                                               jlong handle) {
  auto* s = session_from(handle);
  if (s == nullptr) return 0;
  return static_cast<jlong>(s->cache->clear_all());
}

JNIEXPORT void JNICALL Java_dev_esmeringhoy_mobile_EsmEngine_nativePreloadTargets(
    JNIEnv* env, jobject /*thiz*/, jlong handle, jstring tracks_json) {
  auto* s = session_from(handle);
  if (s == nullptr) return;
  json doc = json::parse(jstring_to_std(env, tracks_json), nullptr, false);
  std::vector<esm::Track> tracks;
  if (doc.is_array()) {
    for (const auto& item : doc) {
      auto track = esm::track_from_snapshot(item);
      if (track.has_value()) tracks.push_back(*track);
    }
  }
  s->preloader->set_targets(tracks);
}

JNIEXPORT jstring JNICALL Java_dev_esmeringhoy_mobile_EsmEngine_nativePreloadStatus(
    JNIEnv* env, jobject /*thiz*/, jlong handle) {
  auto* s = session_from(handle);
  if (s == nullptr) return std_to_jstring(env, "[]");
  json out = json::array();
  for (const auto& entry : s->preloader->status_snapshot()) {
    out.push_back({{"videoId", entry.video_id},
                   {"status", esm::preload_status_name(entry.status)}});
  }
  return std_to_jstring(env, out.dump());
}

JNIEXPORT jstring JNICALL Java_dev_esmeringhoy_mobile_EsmEngine_nativeImportPlaylist(
    JNIEnv* env, jobject /*thiz*/, jlong /*handle*/, jstring text, jint limit) {
  const auto imported = esm::parse_playlist_export(
      jstring_to_std(env, text), limit > 0 ? static_cast<std::size_t>(limit) : 500);
  json rows = json::array();
  for (const auto& row : imported.rows) {
    rows.push_back({{"title", row.title},
                    {"artist", row.artist},
                    {"album", row.album},
                    {"dur", row.dur_secs}});
  }
  return std_to_jstring(env, json{{"rows", rows}, {"skipped", imported.skipped}}.dump());
}

JNIEXPORT jstring JNICALL Java_dev_esmeringhoy_mobile_EsmEngine_nativeParseLyrics(
    JNIEnv* env, jobject /*thiz*/, jlong /*handle*/, jstring lrc) {
  const auto lyrics = esm::Lyrics::parse(jstring_to_std(env, lrc));
  json lines = json::array();
  for (const auto& line : lyrics.lines()) {
    lines.push_back({{"time", line.time}, {"text", line.text}});
  }
  return std_to_jstring(env, json{{"synced", lyrics.synced()}, {"lines", lines}}.dump());
}

}  // extern "C"
