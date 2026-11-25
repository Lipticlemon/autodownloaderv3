package com.lipticlemon.clipdownloader.updater

import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.content.FileProvider
import com.lipticlemon.clipdownloader.BuildConfig
import com.lipticlemon.clipdownloader.model.MandatoryUpdateInfo
import com.lipticlemon.clipdownloader.network.LicensingApiClient
import com.lipticlemon.clipdownloader.security.SecurityGuard
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.Request
import java.io.File
import java.io.FileOutputStream

object SemverUtil {
    fun parseSemver(raw: String): Triple<Long, Long, Long>? {
        val cleaned = raw.trim()
            .removePrefix("v")
            .removePrefix("V")
            .substringBefore('-')
            .substringBefore('+')
        val parts = cleaned.split('.')
        if (parts.size !in 2..3) return null
        val major = parts[0].toLongOrNull() ?: return null
        val minor = parts[1].toLongOrNull() ?: return null
        val patch = if (parts.size == 3) parts[2].toLongOrNull() ?: return null else 0L
        return Triple(major, minor, patch)
    }

    fun compareSemver(a: String, b: String): Int? {
        val pa = parseSemver(a) ?: return null
        val pb = parseSemver(b) ?: return null
        if (pa.first != pb.first) return pa.first.compareTo(pb.first)
        if (pa.second != pb.second) return pa.second.compareTo(pb.second)
        return pa.third.compareTo(pb.third)
    }

    fun evaluateManifestVersion(
        currentVersion: String,
        latestVersion: String,
        releaseNotes: String,
        downloadUrl: String?,
        apkSha256: String?,
    ): MandatoryUpdateInfo {
        val cmp = compareSemver(currentVersion, latestVersion)
        val outdated = cmp != null && cmp < 0
        val safeUrl = downloadUrl?.takeIf { it.startsWith("https://") }
        return MandatoryUpdateInfo(
            updateRequired = outdated,
            currentVersion = currentVersion,
            latestVersion = latestVersion,
            releaseNotes = releaseNotes,
            downloadUrl = safeUrl,
            apkSha256 = apkSha256?.trim()?.lowercase()?.takeIf { it.length == 64 },
            reason = if (outdated) {
                "Version $currentVersion is outdated and disabled for security. Update to v$latestVersion to continue."
            } else {
                "You are running the latest version."
            },
        )
    }
}

class AndroidUpdater(
    context: Context,
    private val api: LicensingApiClient,
) {
    private val appContext = context.applicationContext

    suspend fun checkForUpdates(): Result<MandatoryUpdateInfo> {
        val manifest = api.fetchAndroidUpdateManifest().getOrElse {
            return Result.failure(it)
        }
        if (manifest.url.isNotBlank()) {
            SecurityGuard.assertAllowedSecurityUrl(manifest.url).getOrElse {
                return Result.failure(it)
            }
        }
        val sig = manifest.manifestSignature?.trim()?.takeIf { it.isNotEmpty() }
        if (sig != null) {
            val pubKey = SecurityGuard.pinnedPublicKeyB64()
            if (pubKey.isEmpty()) {
                return Result.failure(SecurityException("Embedded verification key is missing; cannot verify update manifest."))
            }
            val shaField = manifest.engineSha256 ?: manifest.apkSha256 ?: ""
            SecurityGuard.verifyUpdateManifestSignature(
                pubKeyB64 = pubKey,
                version = manifest.version,
                downloadUrl = manifest.url,
                engineSha256 = shaField,
                pubDate = manifest.pubDate,
                signatureB64 = sig,
            ).getOrElse {
                return Result.failure(SecurityException("Update manifest signature verification failed."))
            }
        }

        val info = SemverUtil.evaluateManifestVersion(
            currentVersion = BuildConfig.APP_VERSION_NAME,
            latestVersion = manifest.version,
            releaseNotes = manifest.notes,
            downloadUrl = manifest.url,
            apkSha256 = manifest.apkSha256 ?: manifest.engineSha256,
        )
        if (info.updateRequired) {
            SecurityGuard.triggerUpdateLockout(info)
        }
        return Result.success(info)
    }

    suspend fun downloadAndVerifyApk(
        info: MandatoryUpdateInfo,
        onProgress: (Float) -> Unit,
    ): Result<File> = withContext(Dispatchers.IO) {
        val url = info.downloadUrl
            ?: return@withContext Result.failure(IllegalStateException("No signed update package URL available."))
        SecurityGuard.assertAllowedSecurityUrl(url).getOrElse {
            return@withContext Result.failure(it)
        }

        val updatesDir = File(appContext.cacheDir, "updates").apply { mkdirs() }
        // Clean any older cached APKs across internal & external cache dirs before downloading the new one
        listOfNotNull(updatesDir, appContext.externalCacheDir?.let { File(it, "updates") }).forEach { dir ->
            dir.listFiles()?.forEach { f ->
                val ext = f.extension.lowercase(java.util.Locale.US)
                if (f.isFile && (ext == "apk" || ext == "tmp" || ext == "part")) {
                    f.delete()
                }
            }
        }

        val targetApk = File(updatesDir, "ClipDownloader-${info.latestVersion}.apk")
        val request = Request.Builder()
            .url(url)
            .get()
            .header("User-Agent", "ClipDownloader-Android/${BuildConfig.APP_VERSION_NAME}")
            .build()

        runCatching {
            api.getRawHttpClient().newCall(request).execute().use { resp ->
                if (!resp.isSuccessful) {
                    throw IllegalStateException("Update package download failed (HTTP ${resp.code}).")
                }
                val body = resp.body ?: throw IllegalStateException("Empty update package response.")
                val total = body.contentLength().coerceAtLeast(1L)
                body.byteStream().use { input ->
                    FileOutputStream(targetApk).use { out ->
                        val buf = ByteArray(32_768)
                        var copied = 0L
                        while (true) {
                            val n = input.read(buf)
                            if (n <= 0) break
                            out.write(buf, 0, n)
                            copied += n
                            onProgress((copied.toFloat() / total.toFloat()).coerceIn(0f, 1f))
                        }
                    }
                }
            }

            val expectedHash = info.apkSha256
            if (!expectedHash.isNullOrBlank()) {
                val actualHash = SecurityGuard.sha256FileHex(targetApk).getOrThrow()
                if (!actualHash.equals(expectedHash, ignoreCase = true)) {
                    targetApk.delete()
                    throw SecurityException("Downloaded update failed SHA-256 integrity verification.")
                }
            }
            targetApk
        }
    }

    fun buildInstallIntent(apkFile: File): Intent {
        val uri = FileProvider.getUriForFile(
            appContext,
            "${appContext.packageName}.fileprovider",
            apkFile,
        )
        return Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(uri, "application/vnd.android.package-archive")
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
    }

    /**
     * Checks whether a downloaded update APK is signed by the same developer certificate
     * as the currently installed app. Returns true if compatible or if the OS cannot inspect.
     */
    @Suppress("DEPRECATION")
    fun doesApkMatchInstalledSignature(apkFile: File): Boolean {
        return runCatching {
            val pm = appContext.packageManager
            val installedDigests = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                val info = pm.getPackageInfo(appContext.packageName, PackageManager.GET_SIGNING_CERTIFICATES)
                val signers = info.signingInfo?.apkContentsSigners ?: info.signingInfo?.signingCertificateHistory
                signers?.map { SecurityGuard.sha256Hex(it.toByteArray()) }?.toSet().orEmpty()
            } else {
                val info = pm.getPackageInfo(appContext.packageName, PackageManager.GET_SIGNATURES)
                info.signatures?.map { SecurityGuard.sha256Hex(it.toByteArray()) }?.toSet().orEmpty()
            }
            if (installedDigests.isEmpty()) return@runCatching true

            val archiveDigests = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                val info = pm.getPackageArchiveInfo(apkFile.absolutePath, PackageManager.GET_SIGNING_CERTIFICATES)
                val signers = info?.signingInfo?.apkContentsSigners ?: info?.signingInfo?.signingCertificateHistory
                signers?.map { SecurityGuard.sha256Hex(it.toByteArray()) }?.toSet().orEmpty()
            } else {
                val info = pm.getPackageArchiveInfo(apkFile.absolutePath, PackageManager.GET_SIGNATURES)
                info?.signatures?.map { SecurityGuard.sha256Hex(it.toByteArray()) }?.toSet().orEmpty()
            }
            if (archiveDigests.isEmpty()) return@runCatching true

            installedDigests.any { it in archiveDigests }
        }.getOrDefault(true)
    }
}
