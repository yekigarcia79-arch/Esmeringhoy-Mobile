# React Native keeps its own reflection; the JNI bridge is reached by name
# from C++, so the module class must survive shrinking.
-keep class dev.esmeringhoy.mobile.EsmEngine { *; }
-keep class dev.esmeringhoy.mobile.EsmEngineModule { *; }
-keep class dev.esmeringhoy.mobile.EngineEvents { *; }
-keep class dev.esmeringhoy.mobile.EsmHttp { *; }

-keepclasseswithmembernames class * {
    native <methods>;
}

# Tink (via androidx.security-crypto) references Error Prone annotations that
# are compile-time only and absent from the runtime classpath.
-dontwarn com.google.errorprone.annotations.**

# react-native-webview is reached by name from the PackageList.
-keep class com.reactnativecommunity.webview.** { *; }
