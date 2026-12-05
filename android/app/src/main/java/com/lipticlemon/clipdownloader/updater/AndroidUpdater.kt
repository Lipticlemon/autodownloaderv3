package com.lipticlemon.clipdownloader.updater

import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.provider.Settings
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
import java.io.RandomAccessFile
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.Locale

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
        signingCertSha256: String? = null,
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
            apkSha256 = apkSha256?.trim()?.lowercase(Locale.US)?.takeIf { it.length == 64 },
            signingCertSha256 = ApkSignatureInspector.normalizeCertSha256(signingCertSha256),
            reason = if (outdated) {
                "Version $currentVersion is outdated and disabled for security. Update to v$latestVersion to continue."
            } else {
                "You are running the latest version."
            },
        )
    }
}

/**
 * Pure-JVM deterministic APK Signature Scheme v2/v3 inspector.
 * Extracts X.509 signing certificate SHA-256 hex digests directly from the APK Signing Block
 * so signature compatibility checks work identically across Android 8–15 regardless of OEM
 * PackageManager quirks.
 */
object ApkSignatureInspector {
    private val APK_SIG_BLOCK_MAGIC = "APK Sig Block 42".toByteArray(Charsets.US_ASCII)
    private const val APK_SIGNATURE_SCHEME_V2_BLOCK_ID = 0x7109871a
    private const val APK_SIGNATURE_SCHEME_V3_BLOCK_ID = 0xf05368c0.toInt()
    private const val MAX_SIGNING_BLOCK_BYTES = 16 * 1024 * 1024

    fun normalizeCertSha256(raw: String?): String? {
        if (raw.isNullOrBlank()) return null
        val hex = raw.replace(":", "").replace(" ", "").trim().lowercase(Locale.US)
        return if (hex.length == 64 && hex.all { it in '0'..'9' || it in 'a'..'f' }) hex else null
    }

    fun extractCertSha256Digests(apkFile: File): Set<String> {
        if (!apkFile.exists() || !apkFile.isFile || apkFile.length() < 64L) return emptySet()
        return runCatching {
            RandomAccessFile(apkFile, "r").use { raf ->
                val fileSize = raf.length()
                // Scan tail (last 512 KiB max) for APK Sig Block 42 magic
                val searchWindow = minOf(fileSize, 512L * 1024L).toInt()
                val tailStart = fileSize - searchWindow
                val tail = ByteArray(searchWindow)
                raf.seek(tailStart)
                raf.readFully(tail)

                val magicRelPos = lastIndexOfBytes(tail, APK_SIG_BLOCK_MAGIC)
                if (magicRelPos < 8) return@runCatching emptySet()

                val blockSizeFooter = ByteBuffer.wrap(tail, magicRelPos - 8, 8)
                    .order(ByteOrder.LITTLE_ENDIAN)
                    .long
                if (blockSizeFooter < 32L || blockSizeFooter > MAX_SIGNING_BLOCK_BYTES.toLong()) {
                    return@runCatching emptySet()
                }

                val magicAbsPos = tailStart + magicRelPos
                val blockEndExclusive = magicAbsPos + 16L
                val blockStart = blockEndExclusive - blockSizeFooter - 8L
                if (blockStart < 0L || blockStart >= magicAbsPos - 8L) return@runCatching emptySet()

                val totalBlockLen = (blockEndExclusive - blockStart).toInt()
                val block = ByteArray(totalBlockLen)
                raf.seek(blockStart)
                raf.readFully(block)

                val buf = ByteBuffer.wrap(block).order(ByteOrder.LITTLE_ENDIAN)
                val blockSizeHeader = buf.long
                if (blockSizeHeader != blockSizeFooter) return@runCatching emptySet()

                val pairsEnd = totalBlockLen - 24 // exclude footer size (8) + magic (16)
                val digests = linkedSetOf<String>()
                var pos = 8
                while (pos + 12 <= pairsEnd) {
                    val pairLen = buf.getLong(pos)
                    if (pairLen < 4L || pos + 8L + pairLen > pairsEnd.toLong()) break
                    val pairId = buf.getInt(pos + 8)
                    val valStart = pos + 12
                    val valLen = (pairLen - 4L).toInt()
                    if (pairId == APK_SIGNATURE_SCHEME_V2_BLOCK_ID || pairId == APK_SIGNATURE_SCHEME_V3_BLOCK_ID) {
                        extractSignersCertDigests(block, valStart, valLen, digests)
                    }
                    pos += (8L + pairLen).toInt()
                }
                digests
            }
        }.getOrDefault(emptySet())
    }

    private fun extractSignersCertDigests(
        data: ByteArray,
        offset: Int,
        length: Int,
        out: MutableSet<String>,
    ) {
        if (length < 16 || offset + length > data.size) return
        val buf = ByteBuffer.wrap(data, offset, length).order(ByteOrder.LITTLE_ENDIAN)
        val signersLen = buf.int
        if (signersLen <= 0 || signersLen > buf.remaining()) return
        val signersLimit = buf.position() + signersLen

        while (buf.position() + 4 <= signersLimit) {
            val signerLen = buf.int
            if (signerLen <= 0 || buf.position() + signerLen > signersLimit) break
            val nextSignerPos = buf.position() + signerLen

            if (buf.position() + 4 <= nextSignerPos) {
                val signedDataLen = buf.int
                if (signedDataLen > 0 && buf.position() + signedDataLen <= nextSignerPos) {
                    val sdEnd = buf.position() + signedDataLen
                    if (buf.position() + 4 <= sdEnd) {
                        val digestsLen = buf.int
                        if (digestsLen >= 0 && buf.position() + digestsLen + 4 <= sdEnd) {
                            buf.position(buf.position() + digestsLen)
                            val certsLen = buf.int
                            val certsEnd = buf.position() + certsLen
                            if (certsLen > 0 && certsEnd <= sdEnd) {
                                while (buf.position() + 4 <= certsEnd) {
                                    val certLen = buf.int
                                    if (certLen <= 0 || buf.position() + certLen > certsEnd) break
                                    val certBytes = ByteArray(certLen)
                                    buf.get(certBytes)
                                    out.add(SecurityGuard.sha256Hex(certBytes).lowercase(Locale.US))
                                }
                            }
                        }
                    }
                }
            }
            buf.position(nextSignerPos)
        }
    }

    private fun lastIndexOfBytes(haystack: ByteArray, needle: ByteArray): Int {
        if (needle.isEmpty() || haystack.size < needle.size) return -1
        for (i in (haystack.size - needle.size) downTo 0) {
            var match = true
            for (j in needle.indices) {
                if (haystack[i + j] != needle[j]) {
                    match = false
                    break
                }
            }
            if (match) return i
        }
        return -1
    }
}

enum class ApkInstallCompatibility {
    COMPATIBLE,
    SIGNATURE_MISMATCH,
    PACKAGE_OR_VERSION_CONFLICT,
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
            signingCertSha256 = manifest.signingCertSha256,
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
        listOfNotNull(updatesDir, appContext.externalCacheDir?.let { File(it, "updates") }).forEach { dir ->
            dir.listFiles()?.forEach { f ->
                val ext = f.extension.lowercase(Locale.US)
                if (f.isFile && (ext == "apk" || ext == "tmp" || ext == "part")) {
                    f.delete()
                }
            }
        }

        val targetApk = File(updatesDir, "Clip-Downloader-${info.latestVersion}-android.apk")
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

    fun canRequestPackageInstalls(): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            runCatching { appContext.packageManager.canRequestPackageInstalls() }.getOrDefault(true)
        } else {
            true
        }
    }

    fun buildUnknownSourcesSettingsIntent(): Intent {
        return Intent(
            Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
            Uri.parse("package:${appContext.packageName}"),
        ).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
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
            putExtra(Intent.EXTRA_NOT_UNKNOWN_SOURCE, true)
            putExtra(Intent.EXTRA_RETURN_RESULT, false)
        }
    }

    fun buildUninstallSelfIntent(): Intent {
        return Intent(Intent.ACTION_DELETE, Uri.parse("package:${appContext.packageName}")).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
    }

    /**
     * Copies a verified update APK into the device's public Downloads folder so that if a
     * one-time reinstall is required (e.g. migrating from an old ephemeral-signed build),
     * uninstalling the old app will not delete the downloaded APK.
     */
    suspend fun exportApkToPublicDownloads(apkFile: File, displayName: String): Result<String> = withContext(Dispatchers.IO) {
        val safeName = displayName.replace(Regex("[^A-Za-z0-9._-]"), "-")
            .let { if (it.endsWith(".apk", ignoreCase = true)) it else "$it.apk" }
        runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                val resolver = appContext.contentResolver
                // Remove any prior copy with the same display name in Downloads
                runCatching {
                    resolver.delete(
                        MediaStore.Downloads.EXTERNAL_CONTENT_URI,
                        "${MediaStore.MediaColumns.DISPLAY_NAME} = ?",
                        arrayOf(safeName),
                    )
                }
                val values = ContentValues().apply {
                    put(MediaStore.MediaColumns.DISPLAY_NAME, safeName)
                    put(MediaStore.MediaColumns.MIME_TYPE, "application/vnd.android.package-archive")
                    put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
                    put(MediaStore.MediaColumns.IS_PENDING, 1)
                }
                val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                    ?: throw IllegalStateException("Could not create APK entry in Downloads.")
                try {
                    resolver.openOutputStream(uri)?.use { out ->
                        apkFile.inputStream().use { input -> input.copyTo(out, 65_536) }
                    } ?: throw IllegalStateException("Could not open Downloads output stream.")
                    values.clear()
                    values.put(MediaStore.MediaColumns.IS_PENDING, 0)
                    resolver.update(uri, values, null, null)
                } catch (err: Throwable) {
                    runCatching { resolver.delete(uri, null, null) }
                    throw err
                }
                "Downloads/$safeName"
            } else {
                @Suppress("DEPRECATION")
                val downloadsDir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
                downloadsDir.mkdirs()
                val dest = File(downloadsDir, safeName)
                apkFile.copyTo(dest, overwrite = true)
                "Downloads/$safeName"
            }
        }
    }

    /**
     * Checks both signing certificate compatibility (via PackageManager + direct v2/v3 APK
     * Signing Block inspection + manifest cert digest) and package/versionCode compatibility.
     */
    @Suppress("DEPRECATION")
    fun checkInstallCompatibility(
        apkFile: File,
        manifestCertSha256: String? = null,
    ): ApkInstallCompatibility {
        val installedDigests = getInstalledCertSha256Digests()

        val pmArchive = runCatching {
            val pm = appContext.packageManager
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                pm.getPackageArchiveInfo(
                    apkFile.absolutePath,
                    PackageManager.PackageInfoFlags.of(PackageManager.GET_SIGNING_CERTIFICATES.toLong()),
                )
            } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                pm.getPackageArchiveInfo(apkFile.absolutePath, PackageManager.GET_SIGNING_CERTIFICATES)
            } else {
                pm.getPackageArchiveInfo(apkFile.absolutePath, PackageManager.GET_SIGNATURES)
            }
        }.getOrNull()

        // Guard against mismatched packageId or versionCode downgrade
        if (pmArchive != null) {
            if (!pmArchive.packageName.isNullOrBlank() && pmArchive.packageName != appContext.packageName) {
                return ApkInstallCompatibility.PACKAGE_OR_VERSION_CONFLICT
            }
            val installedCode = getInstalledVersionCode()
            val archiveCode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                pmArchive.longVersionCode
            } else {
                pmArchive.versionCode.toLong()
            }
            if (installedCode > 0L && archiveCode > 0L && archiveCode < installedCode) {
                return ApkInstallCompatibility.PACKAGE_OR_VERSION_CONFLICT
            }
        }

        if (installedDigests.isEmpty()) return ApkInstallCompatibility.COMPATIBLE

        // Gather archive signing cert digests from all available sources (direct v2/v3 block + PM + manifest)
        val archiveDigests = linkedSetOf<String>()
        archiveDigests.addAll(ApkSignatureInspector.extractCertSha256Digests(apkFile))

        if (pmArchive != null) {
            val pmSigners = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                pmArchive.signingInfo?.apkContentsSigners ?: pmArchive.signingInfo?.signingCertificateHistory
            } else {
                pmArchive.signatures
            }
            pmSigners?.forEach { sig ->
                archiveDigests.add(SecurityGuard.sha256Hex(sig.toByteArray()).lowercase(Locale.US))
            }
        }

        ApkSignatureInspector.normalizeCertSha256(manifestCertSha256)?.let { archiveDigests.add(it) }

        if (archiveDigests.isEmpty()) return ApkInstallCompatibility.COMPATIBLE
        return if (installedDigests.any { it in archiveDigests }) {
            ApkInstallCompatibility.COMPATIBLE
        } else {
            ApkInstallCompatibility.SIGNATURE_MISMATCH
        }
    }

    fun doesApkMatchInstalledSignature(
        apkFile: File,
        manifestCertSha256: String? = null,
    ): Boolean = checkInstallCompatibility(apkFile, manifestCertSha256) == ApkInstallCompatibility.COMPATIBLE

    @Suppress("DEPRECATION")
    private fun getInstalledCertSha256Digests(): Set<String> {
        return runCatching {
            val pm = appContext.packageManager
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                val info = pm.getPackageInfo(
                    appContext.packageName,
                    PackageManager.PackageInfoFlags.of(PackageManager.GET_SIGNING_CERTIFICATES.toLong()),
                )
                val signers = info.signingInfo?.apkContentsSigners ?: info.signingInfo?.signingCertificateHistory
                signers?.map { SecurityGuard.sha256Hex(it.toByteArray()).lowercase(Locale.US) }?.toSet().orEmpty()
            } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                val info = pm.getPackageInfo(appContext.packageName, PackageManager.GET_SIGNING_CERTIFICATES)
                val signers = info.signingInfo?.apkContentsSigners ?: info.signingInfo?.signingCertificateHistory
                signers?.map { SecurityGuard.sha256Hex(it.toByteArray()).lowercase(Locale.US) }?.toSet().orEmpty()
            } else {
                val info = pm.getPackageInfo(appContext.packageName, PackageManager.GET_SIGNATURES)
                info.signatures?.map { SecurityGuard.sha256Hex(it.toByteArray()).lowercase(Locale.US) }?.toSet().orEmpty()
            }
        }.getOrDefault(emptySet())
    }

    @Suppress("DEPRECATION")
    private fun getInstalledVersionCode(): Long {
        return runCatching {
            val pm = appContext.packageManager
            val info = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                pm.getPackageInfo(appContext.packageName, PackageManager.PackageInfoFlags.of(0L))
            } else {
                pm.getPackageInfo(appContext.packageName, 0)
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) info.longVersionCode else info.versionCode.toLong()
        }.getOrDefault(0L)
    }
}
