plugins {
    id("com.android.application") version "8.7.3" apply false
    id("org.jetbrains.kotlin.android") version "2.0.21" apply false
    id("com.facebook.react.rootproject")
}

// react-native-svg's build script reads these through `rootProject.ext` (it has
// no Kotlin DSL variant). Without them it silently falls back to compileSdk 28,
// which pulls an SDK platform this toolchain does not need and stalls the
// build on a download.
extra["compileSdkVersion"] = 35
extra["targetSdkVersion"] = 35
extra["buildToolsVersion"] = "35.0.0"
extra["minSdkVersion"] = 26
