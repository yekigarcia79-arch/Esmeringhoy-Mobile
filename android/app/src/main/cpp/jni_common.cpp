// JNI plumbing: VM handle, thread attach, event forwarding.
#include "jni_common.h"

#include <mutex>

namespace esm {
namespace jni {
namespace {

JavaVM* g_vm = nullptr;
jclass g_events_class = nullptr;
jmethodID g_events_emit = nullptr;
std::mutex g_bridge_mu;

}  // namespace

void set_java_vm(JavaVM* vm) { g_vm = vm; }
JavaVM* java_vm() { return g_vm; }

ScopedEnv::ScopedEnv() {
  if (g_vm == nullptr) return;
  void* env = nullptr;
  const jint status = g_vm->GetEnv(&env, JNI_VERSION_1_6);
  if (status == JNI_OK) {
    env_ = static_cast<JNIEnv*>(env);
    return;
  }
  if (status == JNI_EDETACHED) {
    JNIEnv* attached_env = nullptr;
    if (g_vm->AttachCurrentThread(&attached_env, nullptr) == JNI_OK) {
      env_ = attached_env;
      attached_ = true;
    }
  }
}

ScopedEnv::~ScopedEnv() {
  if (attached_ && g_vm != nullptr) g_vm->DetachCurrentThread();
}

bool register_bridge_classes(JNIEnv* env) {
  if (env == nullptr) return false;
  std::lock_guard<std::mutex> lock(g_bridge_mu);
  if (g_events_class != nullptr) return true;

  jclass local = env->FindClass("dev/esmeringhoy/mobile/EngineEvents");
  if (local == nullptr) {
    env->ExceptionClear();
    return false;
  }
  g_events_class = static_cast<jclass>(env->NewGlobalRef(local));
  env->DeleteLocalRef(local);
  if (g_events_class == nullptr) return false;

  g_events_emit = env->GetStaticMethodID(g_events_class, "emit",
                                         "(Ljava/lang/String;Ljava/lang/String;)V");
  if (g_events_emit == nullptr) {
    env->ExceptionClear();
    return false;
  }
  return true;
}

void emit_event(const std::string& name, const std::string& payload_json) {
  if (g_events_class == nullptr || g_events_emit == nullptr) return;
  ScopedEnv scoped;
  if (!scoped.ok()) return;
  JNIEnv* env = scoped.env();

  jstring jname = env->NewStringUTF(name.c_str());
  jstring jpayload = env->NewStringUTF(payload_json.c_str());
  if (jname == nullptr || jpayload == nullptr) {
    if (jname != nullptr) env->DeleteLocalRef(jname);
    if (jpayload != nullptr) env->DeleteLocalRef(jpayload);
    return;
  }
  env->CallStaticVoidMethod(g_events_class, g_events_emit, jname, jpayload);
  if (env->ExceptionCheck()) env->ExceptionClear();
  env->DeleteLocalRef(jname);
  env->DeleteLocalRef(jpayload);
}

}  // namespace jni
}  // namespace esm
