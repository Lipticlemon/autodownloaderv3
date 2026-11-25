# Hardened R8 rules for Clip Downloader Android
-repackageclasses 'c'
-allowaccessmodification
-optimizationpasses 5

# Strip debug logging in release builds
-assumenosideeffects class android.util.Log {
    public static int v(...);
    public static int d(...);
    public static int i(...);
}

# Keep kotlinx.serialization generated serializers and models
-keepattributes *Annotation*, InnerClasses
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

# Keep OkHttp / BouncyCastle / MediaCore JNI bridges
-dontwarn okhttp3.**
-dontwarn okio.**
-dontwarn org.bouncycastle.**
-keep class com.yausername.** { *; }
-dontwarn com.yausername.**
-keep class com.fasterxml.jackson.** { *; }
-dontwarn com.fasterxml.jackson.**
