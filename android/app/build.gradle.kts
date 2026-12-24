plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("com.facebook.react")
}

// Adds every autolinked module (react-native-webview) to the compile classpath
// and generates the PackageList that MainApplication consumes.
react {
    autolinkLibrariesWithApp()
}

android {
    namespace = "dev.esmeringhoy.mobile"
    compileSdk = 35
    ndkVersion = "27.2.12479018"

    defaultConfig {
        applicationId = "dev.esmeringhoy.mobile"
        // Android 8.0 (API 26). Nothing here needs 15: Media3 asks for 21,
        // React Native for 24, and every 35-only API is behind a runtime check.
        minSdk = 26
        targetSdk = 35         // raised to 36 once AGP/RN are bumped (see shared/BUILD.md)
        // The installed version is what the updater compares against the latest
        // GitHub release tag (v1.0.2 -> 1.0.2). Bump both for every release.
        versionCode = 5
        versionName = "1.0.4"

        ndk {
            // Every phone from Android 8 up, 64-bit or not: cheap handsets are
            // still shipped 32-bit, and an APK without their ABI is refused
            // with "package appears to be invalid". x86_64 is for emulators.
            abiFilters += listOf("arm64-v8a", "armeabi-v7a", "x86_64")
        }

        externalNativeBuild {
            cmake {
                arguments += listOf("-DANDROID_STL=c++_shared")
                cppFlags += listOf("-std=c++17")
            }
        }
    }

    externalNativeBuild {
        cmake {
            path = file("src/main/cpp/CMakeLists.txt")
            version = "3.22.1"
        }
    }

    buildTypes {
        debug {
            isJniDebuggable = true
        }
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
            // Signing material is never committed: see shared/BUILD.md.
            // Parsed by hand so the script needs no java.util import, which
            // the Kotlin DSL would resolve to the `java` extension instead.
            val keystoreProps = rootProject.file("keystore.properties")
            if (keystoreProps.exists()) {
                val pairs = keystoreProps.readLines()
                    .map { it.trim() }
                    .filter { it.isNotEmpty() && !it.startsWith("#") && it.contains("=") }
                    .associate {
                        it.substringBefore("=").trim() to it.substringAfter("=").trim()
                    }
                signingConfig = signingConfigs.create("release") {
                    storeFile = pairs["storeFile"]?.let { file(it) }
                    storePassword = pairs["storePassword"]
                    keyAlias = pairs["keyAlias"]
                    keyPassword = pairs["keyPassword"]
                }
            }
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    packaging {
        jniLibs {
            useLegacyPackaging = false
        }
    }
}

dependencies {
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.media:media:1.7.0")
    implementation("androidx.security:security-crypto:1.1.0-alpha06")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    // Playback. Replaces the C++ download/sniff/MediaCodec path, which never
    // produced audio on device.
    implementation("androidx.media3:media3-exoplayer:1.4.1")
    implementation("androidx.media3:media3-datasource-okhttp:1.4.1")
    // StandaloneDatabaseProvider, used by SimpleCache's index.
    implementation("androidx.media3:media3-database:1.4.1")

    // React Native host. `npm install` in mobile/ must run before the Gradle
    // build so these resolve.
    implementation("com.facebook.react:react-android")
    implementation("com.facebook.react:hermes-android")
}
