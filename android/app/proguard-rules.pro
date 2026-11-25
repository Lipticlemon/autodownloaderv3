# Hardened & runtime-safe R8 rules for Clip Downloader Android

# Strip verbose/debug logging in release builds (keep e/w for diagnostics)
-assumenosideeffects class android.util.Log {
    public static int v(...);
    public static int d(...);
    public static int i(...);
}

# Preserve generic signatures, annotations, inner classes, and exceptions
# Required by kotlinx.serialization, OkHttp, Media3, Jackson, and Commons Compress
-keepattributes *Annotation*, Signature, InnerClasses, EnclosingMethod, Exceptions

# Keep kotlinx.serialization generated serializers and models
-dontnote kotlinx.serialization.AnnotationsKt
-keepclassmembers class kotlinx.serialization.json.** {
    *** Companion;
}
-keepclasseswithmembers class kotlinx.serialization.json.** {
    kotlinx.serialization.KSerializer serializer(...);
}
-keep,includedescriptorclasses class com.lipticlemon.clipdownloader.model.**$$serializer { *; }
-keepclassmembers class com.lipticlemon.clipdownloader.model.** {
    *** Companion;
}
-keepclasseswithmembers class com.lipticlemon.clipdownloader.model.** {
    kotlinx.serialization.KSerializer serializer(...);
}
-keep,includedescriptorclasses class com.lipticlemon.clipdownloader.security.**$$serializer { *; }
-keepclassmembers class com.lipticlemon.clipdownloader.security.** {
    *** Companion;
}
-keepclasseswithmembers class com.lipticlemon.clipdownloader.security.** {
    kotlinx.serialization.KSerializer serializer(...);
}

# Keep embedded Media Core runtime, FFmpeg bridge, and Apache Commons Compress archive extractor
# (Commons Compress uses reflection for ZIP extra fields during Python/runtime unpacking!)
-keep class com.yausername.** { *; }
-dontwarn com.yausername.**
-keep class io.github.junkfood02.** { *; }
-dontwarn io.github.junkfood02.**
-keep class org.apache.commons.compress.** { *; }
-dontwarn org.apache.commons.compress.**
-keep class org.apache.commons.io.** { *; }
-dontwarn org.apache.commons.io.**
-keep class com.fasterxml.jackson.** { *; }
-dontwarn com.fasterxml.jackson.**

# Keep Ed25519 / BouncyCastle crypto & AndroidX Security (Tink EncryptedSharedPreferences)
-keep class org.bouncycastle.crypto.** { *; }
-dontwarn org.bouncycastle.**
-keep class com.google.crypto.tink.** { *; }
-dontwarn com.google.crypto.tink.**

# Keep Media3 ExoPlayer & Transformer reflection hooks
-keep class androidx.media3.** { *; }
-dontwarn androidx.media3.**

# OkHttp / Okio
-dontwarn okhttp3.**
-dontwarn okio.**
-dontwarn javax.annotation.**
-dontwarn org.codehaus.mojo.animal_sniffer.**
