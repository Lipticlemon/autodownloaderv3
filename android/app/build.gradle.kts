import org.gradle.api.GradleException
import java.io.File

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
    id("org.jetbrains.kotlin.plugin.serialization")
}

val pinnedPubkeyFile = File(rootProject.projectDir.parentFile, "v2/src-tauri/license-pubkey.txt")
val pinnedPubkeyB64: String = if (pinnedPubkeyFile.exists()) {
    pinnedPubkeyFile.readLines()
        .map { it.trim() }
        .firstOrNull { it.isNotEmpty() && !it.startsWith("#") }
        ?: "3U2oW2kFRRNRiJ8CstxCAW03Jxrg+rk55FIGXpN+wHE="
} else {
    "3U2oW2kFRRNRiJ8CstxCAW03Jxrg+rk55FIGXpN+wHE="
}

android {
    namespace = "com.lipticlemon.clipdownloader"
    compileSdk = 35

    val appVersionName = "2.2.2"
    val semverParts = appVersionName.split(".").map { it.toIntOrNull() ?: 0 }
    val ciRunNumber = (System.getenv("GITHUB_RUN_NUMBER")?.toIntOrNull() ?: 0).coerceIn(0, 9999)
    val computedVersionCode =
        semverParts.getOrElse(0) { 2 } * 100_000_000 +
            semverParts.getOrElse(1) { 0 } * 1_000_000 +
            semverParts.getOrElse(2) { 0 } * 10_000 +
            ciRunNumber

    defaultConfig {
        applicationId = "com.lipticlemon.clipdownloader"
        minSdk = 26
        targetSdk = 35
        versionCode = computedVersionCode
        versionName = appVersionName

        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"

        buildConfigField("String", "APP_VERSION_NAME", "\"$appVersionName\"")
        buildConfigField("String", "PINNED_PUBKEY_B64", "\"$pinnedPubkeyB64\"")
        buildConfigField(
            "String",
            "LICENSE_BASE_URL",
            "\"https://autodownloader-license.digital-world-9896a4.workers.dev\""
        )
        buildConfigField(
            "String",
            "UPDATES_BASE_URL",
            "\"https://autodownloader-r2.digital-world-9896a4.workers.dev\""
        )

        ndk {
            abiFilters += listOf("arm64-v8a", "armeabi-v7a", "x86_64")
        }
    }

    signingConfigs {
        create("release") {
            val keystorePath = System.getenv("ANDROID_KEYSTORE_PATH")
            val storePasswordEnv = System.getenv("ANDROID_KEYSTORE_PASSWORD")
            val keyAliasEnv = System.getenv("ANDROID_KEY_ALIAS")
            val keyPasswordEnv = System.getenv("ANDROID_KEY_PASSWORD")
            if (!keystorePath.isNullOrBlank() && File(keystorePath).exists()) {
                storeFile = File(keystorePath)
                storePassword = storePasswordEnv ?: ""
                keyAlias = keyAliasEnv ?: ""
                keyPassword = keyPasswordEnv ?: storePasswordEnv ?: ""
                enableV1Signing = true
                enableV2Signing = true
                enableV3Signing = true
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = false
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
            val releaseConfig = signingConfigs.findByName("release")
            val requireReleaseSigning = System.getenv("REQUIRE_RELEASE_SIGNING")
                .equals("true", ignoreCase = true)
            if (releaseConfig?.storeFile != null) {
                signingConfig = releaseConfig
            } else if (requireReleaseSigning) {
                throw GradleException(
                    "Refusing to build an unsigned/debug-signed release APK when REQUIRE_RELEASE_SIGNING=true. " +
                        "Ensure ANDROID_KEYSTORE_PATH is resolved from the persistent keystore vault."
                )
            } else {
                signingConfig = signingConfigs.getByName("debug")
            }
        }
        debug {
            isMinifyEnabled = false
            applicationIdSuffix = ".debug"
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    packaging {
        jniLibs {
            useLegacyPackaging = true
        }
        resources {
            excludes += setOf(
                "/META-INF/{AL2.0,LGPL2.1}",
                "META-INF/versions/9/OSGI-INF/MANIFEST.MF",
                "META-INF/DEPENDENCIES"
            )
        }
    }

    testOptions {
        unitTests.isReturnDefaultValues = true
    }
}

dependencies {
    val composeBom = platform("androidx.compose:compose-bom:2024.12.01")
    implementation(composeBom)
    androidTestImplementation(composeBom)

    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.8.7")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.8.7")
    implementation("androidx.lifecycle:lifecycle-viewmodel-compose:2.8.7")
    implementation("androidx.activity:activity-compose:1.9.3")
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.ui:ui-graphics")
    implementation("androidx.compose.ui:ui-tooling-preview")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.material:material-icons-extended")

    // Media3 ExoPlayer + Hardware-Accelerated Video Trimmer (Transformer)
    val media3Version = "1.5.1"
    implementation("androidx.media3:media3-exoplayer:$media3Version")
    implementation("androidx.media3:media3-ui:$media3Version")
    implementation("androidx.media3:media3-transformer:$media3Version")
    implementation("androidx.media3:media3-effect:$media3Version")
    implementation("androidx.media3:media3-common:$media3Version")

    // Hardened HTTPS networking, JSON serialization, Ed25519 crypto, Android Keystore vault
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    implementation("org.jetbrains.kotlinx:kotlinx-serialization-json:1.7.3")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")
    implementation("org.bouncycastle:bcprov-jdk18on:1.79")
    implementation("androidx.security:security-crypto:1.1.0-alpha06")

    // Embedded native media core & muxer
    val mediaCoreVersion = "0.18.1"
    implementation("io.github.junkfood02.youtubedl-android:library:$mediaCoreVersion")
    implementation("io.github.junkfood02.youtubedl-android:ffmpeg:$mediaCoreVersion")

    // Unit Testing
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.jetbrains.kotlinx:kotlinx-coroutines-test:1.9.0")

    debugImplementation("androidx.compose.ui:ui-tooling")
}
