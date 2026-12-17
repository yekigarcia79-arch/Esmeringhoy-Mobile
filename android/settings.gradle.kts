import com.facebook.react.ReactSettingsExtension

pluginManagement {
    includeBuild("../node_modules/@react-native/gradle-plugin")
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}

plugins {
    id("com.facebook.react.settings")
}

// Generates android/build/generated/autolinking/autolinking.json, which the
// app module's codegen and new-architecture tasks read.
extensions.configure<ReactSettingsExtension> {
    autolinkLibrariesFromCommand()
}

dependencyResolutionManagement {
    repositories {
        google()
        mavenCentral()
    }
}

rootProject.name = "Esmeringhoy"
include(":app")
