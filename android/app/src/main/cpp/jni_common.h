// Shared JNI plumbing for the Android bridge.
#pragma once

#include <jni.h>

#include <memory>
#include <string>

namespace esm {

class IHttpTransport;

// Defined in http_jni.cpp: Kotlin/OkHttp-backed transport.
std::shared_ptr<IHttpTransport> make_jni_http_transport();

namespace jni {

// Cached JavaVM. Set in JNI_OnLoad; every worker thread must attach itself
// before touching Java objects.
void set_java_vm(JavaVM* vm);
JavaVM* java_vm();

// Attaches the current thread when needed and detaches again on scope exit
// only if this scope performed the attach.
class ScopedEnv {
 public:
  ScopedEnv();
  ~ScopedEnv();

  JNIEnv* env() const { return env_; }
  bool ok() const { return env_ != nullptr; }

 private:
  JNIEnv* env_ = nullptr;
  bool attached_ = false;
};

// Forwards an engine event to Kotlin (dev.esmeringhoy.mobile.EngineEvents.emit).
// Safe to call from any thread; failures are swallowed so a dead bridge can
// never take the audio engine down.
void emit_event(const std::string& name, const std::string& payload_json);

// Registers the Kotlin classes used for callbacks. Returns false when the
// lookup fails, which is fatal for the bridge but not for playback.
bool register_bridge_classes(JNIEnv* env);

}  // namespace jni
}  // namespace esm
