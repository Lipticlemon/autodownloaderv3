package com.lipticlemon.clipdownloader.engine

import android.content.ContentValues
import android.content.Context
import android.graphics.Bitmap
import android.media.MediaMetadataRetriever
import android.media.MediaScannerConnection
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore
import androidx.annotation.OptIn
import androidx.media3.common.MediaItem
import androidx.media3.common.util.UnstableApi
import androidx.media3.transformer.Composition
import androidx.media3.transformer.EditedMediaItem
import androidx.media3.transformer.ExportException
import androidx.media3.transformer.ExportResult
import androidx.media3.transformer.Transformer
import com.lipticlemon.clipdownloader.model.DownloadProgress
import com.lipticlemon.clipdownloader.model.DownloadRequest
import com.lipticlemon.clipdownloader.model.LibraryFormatFilter
import com.lipticlemon.clipdownloader.model.LibrarySortMode
import com.lipticlemon.clipdownloader.model.LibraryVideo
import com.lipticlemon.clipdownloader.model.RuntimePolicy
import com.lipticlemon.clipdownloader.security.SecurityGuard
import com.yausername.ffmpeg.FFmpeg
import com.yausername.youtubedl_android.YoutubeDL
import com.yausername.youtubedl_android.YoutubeDLRequest
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import java.io.File
import java.io.FileOutputStream
import java.net.URI
import java.util.Locale
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

/**
 * Pure JVM business logic matching Windows v2 (`v2/src/appLogic.ts` & `v2/src-tauri/src/downloader.rs`)
 * so every rule is deterministic and fully covered by JVM unit tests.
 */
object AppLogic {
    private val urlRegex = Regex("""https?://[^\s<>"'`]+""", RegexOption.IGNORE_CASE)
    private val reservedNames = setOf(
        "CON", "PRN", "AUX", "NUL",
        "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8", "COM9",
        "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
    )

    fun extractFirstDownloadableUrl(raw: String): String? {
        val match = urlRegex.find(raw.trim()) ?: return null
        val cleaned = match.value.trimEnd('.', ',', ';', ')', ']', '}', '!', '?')
        return validateUrl(cleaned).getOrNull()
    }

    fun parseBatchUrls(raw: String): List<String> {
        val seen = LinkedHashSet<String>()
        raw.lines().forEach { line ->
            val trimmed = line.trim()
            if (trimmed.isEmpty()) return@forEach
            val candidate = extractFirstDownloadableUrl(trimmed)
            if (candidate != null) {
                seen.add(candidate)
            }
        }
        return seen.toList()
    }

    fun validateUrl(raw: String): Result<String> {
        val cleaned = raw.trim()
        if (cleaned.isEmpty()) {
            return Result.failure(IllegalArgumentException("Paste a video link first."))
        }
        if (cleaned.length > 2048) {
            return Result.failure(IllegalArgumentException("URL is too long."))
        }
        val uri = runCatching { URI(cleaned) }.getOrNull()
            ?: return Result.failure(IllegalArgumentException("Enter a valid http:// or https:// video link."))
        val scheme = uri.scheme?.lowercase(Locale.US) ?: ""
        if (scheme != "http" && scheme != "https") {
            return Result.failure(IllegalArgumentException("Only http:// and https:// links are supported."))
        }
        val host = uri.host?.lowercase(Locale.US) ?: ""
        if (host.isBlank() || !host.contains('.')) {
            return Result.failure(IllegalArgumentException("Enter a valid public video link."))
        }
        if (isPrivateOrLocalHost(host)) {
            return Result.failure(IllegalArgumentException("Local or private network links are blocked for security."))
        }
        return Result.success(cleaned)
    }

    private fun isPrivateOrLocalHost(host: String): Boolean {
        val h = host.trim('[', ']').lowercase(Locale.US)
        if (h == "localhost" || h.endsWith(".local") || h.endsWith(".internal") || h == "::1") return true
        if (h.startsWith("127.") || h.startsWith("10.") || h.startsWith("0.") || h.startsWith("169.254.")) return true
        if (h.startsWith("192.168.")) return true
        if (h.startsWith("172.")) {
            val second = h.split('.').getOrNull(1)?.toIntOrNull()
            if (second != null && second in 16..31) return true
        }
        return false
    }

    fun normalizeFileName(raw: String): Result<String> {
        val trimmed = raw.trim()
        if (trimmed.isEmpty()) return Result.success("")
        val sanitized = trimmed
            .replace(Regex("""[<>:"/\\|?*\u0000-\u001F]"""), "")
            .replace(Regex("""\s+"""), " ")
            .trim()
            .trimEnd('.', ' ')
        if (sanitized.isEmpty()) {
            return Result.failure(IllegalArgumentException("Custom file name contains only invalid characters."))
        }
        val baseStem = sanitized.substringBefore('.').uppercase(Locale.US)
        if (baseStem in reservedNames) {
            return Result.failure(IllegalArgumentException("'$sanitized' is a reserved file name. Please pick another name."))
        }
        return Result.success(sanitized.take(120))
    }

    fun parseTimestampSeconds(raw: String): Double? {
        val s = raw.trim()
        if (s.isEmpty()) return null
        val parts = s.split(':')
        if (parts.size > 3) return null
        return when (parts.size) {
            1 -> parts[0].toDoubleOrNull()?.takeIf { it >= 0.0 && it.isFinite() }
            2 -> {
                val mins = parts[0].toIntOrNull() ?: return null
                val secs = parts[1].toDoubleOrNull() ?: return null
                if (mins < 0 || secs < 0.0 || secs >= 60.0) null else mins * 60.0 + secs
            }
            3 -> {
                val hrs = parts[0].toIntOrNull() ?: return null
                val mins = parts[1].toIntOrNull() ?: return null
                val secs = parts[2].toDoubleOrNull() ?: return null
                if (hrs < 0 || mins !in 0..59 || secs < 0.0 || secs >= 60.0) null
                else hrs * 3600.0 + mins * 60.0 + secs
            }
            else -> null
        }
    }

    fun validateTrimRange(startRaw: String, endRaw: String): Result<Pair<Double?, Double?>> {
        val sTrim = startRaw.trim()
        val eTrim = endRaw.trim()
        if (sTrim.isEmpty() && eTrim.isEmpty()) return Result.success(null to null)

        val start = if (sTrim.isNotEmpty()) {
            parseTimestampSeconds(sTrim)
                ?: return Result.failure(IllegalArgumentException("Invalid trim start time. Use SS, MM:SS, or HH:MM:SS."))
        } else null

        val end = if (eTrim.isNotEmpty()) {
            parseTimestampSeconds(eTrim)
                ?: return Result.failure(IllegalArgumentException("Invalid trim end time. Use SS, MM:SS, or HH:MM:SS."))
        } else null

        if (start != null && end != null && end <= start) {
            return Result.failure(IllegalArgumentException("Trim end time must be greater than start time."))
        }
        return Result.success(start to end)
    }

    fun buildVideoFormatSelector(
        quality: Int,
        h264Compat: Boolean,
        policy: RuntimePolicy? = null,
        hasFfmpeg: Boolean = true,
    ): String {
        val maxHeight = when (quality) {
            1 -> 1080
            2 -> 720
            else -> null
        }
        if (!hasFfmpeg) {
            return when (maxHeight) {
                1080 -> "best[height<=1080][ext=mp4]/best[height<=1080]/best"
                720 -> "best[height<=720][ext=mp4]/best[height<=720]/best"
                else -> "best[ext=mp4]/best"
            }
        }
        val heightFilter = maxHeight?.let { "[height<=$it]" } ?: ""
        if (policy != null) {
            val signed = if (h264Compat) policy.formatH264 else policy.formatStandard
            if (signed.isNotBlank()) {
                val resolved = signed.replace("{filter}", heightFilter).trim()
                if (resolved.isNotBlank() && !resolved.contains('{') && !resolved.contains('}')) {
                    return resolved
                }
            }
        }
        return if (h264Compat) {
            when (maxHeight) {
                1080 -> "bestvideo[height<=1080][vcodec^=avc1]+bestaudio[ext=m4a]/bestvideo[height<=1080][ext=mp4]+bestaudio[ext=m4a]/best[height<=1080][ext=mp4]/best[height<=1080]/best"
                720 -> "bestvideo[height<=720][vcodec^=avc1]+bestaudio[ext=m4a]/bestvideo[height<=720][ext=mp4]+bestaudio[ext=m4a]/best[height<=720][ext=mp4]/best[height<=720]/best"
                else -> "bestvideo[vcodec^=avc1]+bestaudio[ext=m4a]/bestvideo[ext=mp4]+bestaudio[ext=m4a]/best[ext=mp4]/best"
            }
        } else {
            when (maxHeight) {
                1080 -> "bestvideo[height<=1080]+bestaudio/best[height<=1080]/best"
                720 -> "bestvideo[height<=720]+bestaudio/best[height<=720]/best"
                else -> "bestvideo+bestaudio/best"
            }
        }
    }

    fun filterAndSortLibrary(
        items: List<LibraryVideo>,
        query: String,
        slotFilter: Int?, // null = all slots
        formatFilter: LibraryFormatFilter,
        sortMode: LibrarySortMode,
    ): List<LibraryVideo> {
        val q = query.trim().lowercase(Locale.US)
        val filtered = items.filter { item ->
            val matchesSlot = slotFilter == null || item.slotIndex == slotFilter
            val matchesFormat = when (formatFilter) {
                LibraryFormatFilter.ALL -> true
                LibraryFormatFilter.MP4 -> item.format.equals("MP4", ignoreCase = true)
                LibraryFormatFilter.MP3 -> item.format.equals("MP3", ignoreCase = true)
            }
            val matchesQuery = q.isEmpty() ||
                item.title.lowercase(Locale.US).contains(q) ||
                item.fileName.lowercase(Locale.US).contains(q) ||
                item.slotName.lowercase(Locale.US).contains(q) ||
                item.quality.lowercase(Locale.US).contains(q)
            matchesSlot && matchesFormat && matchesQuery
        }
        return when (sortMode) {
            LibrarySortMode.NEWEST -> filtered.sortedByDescending { it.modifiedAt }
            LibrarySortMode.LARGEST -> filtered.sortedByDescending { it.fileSize }
            LibrarySortMode.LONGEST -> filtered.sortedByDescending { it.durationSeconds ?: 0L }
            LibrarySortMode.NAME -> filtered.sortedBy { it.title.lowercase(Locale.US) }
        }
    }

    fun formatBytes(bytes: Long): String {
        if (bytes <= 0L) return "0 B"
        val units = arrayOf("B", "KB", "MB", "GB", "TB")
        var value = bytes.toDouble()
        var idx = 0
        while (value >= 1024.0 && idx < units.lastIndex) {
            value /= 1024.0
            idx++
        }
        return if (idx == 0) "${bytes} B" else String.format(Locale.US, "%.1f %s", value, units[idx])
    }

    fun formatDuration(totalSeconds: Long?): String {
        if (totalSeconds == null || totalSeconds < 0L) return "—"
        val hrs = totalSeconds / 3600L
        val mins = (totalSeconds % 3600L) / 60L
        val secs = totalSeconds % 60L
        return if (hrs > 0L) {
            String.format(Locale.US, "%d:%02d:%02d", hrs, mins, secs)
        } else {
            String.format(Locale.US, "%d:%02d", mins, secs)
        }
    }

    fun formatClockWithTenths(seconds: Double): String {
        val safe = seconds.coerceAtLeast(0.0)
        val hrs = (safe / 3600.0).toInt()
        val mins = ((safe % 3600.0) / 60.0).toInt()
        val secs = safe % 60.0
        return if (hrs > 0) {
            String.format(Locale.US, "%d:%02d:%04.1f", hrs, mins, secs)
        } else {
            String.format(Locale.US, "%02d:%04.1f", mins, secs)
        }
    }

    fun inferQualityLabel(width: Int?, height: Int?, format: String): String {
        if (format.equals("MP3", ignoreCase = true)) return "MP3 Audio"
        val h = height ?: return "MP4 Video"
        return when {
            h >= 2160 -> "4K UHD"
            h >= 1440 -> "1440p QHD"
            h >= 1080 -> "1080p HD"
            h >= 720 -> "720p HD"
            h >= 480 -> "480p SD"
            else -> "${h}p"
        }
    }

    fun publicRelativeFolderFor(formatOrExt: String, slotName: String): String {
        val cleanExt = formatOrExt.trim().lowercase(Locale.US)
        val isAudio = cleanExt == "mp3" || cleanExt == "m4a"
        val safeSlot = slotName.replace(Regex("""[^A-Za-z0-9 _-]"""), "").trim().ifBlank { "Default" }
        val rootDir = if (isAudio) "Music" else "Movies"
        return "$rootDir/ClipDownloader/$safeSlot"
    }

    fun nudgeTrimRange(
        startSec: Float,
        endSec: Float,
        edgeStart: Boolean,
        deltaSec: Float,
        totalSec: Float,
        minSpanSec: Float = 0.25f,
    ): Pair<Float, Float> {
        val maxD = totalSec.coerceAtLeast(1f)
        val minSpan = minSpanSec.coerceIn(0.1f, maxD)
        val curStart = startSec.coerceIn(0f, (maxD - minSpan).coerceAtLeast(0f))
        val curEnd = endSec.coerceIn((curStart + minSpan).coerceAtMost(maxD), maxD)
        return if (edgeStart) {
            val nextStart = (curStart + deltaSec).coerceIn(0f, (curEnd - minSpan).coerceAtLeast(0f))
            nextStart to curEnd
        } else {
            val nextEnd = (curEnd + deltaSec).coerceIn((curStart + minSpan).coerceAtMost(maxD), maxD)
            curStart to nextEnd
        }
    }
}

data class ProbedMediaInfo(
    val durationSeconds: Long? = null,
    val width: Int? = null,
    val height: Int? = null,
    val bitrateKbps: Int? = null,
    val videoCodec: String? = null,
    val audioCodec: String? = null,
    val thumbnailPath: String? = null,
)

data class DownloadExecutionResult(
    val files: List<File>,
    val primaryFile: File,
    val probed: ProbedMediaInfo,
)

class MediaCoreEngine(context: Context) {
    private val appContext = context.applicationContext
    private val initialized = AtomicBoolean(false)
    private val ffmpegReady = AtomicBoolean(false)
    private val initLock = Any()

    fun ensureInitialized(): Result<Unit> {
        if (initialized.get()) return Result.success(Unit)
        synchronized(initLock) {
            if (initialized.get()) return Result.success(Unit)
            var lastErr: Throwable? = null
            for (attempt in 0..1) {
                val res = runCatching {
                    YoutubeDL.getInstance().init(appContext)
                    val ffOk = runCatching { FFmpeg.getInstance().init(appContext) }.isSuccess
                    ffmpegReady.set(ffOk)
                    initialized.set(true)
                }
                if (res.isSuccess) return Result.success(Unit)
                lastErr = res.exceptionOrNull()
                // Self-heal once if an earlier interrupted install/crash left corrupted unpacked files
                if (attempt == 0) {
                    runCatching {
                        File(appContext.noBackupFilesDir, "youtubedl-android").deleteRecursively()
                    }
                }
            }
            val msg = SecurityGuard.sanitizeEngineText(
                lastErr?.message ?: "Could not initialize Media Core runtime."
            )
            return Result.failure(IllegalStateException(msg.ifBlank { "Could not initialize Media Core runtime." }))
        }
    }

    suspend fun executeDownload(
        request: DownloadRequest,
        jobId: String,
        onProgress: (DownloadProgress) -> Unit,
        onLog: (String) -> Unit,
    ): Result<DownloadExecutionResult> = withContext(Dispatchers.IO) {
        SecurityGuard.verifyRuntimeIntegrity().getOrElse {
            return@withContext Result.failure(it)
        }
        val cleanUrl = AppLogic.validateUrl(request.url).getOrElse {
            return@withContext Result.failure(it)
        }
        val customName = AppLogic.normalizeFileName(request.customName).getOrElse {
            return@withContext Result.failure(it)
        }
        val (trimStart, trimEnd) = AppLogic.validateTrimRange(request.trimStart, request.trimEnd).getOrElse {
            return@withContext Result.failure(it)
        }

        ensureInitialized().getOrElse {
            return@withContext Result.failure(it)
        }

        var outDir = File(request.outputDir)
        if ((!outDir.exists() && !outDir.mkdirs()) || !outDir.canWrite()) {
            // Safe internal fallback if external app directory is temporarily unmounted
            val safeSlot = request.slotName.replace(Regex("""[^A-Za-z0-9 _-]"""), "").trim().ifBlank { "Default" }
            outDir = File(File(appContext.filesDir, "ClipDownloader"), safeSlot)
            if (!outDir.exists() && !outDir.mkdirs()) {
                return@withContext Result.failure(IllegalStateException("Could not create destination folder."))
            }
        }

        val beforeSnapshot = outDir.listFiles()?.map { it.absolutePath to it.lastModified() }?.toMap().orEmpty()
        val template = if (customName.isNotEmpty()) {
            File(outDir, "$customName.%(ext)s").absolutePath
        } else {
            File(outDir, "%(title).80B.%(ext)s").absolutePath
        }

        val hasFfmpeg = ffmpegReady.get()
        val policy = SecurityGuard.activeRuntimePolicy()
        val maxFragments = (policy?.maxFragments ?: 4).coerceIn(1, 8)

        val coreRequest = YoutubeDLRequest(cleanUrl).apply {
            addOption("-o", template)
            addOption("--no-mtime")
            addOption("--restrict-filenames")
            addOption("--socket-timeout", "30")
            addOption("--retries", "3")
            addOption("--fragment-retries", "3")
            addOption("-N", maxFragments.toString())
            if (!request.playlist) {
                addOption("--no-playlist")
            }
            if (request.audioOnly) {
                if (hasFfmpeg) {
                    addOption("-x")
                    addOption("--audio-format", "mp3")
                    addOption("--audio-quality", "0")
                    addOption("--add-metadata")
                } else {
                    addOption("-f", "bestaudio[ext=m4a]/bestaudio/best")
                }
            } else {
                val selector = AppLogic.buildVideoFormatSelector(
                    quality = request.quality,
                    h264Compat = request.h264Compat,
                    policy = policy,
                    hasFfmpeg = hasFfmpeg,
                )
                addOption("-f", selector)
                if (hasFfmpeg) {
                    addOption("--merge-output-format", "mp4")
                    if (request.h264Compat) {
                        // Lossless fast container remux (avoids slow/OOM CPU video re-encoding on phones)
                        addOption("--remux-video", "mp4")
                    }
                }
            }
            if (hasFfmpeg && (trimStart != null || trimEnd != null)) {
                val startStr = trimStart?.let { formatSectionSec(it) } ?: "0"
                val endStr = trimEnd?.let { formatSectionSec(it) } ?: "inf"
                addOption("--download-sections", "*$startStr-$endStr")
                addOption("--force-keyframes-at-cuts")
            }
        }

        onProgress(
            DownloadProgress(
                jobId = jobId,
                stage = "Connecting",
                percent = 3f,
                detail = "Preparing media streams...",
                isActive = true,
            )
        )
        onLog("Media Core started download task (${if (request.audioOnly) "MP3 Audio" else "MP4 Video"}). ")

        val execResult = runCatching {
            YoutubeDL.getInstance().execute(coreRequest, jobId) { progress, etaSeconds, rawLine ->
                // Guard callback completely because YoutubeDL invokes it on a raw StreamProcessExtractor Thread
                runCatching {
                    val safeLine = SecurityGuard.sanitizeEngineText(rawLine.orEmpty())
                    if (safeLine.isNotBlank()) {
                        onLog(safeLine)
                    }
                    val pct = if (progress.isFinite() && progress >= 0f) progress.coerceIn(0f, 99f) else 15f
                    val stage = when {
                        safeLine.contains("merger", ignoreCase = true) || safeLine.contains("mux", ignoreCase = true) -> "Processing"
                        safeLine.contains("extract", ignoreCase = true) -> "Extracting audio"
                        pct > 0f -> "Downloading"
                        else -> "Preparing"
                    }
                    val etaDetail = if (etaSeconds > 0L) "ETA ${AppLogic.formatDuration(etaSeconds)}" else safeLine.take(72)
                    onProgress(
                        DownloadProgress(
                            jobId = jobId,
                            stage = stage,
                            percent = pct,
                            detail = etaDetail.ifBlank { "Working..." },
                            isActive = true,
                        )
                    )
                }
            }
        }

        execResult.exceptionOrNull()?.let { err ->
            val msg = SecurityGuard.sanitizeEngineText(err.message ?: "Download failed.")
            onLog("Error: $msg")
            return@withContext Result.failure(IllegalStateException(msg.ifBlank { "Download failed." }))
        }

        val mediaExtensions = setOf("mp4", "mp3", "m4a", "mkv", "webm", "mov")
        val afterFiles = outDir.listFiles()
            ?.filter { f ->
                f.isFile &&
                    f.extension.lowercase(Locale.US) in mediaExtensions &&
                    !f.name.endsWith(".part") &&
                    !f.name.endsWith(".tmp")
            }
            .orEmpty()

        val createdOrUpdated = afterFiles.filter { f ->
            val prevMod = beforeSnapshot[f.absolutePath]
            prevMod == null || f.lastModified() > prevMod
        }.sortedByDescending { it.lastModified() }

        val targetFiles = if (createdOrUpdated.isNotEmpty()) {
            createdOrUpdated
        } else {
            afterFiles.sortedByDescending { it.lastModified() }.take(1)
        }

        if (targetFiles.isEmpty()) {
            return@withContext Result.failure(
                IllegalStateException("Download completed but no media file was written to storage.")
            )
        }

        // Export to Android MediaStore Gallery so users can also view clips in Photos/Gallery
        targetFiles.forEach { file ->
            publishToGalleryMediaStore(file, request.slotName)
        }

        val primary = targetFiles.first()
        val probed = probeMediaFile(primary)
        onProgress(
            DownloadProgress(
                jobId = jobId,
                stage = "Completed",
                percent = 100f,
                detail = primary.name,
                isActive = false,
            )
        )
        onLog("Saved ${primary.name} (${AppLogic.formatBytes(primary.length())}).")
        Result.success(DownloadExecutionResult(files = targetFiles, primaryFile = primary, probed = probed))
    }

    fun cancelDownload(jobId: String): Boolean {
        return runCatching {
            YoutubeDL.getInstance().destroyProcessById(jobId)
        }.getOrDefault(false)
    }

    fun probeMediaFile(file: File): ProbedMediaInfo {
        if (!file.exists() || !file.isFile) return ProbedMediaInfo()
        val retriever = MediaMetadataRetriever()
        return try {
            retriever.setDataSource(file.absolutePath)
            val durationMs = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull()
            val width = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH)?.toIntOrNull()
            val height = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT)?.toIntOrNull()
            val bitrate = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_BITRATE)?.toIntOrNull()?.div(1000)
            val mime = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_MIMETYPE).orEmpty()

            val isAudio = file.extension.equals("mp3", ignoreCase = true) || mime.startsWith("audio/")
            var thumbPath: String? = null
            if (!isAudio) {
                val thumbsDir = File(appContext.cacheDir, "thumbnails").apply { mkdirs() }
                val thumbKey = SecurityGuard.sha256Hex("${file.absolutePath}|${file.lastModified()}|${file.length()}")
                val thumbFile = File(thumbsDir, "$thumbKey.jpg")
                if (thumbFile.exists() && thumbFile.length() > 0L) {
                    thumbPath = thumbFile.absolutePath
                } else {
                    val frameUs = ((durationMs ?: 2000L).coerceAtMost(4000L) / 2L) * 1000L
                    val bmp = runCatching {
                        retriever.getFrameAtTime(frameUs, MediaMetadataRetriever.OPTION_CLOSEST_SYNC)
                    }.getOrNull()
                    if (bmp != null) {
                        val scaled = scaleBitmapForCard(bmp)
                        FileOutputStream(thumbFile).use { fos ->
                            scaled.compress(Bitmap.CompressFormat.JPEG, 82, fos)
                        }
                        if (scaled !== bmp) bmp.recycle()
                        scaled.recycle()
                        thumbPath = thumbFile.absolutePath
                    }
                }
            }

            ProbedMediaInfo(
                durationSeconds = durationMs?.let { (it / 1000L).coerceAtLeast(0L) },
                width = width,
                height = height,
                bitrateKbps = bitrate,
                videoCodec = if (isAudio) null else "H.264 / MP4",
                audioCodec = if (isAudio) "MP3" else "AAC",
                thumbnailPath = thumbPath,
            )
        } catch (_: Throwable) {
            ProbedMediaInfo()
        } finally {
            runCatching { retriever.release() }
        }
    }

    /**
     * Hardware-accelerated built-in media trimmer powered by AndroidX Media3 Transformer.
     * Supports replacing the original clip atomically OR saving as a separate trimmed copy.
     */
    @OptIn(UnstableApi::class)
    suspend fun trimLibraryMedia(
        sourceFile: File,
        startSeconds: Double,
        endSeconds: Double,
        replaceOriginal: Boolean,
        slotName: String,
    ): Result<File> {
        if (!sourceFile.exists() || !sourceFile.isFile) {
            return Result.failure(IllegalArgumentException("Source clip no longer exists on storage."))
        }
        val startMs = (startSeconds * 1000.0).toLong().coerceAtLeast(0L)
        val endMs = (endSeconds * 1000.0).toLong()
        if (endMs <= startMs + 150L) {
            return Result.failure(IllegalArgumentException("Trim range must be at least 0.2 seconds long."))
        }

        val parentDir = sourceFile.parentFile
            ?: return Result.failure(IllegalStateException("Invalid source directory."))
        val ext = sourceFile.extension.ifBlank { "mp4" }.lowercase(Locale.US)
        val outputExt = if (ext == "mp3") "m4a" else "mp4"
        val tempFile = File(parentDir, ".trim_${System.currentTimeMillis()}.$outputExt")

        val transformResult = runCatching {
            suspendCancellableCoroutine<File> { cont ->
                val mainHandler = Handler(Looper.getMainLooper())
                mainHandler.post {
                    try {
                        val clipping = MediaItem.ClippingConfiguration.Builder()
                            .setStartPositionMs(startMs)
                            .setEndPositionMs(endMs)
                            .build()
                        val mediaItem = MediaItem.Builder()
                            .setUri(Uri.fromFile(sourceFile))
                            .setClippingConfiguration(clipping)
                            .build()
                        val edited = EditedMediaItem.Builder(mediaItem).build()

                        val transformer = Transformer.Builder(appContext)
                            .addListener(object : Transformer.Listener {
                                override fun onCompleted(comp: Composition, exportResult: ExportResult) {
                                    if (cont.isActive) cont.resume(tempFile)
                                }

                                override fun onError(
                                    comp: Composition,
                                    exportResult: ExportResult,
                                    exportException: ExportException,
                                ) {
                                    tempFile.delete()
                                    if (cont.isActive) {
                                        cont.resumeWithException(
                                            IllegalStateException(
                                                exportException.message ?: "Could not trim this clip."
                                            )
                                        )
                                    }
                                }
                            })
                            .build()

                        cont.invokeOnCancellation {
                            mainHandler.post {
                                runCatching { transformer.cancel() }
                                tempFile.delete()
                            }
                        }
                        transformer.start(edited, tempFile.absolutePath)
                    } catch (e: Throwable) {
                        tempFile.delete()
                        if (cont.isActive) cont.resumeWithException(e)
                    }
                }
            }
        }

        val produced = transformResult.getOrElse { return Result.failure(it) }
        return withContext(Dispatchers.IO) {
            runCatching {
                val finalFile = if (replaceOriginal && outputExt == ext) {
                    val backup = File(parentDir, ".backup_${System.currentTimeMillis()}_${sourceFile.name}")
                    if (!sourceFile.renameTo(backup)) {
                        produced.delete()
                        throw IllegalStateException("Could not replace original clip file.")
                    }
                    if (!produced.renameTo(sourceFile)) {
                        backup.renameTo(sourceFile)
                        produced.delete()
                        throw IllegalStateException("Could not commit trimmed clip file.")
                    }
                    backup.delete()
                    sourceFile
                } else {
                    val stem = sourceFile.nameWithoutExtension
                    var candidate = File(parentDir, "${stem}_trimmed.$outputExt")
                    var suffix = 2
                    while (candidate.exists()) {
                        candidate = File(parentDir, "${stem}_trimmed_$suffix.$outputExt")
                        suffix++
                    }
                    if (!produced.renameTo(candidate)) {
                        produced.copyTo(candidate, overwrite = true)
                        produced.delete()
                    }
                    candidate
                }
                publishToGalleryMediaStore(finalFile, slotName)
                finalFile
            }
        }
    }

    private fun publishToGalleryMediaStore(file: File, slotName: String) {
        runCatching {
            val ext = file.extension.lowercase(Locale.US)
            val isAudio = ext == "mp3" || ext == "m4a"
            val relDir = AppLogic.publicRelativeFolderFor(ext, slotName)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                val resolver = appContext.contentResolver
                val collection = if (isAudio) {
                    MediaStore.Audio.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
                } else {
                    MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
                }
                val mime = when (ext) {
                    "mp3" -> "audio/mpeg"
                    "m4a" -> "audio/mp4"
                    else -> "video/mp4"
                }
                val values = ContentValues().apply {
                    put(MediaStore.MediaColumns.DISPLAY_NAME, file.name)
                    put(MediaStore.MediaColumns.MIME_TYPE, mime)
                    put(MediaStore.MediaColumns.RELATIVE_PATH, relDir)
                    put(MediaStore.MediaColumns.IS_PENDING, 1)
                }
                val uri = resolver.insert(collection, values)
                if (uri != null) {
                    resolver.openOutputStream(uri)?.use { out ->
                        file.inputStream().use { input -> input.copyTo(out) }
                    }
                    values.clear()
                    values.put(MediaStore.MediaColumns.IS_PENDING, 0)
                    resolver.update(uri, values, null, null)
                }
            } else {
                MediaScannerConnection.scanFile(appContext, arrayOf(file.absolutePath), null, null)
            }
        }
    }

    private fun scaleBitmapForCard(src: Bitmap): Bitmap {
        val maxW = 480
        if (src.width <= maxW) return src
        val ratio = maxW.toFloat() / src.width.toFloat()
        val h = (src.height * ratio).toInt().coerceAtLeast(1)
        return Bitmap.createScaledBitmap(src, maxW, h, true)
    }

    private fun formatSectionSec(sec: Double): String {
        val total = sec.toLong()
        val hrs = total / 3600L
        val mins = (total % 3600L) / 60L
        val rem = sec - (hrs * 3600L + mins * 60L)
        return String.format(Locale.US, "%02d:%02d:%05.2f", hrs, mins, rem)
    }
}
