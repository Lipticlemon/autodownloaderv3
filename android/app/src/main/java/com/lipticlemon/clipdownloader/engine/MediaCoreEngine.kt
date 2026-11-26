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
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import okhttp3.ConnectionSpec
import okhttp3.Cookie
import okhttp3.CookieJar
import okhttp3.HttpUrl
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import java.io.FileOutputStream
import java.net.URI
import java.util.Locale
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

enum class EngineErrorKind {
    STALE_OR_EXTRACTOR,
    FORMAT_UNAVAILABLE,
    NETWORK_TIMEOUT,
    TRIM_UNSUPPORTED,
    PRIVATE_OR_DELETED,
    RATE_LIMITED,
    STORAGE_FULL,
    DRM_PROTECTED,
    UNKNOWN,
}

/**
 * Pure JVM business logic matching Windows v2 (`v2/src/appLogic.ts` & `v2/src-tauri/src/engine.rs`)
 * plus production URL normalization, TikTok photo/video rewriting, and human-friendly error parsing
 * so every rule is deterministic and fully covered by JVM unit tests.
 */
object AppLogic {
    private val urlRegex = Regex("""https?://[^\s<>"'`]+""", RegexOption.IGNORE_CASE)
    private val reservedNames = setOf(
        "CON", "PRN", "AUX", "NUL",
        "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8", "COM9",
        "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
    )

    private val trackingParams = setOf(
        "_r", "_t", "is_from_webapp", "sender_device", "sender_web_id", "web_id",
        "share_app_id", "share_item_id", "share_link_id", "u_code", "checksum",
        "sec_uid", "sec_user_id", "social_sharing", "tt_from", "ug_btm",
        "igsh", "igshid", "img_index", "fbclid", "gclid", "si", "pp", "feature",
        "utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content",
        "ref_src", "ref_url",
    )

    private val shortRedirectHosts = setOf(
        "vt.tiktok.com",
        "vm.tiktok.com",
        "m.tiktok.com",
        "fb.watch",
        "pin.it",
        "t.co",
        "instagr.am",
        "bit.ly",
        "tinyurl.com",
        "rb.gy",
        "dai.ly",
    )

    private val tiktokPhotoRegex = Regex(
        """^https?://(?:www\.|m\.)?tiktok\.com/(?:@([^/]+)/)?photo/(\d+)""",
        RegexOption.IGNORE_CASE,
    )

    private val tiktokMobileVideoRegex = Regex(
        """^https?://m\.tiktok\.com/v/(\d+)(?:\.html)?""",
        RegexOption.IGNORE_CASE,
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

    /**
     * Canonicalizes social media URLs by stripping noisy share/tracking parameters
     * and normalizing mobile/embed-wrapper domains while preserving video identifiers.
     */
    fun normalizeDownloadUrl(raw: String): String {
        val trimmed = raw.trim()
        val uri = runCatching { URI(trimmed) }.getOrNull() ?: return trimmed
        val scheme = (uri.scheme ?: "https").lowercase(Locale.US)
        val rawHost = (uri.host ?: return trimmed).lowercase(Locale.US)

        // Normalize mobile TikTok /v/<id>.html links directly
        tiktokMobileVideoRegex.find(trimmed)?.let { m ->
            val id = m.groupValues[1]
            return "https://www.tiktok.com/@_/video/$id"
        }

        val normalizedHost = when (rawHost) {
            "vxtwitter.com", "fxtwitter.com", "fixupx.com", "mobile.twitter.com", "twitter.com" -> "x.com"
            "ddinstagram.com", "kkinstagram.com", "m.instagram.com" -> "www.instagram.com"
            "m.tiktok.com" -> "www.tiktok.com"
            else -> rawHost
        }

        val rawQuery = uri.rawQuery
        val filteredQuery = if (rawQuery.isNullOrBlank()) {
            null
        } else {
            val isYouTube = normalizedHost.contains("youtube.com") || normalizedHost == "youtu.be"
            val kept = rawQuery.split('&').filter { pair ->
                if (pair.isBlank()) return@filter false
                val key = pair.substringBefore('=').lowercase(Locale.US)
                if (key in trackingParams) return@filter false
                // Strip `s` and `t` tracking params on X/TikTok (keep `t` on YouTube!)
                if (!isYouTube && (key == "s" || key == "t")) return@filter false
                true
            }
            kept.takeIf { it.isNotEmpty() }?.joinToString("&")
        }

        val portPart = if (uri.port != -1 && !((scheme == "http" && uri.port == 80) || (scheme == "https" && uri.port == 443))) {
            ":${uri.port}"
        } else ""
        val pathPart = uri.rawPath.orEmpty()
        val queryPart = filteredQuery?.let { "?$it" } ?: ""
        return "$scheme://$normalizedHost$portPart$pathPart$queryPart"
    }

    fun isShortRedirectUrl(url: String): Boolean {
        val uri = runCatching { URI(url.trim()) }.getOrNull() ?: return false
        val host = (uri.host ?: "").lowercase(Locale.US)
        val path = (uri.path ?: "").lowercase(Locale.US)
        if (host in shortRedirectHosts) return true
        if ((host == "www.tiktok.com" || host == "tiktok.com") && path.startsWith("/t/")) return true
        if ((host == "www.facebook.com" || host == "m.facebook.com") && path.startsWith("/share/")) return true
        return false
    }

    fun extractTikTokPhotoToVideoUrl(url: String): String? {
        val match = tiktokPhotoRegex.find(url.trim()) ?: return null
        val user = match.groupValues[1].ifBlank { "_" }
        val id = match.groupValues[2]
        return "https://www.tiktok.com/@$user/video/$id"
    }

    fun isTikTokPhotoUrl(url: String): Boolean = tiktokPhotoRegex.containsMatchIn(url.trim())

    fun isTikTokUrl(url: String): Boolean {
        val host = runCatching { URI(url.trim()).host?.lowercase(Locale.US) }.getOrNull().orEmpty()
        return host == "tiktok.com" || host.endsWith(".tiktok.com")
    }

    fun isYouTubeUrl(url: String): Boolean {
        val host = runCatching { URI(url.trim()).host?.lowercase(Locale.US) }.getOrNull().orEmpty()
        return host == "youtu.be" || host == "youtube.com" || host.endsWith(".youtube.com")
    }

    fun classifyEngineError(rawError: String): EngineErrorKind {
        val lower = rawError.lowercase(Locale.US)
        return when {
            lower.contains("no space left on device") || lower.contains("enospc") -> EngineErrorKind.STORAGE_FULL
            lower.contains("drm") || lower.contains("widevine") || lower.contains("protected stream") -> EngineErrorKind.DRM_PROTECTED
            lower.contains("private video") ||
                lower.contains("video unavailable") ||
                lower.contains("has been removed") ||
                lower.contains("deleted") ||
                lower.contains("login required") ||
                lower.contains("members-only") ||
                lower.contains("account is private") -> EngineErrorKind.PRIVATE_OR_DELETED
            lower.contains("download-sections") || lower.contains("section") && lower.contains("not supported") -> EngineErrorKind.TRIM_UNSUPPORTED
            lower.contains("requested format is not available") ||
                lower.contains("no video formats found") ||
                lower.contains("remux") ||
                lower.contains("merger") -> EngineErrorKind.FORMAT_UNAVAILABLE
            lower.contains("timed out") ||
                lower.contains("connection reset") ||
                lower.contains("temporary failure in name resolution") ||
                lower.contains("unable to resolve host") ||
                lower.contains("no address associated") ||
                lower.contains("remote end closed connection") ||
                lower.contains("unexpected eof") -> EngineErrorKind.NETWORK_TIMEOUT
            lower.contains("http error 429") ||
                lower.contains("too many requests") ||
                lower.contains("sign in to confirm you're not a bot") ||
                lower.contains("confirm you’re not a bot") -> EngineErrorKind.RATE_LIMITED
            lower.contains("unsupported url") ||
                lower.contains("unable to extract") ||
                lower.contains("signature extraction") ||
                lower.contains("http error 403") ||
                lower.contains("http error 400") ||
                lower.contains("jsondecodeerror") ||
                lower.contains("extractor") ||
                lower.contains("older than 90 days") -> EngineErrorKind.STALE_OR_EXTRACTOR
            else -> EngineErrorKind.UNKNOWN
        }
    }

    /**
     * Converts verbose multi-line engine stderr (including update warnings and extractor chatter)
     * into a crisp, single-line, user-friendly explanation capped at 140 characters.
     */
    fun formatUserFacingEngineError(rawError: String, sourceUrl: String = ""): String {
        val sanitized = SecurityGuard.sanitizeEngineText(rawError)
        val meaningfulLines = sanitized
            .lines()
            .map { it.trim() }
            .filter { line ->
                if (line.isBlank()) return@filter false
                val l = line.lowercase(Locale.US)
                !l.startsWith("warning:") &&
                    !l.contains("older than 90 days") &&
                    !l.contains("strongly recommended to always use") &&
                    !l.contains("--update") &&
                    !l.contains("--no-update") &&
                    !l.contains("falling back on generic") &&
                    !l.startsWith("to suppress this warning")
            }

        val primaryError = meaningfulLines
            .lastOrNull { it.startsWith("ERROR:", ignoreCase = true) }
            ?.removePrefix("ERROR:")
            ?.removePrefix("error:")
            ?.trim()
            ?: meaningfulLines.lastOrNull()
            ?: sanitized.trim()

        val lower = primaryError.lowercase(Locale.US)
        val kind = classifyEngineError(primaryError.ifBlank { sanitized })

        return when {
            isTikTokPhotoUrl(sourceUrl) && (lower.contains("unsupported url") || lower.contains("no video")) ->
                "This TikTok link is a photo slideshow without a video stream. Try MP3 mode or a video post."
            kind == EngineErrorKind.STORAGE_FULL ->
                "Device storage is full. Free up space and try again."
            kind == EngineErrorKind.DRM_PROTECTED ->
                "This media is DRM-protected and cannot be downloaded."
            kind == EngineErrorKind.PRIVATE_OR_DELETED ->
                "This post is private, deleted, or requires login to view."
            kind == EngineErrorKind.RATE_LIMITED ->
                "Platform temporarily rate-limited requests. Wait a moment and tap Retry."
            kind == EngineErrorKind.NETWORK_TIMEOUT ->
                "Network connection dropped. Check your internet and tap Retry."
            kind == EngineErrorKind.FORMAT_UNAVAILABLE ->
                "Requested quality isn't available for this link. Try Best quality or MP3."
            lower.contains("unsupported url") ->
                "This link isn't a supported video post. Copy a direct video or reel link."
            lower.contains("http error 403") ->
                "Platform blocked this download. Media Core was refreshed — tap Retry."
            primaryError.isBlank() ->
                "Download failed. Check the link and try again."
            else -> {
                val singleLine = primaryError
                    .replace(Regex("""https?://\S+"""), "")
                    .replace(Regex("""\s+"""), " ")
                    .trim()
                    .trimEnd(':', ';', '-')
                if (singleLine.isBlank()) "Download failed. Check the link and try again."
                else if (singleLine.length > 140) singleLine.take(137).trimEnd() + "..."
                else singleLine
            }
        }
    }

    fun isNoisyWarningLine(rawLine: String): Boolean {
        val l = rawLine.trim().lowercase(Locale.US)
        return l.startsWith("warning:") ||
            l.contains("older than 90 days") ||
            l.contains("strongly recommended to always use") ||
            l.contains("--update") ||
            l.contains("--no-update") ||
            l.contains("to suppress this warning")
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
        val isImage = cleanExt == "jpg" || cleanExt == "jpeg" || cleanExt == "png" || cleanExt == "webp"
        val safeSlot = slotName.replace(Regex("""[^A-Za-z0-9 _-]"""), "").trim().ifBlank { "Default" }
        val rootDir = when {
            isAudio -> "Music"
            isImage -> "Pictures"
            else -> "Movies"
        }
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
    val summaryNote: String? = null,
)

data class MediaCoreUpdateOutcome(
    val updated: Boolean,
    val version: String,
    val channel: String,
)

private data class ExecutionProfile(
    val label: String,
    val targetUrl: String,
    val universalFormatFallback: Boolean = false,
    val forceIpv4: Boolean = false,
    val useYouTubeFallbackClients: Boolean = false,
    val includeDownloadSections: Boolean = true,
)

private data class TikTokDirectPayload(
    val title: String,
    val videoUrls: List<String>,
    val imageUrls: List<String>,
    val audioUrl: String?,
)

class MediaCoreEngine(context: Context) {
    private val appContext = context.applicationContext
    private val initialized = AtomicBoolean(false)
    private val ffmpegReady = AtomicBoolean(false)
    private val initLock = Any()
    private val updateMutex = Mutex()
    private val json = Json { ignoreUnknownKeys = true; isLenient = true }
    private val engineUpdateStampFile = File(File(appContext.filesDir, "clip_data"), "media_core_updated_ms.txt")

    private val redirectClient: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(8, TimeUnit.SECONDS)
        .readTimeout(10, TimeUnit.SECONDS)
        .followRedirects(false)
        .followSslRedirects(false)
        .connectionSpecs(listOf(ConnectionSpec.MODERN_TLS, ConnectionSpec.CLEARTEXT))
        .build()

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
            val msg = AppLogic.formatUserFacingEngineError(
                lastErr?.message ?: "Could not initialize Media Core runtime."
            )
            return Result.failure(IllegalStateException(msg.ifBlank { "Could not initialize Media Core runtime." }))
        }
    }

    fun installedEngineVersion(): String {
        return runCatching {
            ensureInitialized()
            YoutubeDL.getInstance().version(appContext)?.trim().orEmpty()
        }.getOrDefault("")
    }

    /**
     * Keeps the embedded Media Core extractors fresh automatically (throttled to once every 24h
     * unless `force = true`) so platforms like TikTok, YouTube, Instagram, and X never go stale.
     */
    suspend fun updateMediaCore(
        force: Boolean = false,
        preferNightly: Boolean = false,
        onLog: ((String) -> Unit)? = null,
    ): Result<MediaCoreUpdateOutcome> = withContext(Dispatchers.IO) {
        ensureInitialized().getOrElse { return@withContext Result.failure(it) }
        updateMutex.withLock {
            val nowMs = System.currentTimeMillis()
            val lastUpdatedMs = runCatching { engineUpdateStampFile.readText().trim().toLong() }.getOrDefault(0L)
            val isFresh = (nowMs - lastUpdatedMs) < ENGINE_UPDATE_INTERVAL_MS
            val currentVer = runCatching { YoutubeDL.getInstance().version(appContext).orEmpty() }.getOrDefault("")

            if (!force && isFresh && currentVer.isNotBlank()) {
                return@withLock Result.success(
                    MediaCoreUpdateOutcome(updated = false, version = currentVer, channel = "cached")
                )
            }

            val channels = if (preferNightly) {
                listOf("nightly" to YoutubeDL.UpdateChannel.NIGHTLY, "stable" to YoutubeDL.UpdateChannel.STABLE)
            } else {
                listOf("stable" to YoutubeDL.UpdateChannel.STABLE, "nightly" to YoutubeDL.UpdateChannel.NIGHTLY)
            }

            var lastFailure: Throwable? = null
            for ((channelName, channel) in channels) {
                val res = runCatching {
                    YoutubeDL.getInstance().updateYoutubeDL(appContext, channel)
                }
                if (res.isSuccess) {
                    val status = res.getOrNull()
                    val newVer = runCatching { YoutubeDL.getInstance().version(appContext).orEmpty() }.getOrDefault(currentVer)
                    runCatching {
                        engineUpdateStampFile.parentFile?.mkdirs()
                        engineUpdateStampFile.writeText(nowMs.toString())
                    }
                    val didUpdate = status == YoutubeDL.UpdateStatus.DONE
                    if (didUpdate) {
                        onLog?.invoke("Media Core updated to $newVer ($channelName).")
                    }
                    // If forced recovery ran STABLE and it was already up to date, try NIGHTLY next
                    if (force && !didUpdate && channelName == "stable" && channels.size > 1) {
                        continue
                    }
                    return@withLock Result.success(
                        MediaCoreUpdateOutcome(updated = didUpdate, version = newVer.ifBlank { "latest" }, channel = channelName)
                    )
                } else {
                    lastFailure = res.exceptionOrNull()
                }
            }

            Result.failure(
                IllegalStateException(
                    AppLogic.formatUserFacingEngineError(lastFailure?.message ?: "Could not refresh Media Core.")
                )
            )
        }
    }

    suspend fun ensureFreshEngineInBackground() {
        runCatching { updateMediaCore(force = false, preferNightly = false) }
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
        val validatedInputUrl = AppLogic.validateUrl(request.url).getOrElse {
            return@withContext Result.failure(it)
        }
        val customName = AppLogic.normalizeFileName(request.customName).getOrElse {
            return@withContext Result.failure(it)
        }
        val (trimStart, trimEnd) = AppLogic.validateTrimRange(request.trimStart, request.trimEnd).getOrElse {
            return@withContext Result.failure(it)
        }

        onProgress(
            DownloadProgress(
                jobId = jobId,
                stage = "Preparing",
                percent = 2f,
                detail = "Resolving link & initializing Media Core...",
                isActive = true,
            )
        )

        ensureInitialized().getOrElse {
            return@withContext Result.failure(it)
        }

        // Wait cleanly if a startup Media Core self-update is currently finishing
        if (updateMutex.isLocked) {
            onProgress(
                DownloadProgress(
                    jobId = jobId,
                    stage = "Updating Engine",
                    percent = 4f,
                    detail = "Finishing Media Core update...",
                    isActive = true,
                )
            )
            updateMutex.withLock { /* barrier */ }
        }

        // Resolve short links (vt.tiktok.com, vm.tiktok.com, fb.watch, t.co, etc.) with SSRF checks per hop
        val resolvedRawUrl = if (AppLogic.isShortRedirectUrl(validatedInputUrl)) {
            resolveShortUrlSafely(validatedInputUrl)
        } else {
            validatedInputUrl
        }
        val cleanUrl = AppLogic.normalizeDownloadUrl(resolvedRawUrl)
        val tikTokVideoVariant = AppLogic.extractTikTokPhotoToVideoUrl(cleanUrl)
        val primaryUrl = tikTokVideoVariant ?: cleanUrl

        if (cleanUrl != validatedInputUrl) {
            onLog("Normalized link for extraction.")
        }

        var outDir = File(request.outputDir)
        if ((!outDir.exists() && !outDir.mkdirs()) || !outDir.canWrite()) {
            val safeSlot = request.slotName.replace(Regex("""[^A-Za-z0-9 _-]"""), "").trim().ifBlank { "Default" }
            outDir = File(File(appContext.filesDir, "ClipDownloader"), safeSlot)
            if (!outDir.exists() && !outDir.mkdirs()) {
                return@withContext Result.failure(IllegalStateException("Could not create destination folder."))
            }
        }

        val beforeSnapshot = outDir.listFiles()?.associate { it.absolutePath to it.lastModified() }.orEmpty()
        val hasFfmpeg = ffmpegReady.get()
        val policy = SecurityGuard.activeRuntimePolicy()
        val maxFragments = (policy?.maxFragments ?: 4).coerceIn(1, 8)
        val needsTrim = trimStart != null || trimEnd != null

        onLog("Media Core started download task (${if (request.audioOnly) "MP3 Audio" else "MP4 Video"}). ")

        // Stage 1: Primary optimized run
        val primaryProfile = ExecutionProfile(
            label = "Primary",
            targetUrl = primaryUrl,
            universalFormatFallback = false,
            forceIpv4 = false,
            useYouTubeFallbackClients = false,
            includeDownloadSections = hasFfmpeg && needsTrim,
        )

        var lastRawError = ""
        var executedLocallyTrimmed = false
        var attemptResult = runSingleEngineAttempt(
            profile = primaryProfile,
            request = request,
            customName = customName,
            outDir = outDir,
            trimStart = trimStart,
            trimEnd = trimEnd,
            hasFfmpeg = hasFfmpeg,
            policy = policy,
            maxFragments = maxFragments,
            jobId = jobId,
            onProgress = onProgress,
            onLog = onLog,
        )

        // Stage 2: Intelligent automatic recovery (self-update extractors, relax format, IPv4, alternate client, or local trim)
        if (attemptResult.isFailure) {
            lastRawError = attemptResult.exceptionOrNull()?.message.orEmpty()
            val errorKind = AppLogic.classifyEngineError(lastRawError)
            onLog("Primary strategy hit ${errorKind.name.lowercase(Locale.US)}; running automatic recovery...")

            var didRefreshEngine = false
            val shouldAttemptRecovery = errorKind !in setOf(
                EngineErrorKind.STORAGE_FULL,
                EngineErrorKind.DRM_PROTECTED,
                EngineErrorKind.PRIVATE_OR_DELETED,
            )

            if (shouldAttemptRecovery) {
                if (errorKind == EngineErrorKind.STALE_OR_EXTRACTOR || errorKind == EngineErrorKind.RATE_LIMITED) {
                    onProgress(
                        DownloadProgress(
                            jobId = jobId,
                            stage = "Updating Engine",
                            percent = 6f,
                            detail = "Refreshing Media Core extractors...",
                            isActive = true,
                        )
                    )
                    val upd = updateMediaCore(force = true, preferNightly = false, onLog = onLog)
                    didRefreshEngine = upd.isSuccess
                }

                val recoveryUrl = if (tikTokVideoVariant != null && primaryUrl == tikTokVideoVariant) {
                    cleanUrl // Try original /photo/ URL on updated extractor if /video/ variant failed
                } else {
                    primaryUrl
                }

                val recoveryProfile = when (errorKind) {
                    EngineErrorKind.FORMAT_UNAVAILABLE -> ExecutionProfile(
                        label = "Universal Format Fallback",
                        targetUrl = recoveryUrl,
                        universalFormatFallback = true,
                        useYouTubeFallbackClients = AppLogic.isYouTubeUrl(recoveryUrl),
                        includeDownloadSections = false,
                    )
                    EngineErrorKind.NETWORK_TIMEOUT -> ExecutionProfile(
                        label = "IPv4 Network Fallback",
                        targetUrl = recoveryUrl,
                        forceIpv4 = true,
                        includeDownloadSections = hasFfmpeg && needsTrim,
                    )
                    EngineErrorKind.TRIM_UNSUPPORTED -> ExecutionProfile(
                        label = "Full Download + Local Hardware Trim",
                        targetUrl = recoveryUrl,
                        includeDownloadSections = false,
                    )
                    else -> ExecutionProfile(
                        label = if (didRefreshEngine) "Updated Engine Retry" else "Compatibility Fallback",
                        targetUrl = recoveryUrl,
                        universalFormatFallback = true,
                        forceIpv4 = false,
                        useYouTubeFallbackClients = AppLogic.isYouTubeUrl(recoveryUrl),
                        includeDownloadSections = false,
                    )
                }

                onProgress(
                    DownloadProgress(
                        jobId = jobId,
                        stage = "Retrying",
                        percent = 8f,
                        detail = "Trying ${recoveryProfile.label.lowercase(Locale.US)}...",
                        isActive = true,
                    )
                )

                attemptResult = runSingleEngineAttempt(
                    profile = recoveryProfile,
                    request = request,
                    customName = customName,
                    outDir = outDir,
                    trimStart = trimStart,
                    trimEnd = trimEnd,
                    hasFfmpeg = hasFfmpeg,
                    policy = policy,
                    maxFragments = if (recoveryProfile.forceIpv4) 2 else maxFragments,
                    jobId = jobId,
                    onProgress = onProgress,
                    onLog = onLog,
                )

                if (attemptResult.isSuccess && needsTrim && !recoveryProfile.includeDownloadSections) {
                    executedLocallyTrimmed = true
                } else if (attemptResult.isFailure) {
                    lastRawError = attemptResult.exceptionOrNull()?.message.orEmpty()
                }
            }
        }

        // Stage 3: Native TikTok Direct Video / Photo-Slideshow Fallback (solves TikTok /photo/<id> & strict TikTok links!)
        if (attemptResult.isFailure && AppLogic.isTikTokUrl(cleanUrl)) {
            onProgress(
                DownloadProgress(
                    jobId = jobId,
                    stage = "Extracting",
                    percent = 12f,
                    detail = "Using direct TikTok media extractor...",
                    isActive = true,
                )
            )
            val directRes = tryDirectTikTokFallback(
                url = cleanUrl,
                request = request,
                customName = customName,
                outDir = outDir,
                jobId = jobId,
                onProgress = onProgress,
                onLog = onLog,
            )
            if (directRes.isSuccess) {
                return@withContext directRes
            }
        }

        if (attemptResult.isFailure) {
            val friendly = AppLogic.formatUserFacingEngineError(lastRawError, cleanUrl)
            onLog("Failed: $friendly")
            return@withContext Result.failure(IllegalStateException(friendly))
        }

        // Collect newly created media files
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

        var targetFiles = if (createdOrUpdated.isNotEmpty()) {
            createdOrUpdated
        } else {
            afterFiles.sortedByDescending { it.lastModified() }.take(1)
        }

        if (targetFiles.isEmpty()) {
            return@withContext Result.failure(
                IllegalStateException("Download finished but no playable file was written to storage.")
            )
        }

        // If remote section trimming wasn't used during fallback, apply hardware-accelerated local Media3 trim
        if (executedLocallyTrimmed && needsTrim) {
            val primary = targetFiles.first()
            val probedPre = probeMediaFile(primary)
            val startSec = trimStart ?: 0.0
            val endSec = trimEnd ?: (probedPre.durationSeconds?.toDouble() ?: (startSec + 60.0))
            if (endSec > startSec + 0.25) {
                onProgress(
                    DownloadProgress(
                        jobId = jobId,
                        stage = "Trimming",
                        percent = 95f,
                        detail = "Applying hardware trim...",
                        isActive = true,
                    )
                )
                val trimmed = trimLibraryMedia(
                    sourceFile = primary,
                    startSeconds = startSec,
                    endSeconds = endSec,
                    replaceOriginal = true,
                    slotName = request.slotName,
                )
                trimmed.onSuccess { trimmedFile ->
                    targetFiles = listOf(trimmedFile) + targetFiles.drop(1)
                }
            }
        }

        // Export to Android MediaStore Gallery so users can view clips in Photos/Gallery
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

    private fun runSingleEngineAttempt(
        profile: ExecutionProfile,
        request: DownloadRequest,
        customName: String,
        outDir: File,
        trimStart: Double?,
        trimEnd: Double?,
        hasFfmpeg: Boolean,
        policy: RuntimePolicy?,
        maxFragments: Int,
        jobId: String,
        onProgress: (DownloadProgress) -> Unit,
        onLog: (String) -> Unit,
    ): Result<Unit> {
        val template = if (customName.isNotEmpty()) {
            File(outDir, "$customName.%(ext)s").absolutePath
        } else {
            File(outDir, "%(title).80B.%(ext)s").absolutePath
        }

        val coreRequest = YoutubeDLRequest(profile.targetUrl).apply {
            addOption("-o", template)
            addOption("--no-update")
            addOption("--ignore-config")
            addOption("--no-mtime")
            addOption("--restrict-filenames")
            addOption("--geo-bypass")
            addOption("--newline")
            addOption("--socket-timeout", if (profile.forceIpv4) "40" else "30")
            addOption("--retries", "10")
            addOption("--fragment-retries", "10")
            addOption("--extractor-retries", "5")
            addOption("--file-access-retries", "5")
            addOption("--http-chunk-size", "10M")
            addOption("--retry-sleep", "1")
            addOption("-N", maxFragments.toString())

            if (profile.forceIpv4) {
                addOption("--force-ipv4")
            }
            if (!request.playlist) {
                addOption("--no-playlist")
            }

            // Platform-tuned extractor arguments for maximum mobile & long-format reliability
            if (AppLogic.isYouTubeUrl(profile.targetUrl)) {
                val clients = if (profile.useYouTubeFallbackClients) {
                    "youtube:player_client=tv_embedded,mweb,web_safari,ios,android_vr"
                } else {
                    "youtube:player_client=android_vr,android,ios,web"
                }
                addOption("--extractor-args", clients)
            }

            if (request.audioOnly) {
                if (hasFfmpeg) {
                    addOption("-x")
                    addOption("--audio-format", "mp3")
                    addOption("--audio-quality", "0")
                    if (!profile.universalFormatFallback) {
                        addOption("--add-metadata")
                    }
                } else {
                    addOption("-f", "bestaudio[ext=m4a]/bestaudio/best")
                }
            } else {
                val selector = if (profile.universalFormatFallback) {
                    when (request.quality) {
                        1 -> "best[height<=1080][ext=mp4]/bestvideo[height<=1080]+bestaudio/best[height<=1080]/best"
                        2 -> "best[height<=720][ext=mp4]/bestvideo[height<=720]+bestaudio/best[height<=720]/best"
                        else -> "best[ext=mp4]/bestvideo+bestaudio/best"
                    }
                } else {
                    AppLogic.buildVideoFormatSelector(
                        quality = request.quality,
                        h264Compat = request.h264Compat,
                        policy = policy,
                        hasFfmpeg = hasFfmpeg,
                    )
                }
                addOption("-f", selector)
                if (hasFfmpeg) {
                    addOption("--merge-output-format", "mp4")
                    if (request.h264Compat && !profile.universalFormatFallback) {
                        addOption("--remux-video", "mp4")
                    }
                }
            }

            if (profile.includeDownloadSections && hasFfmpeg && (trimStart != null || trimEnd != null)) {
                val startStr = trimStart?.let { formatSectionSec(it) } ?: "0"
                val endStr = trimEnd?.let { formatSectionSec(it) } ?: "inf"
                addOption("--download-sections", "*$startStr-$endStr")
                addOption("--force-keyframes-at-cuts")
            }
        }

        val execResult = runCatching {
            YoutubeDL.getInstance().execute(coreRequest, jobId) { progress, etaSeconds, rawLine ->
                runCatching {
                    val safeLine = SecurityGuard.sanitizeEngineText(rawLine.orEmpty())
                    val noisyWarning = AppLogic.isNoisyWarningLine(safeLine)
                    if (safeLine.isNotBlank() && !noisyWarning) {
                        onLog(safeLine)
                    }
                    val pct = if (progress.isFinite() && progress >= 0f) progress.coerceIn(0f, 99f) else 15f
                    val stage = when {
                        safeLine.contains("merger", ignoreCase = true) || safeLine.contains("mux", ignoreCase = true) -> "Processing"
                        safeLine.contains("extract", ignoreCase = true) -> "Extracting audio"
                        pct > 0f -> "Downloading"
                        else -> "Connecting"
                    }
                    val cleanDetail = when {
                        etaSeconds > 0L -> "ETA ${AppLogic.formatDuration(etaSeconds)}"
                        noisyWarning || safeLine.isBlank() -> "Downloading media..."
                        else -> safeLine.take(72)
                    }
                    onProgress(
                        DownloadProgress(
                            jobId = jobId,
                            stage = stage,
                            percent = pct,
                            detail = cleanDetail,
                            isActive = true,
                        )
                    )
                }
            }
        }

        return execResult.map { Unit }
    }

    /**
     * Resolves short links (vt.tiktok.com, vm.tiktok.com, tiktok.com/t/, fb.watch, etc.)
     * safely hop-by-hop with strict SSRF validation on every redirect location.
     */
    private fun resolveShortUrlSafely(initialUrl: String): String {
        var current = initialUrl
        repeat(6) {
            val req = Request.Builder()
                .url(current)
                .get()
                .header("User-Agent", MOBILE_BROWSER_UA)
                .header("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8")
                .build()
            val next = runCatching {
                redirectClient.newCall(req).execute().use { resp ->
                    if (resp.code in 300..399) {
                        val loc = resp.header("Location")?.trim()
                        if (!loc.isNullOrBlank()) {
                            runCatching { URI(current).resolve(loc).toString() }.getOrNull()
                        } else null
                    } else null
                }
            }.getOrNull() ?: return current

            if (AppLogic.validateUrl(next).isFailure) return current
            current = next
        }
        return current
    }

    /**
     * Direct TikTok HTML hydration extractor fallback for TikTok `/photo/<id>` slideshows
     * and tricky TikTok links that yt-dlp's standard extractor rejects.
     * - If the post has a direct MP4 stream, downloads it cleanly.
     * - If the post is a photo slideshow, saves all high-res images to Gallery (`Pictures/ClipDownloader/<slot>`)
     *   AND saves the slideshow's soundtrack to the Library so the user gets their full media!
     */
    private fun tryDirectTikTokFallback(
        url: String,
        request: DownloadRequest,
        customName: String,
        outDir: File,
        jobId: String,
        onProgress: (DownloadProgress) -> Unit,
        onLog: (String) -> Unit,
    ): Result<DownloadExecutionResult> {
        val cookieStore = HashMap<String, List<Cookie>>()
        val tiktokClient = OkHttpClient.Builder()
            .connectTimeout(12, TimeUnit.SECONDS)
            .readTimeout(25, TimeUnit.SECONDS)
            .followRedirects(true)
            .followSslRedirects(true)
            .cookieJar(object : CookieJar {
                override fun saveFromResponse(httpUrl: HttpUrl, cookies: List<Cookie>) {
                    cookieStore[httpUrl.host] = cookies
                }
                override fun loadForRequest(httpUrl: HttpUrl): List<Cookie> {
                    return cookieStore[httpUrl.host].orEmpty()
                }
            })
            .build()

        val pageReq = Request.Builder()
            .url(url)
            .header("User-Agent", DESKTOP_BROWSER_UA)
            .header("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8")
            .header("Accept-Language", "en-US,en;q=0.9")
            .build()

        val html = runCatching {
            tiktokClient.newCall(pageReq).execute().use { resp ->
                if (!resp.isSuccessful) return@use null
                resp.body?.string()
            }
        }.getOrNull() ?: return Result.failure(IllegalStateException("Could not load TikTok post."))

        val payload = parseTikTokUniversalData(html)
            ?: return Result.failure(IllegalStateException("Could not extract TikTok post metadata."))

        val baseStem = customName.ifBlank {
            AppLogic.normalizeFileName(payload.title).getOrNull().orEmpty()
                .ifBlank { "TikTok_${System.currentTimeMillis() / 1000L}" }
        }

        // Case 1: Direct MP4 stream available (and user wants video)
        if (!request.audioOnly && payload.videoUrls.isNotEmpty()) {
            for (videoUrl in payload.videoUrls) {
                if (AppLogic.validateUrl(videoUrl).isFailure) continue
                val dest = uniqueFile(outDir, baseStem, "mp4")
                val ok = downloadBinaryStream(
                    client = tiktokClient,
                    url = videoUrl,
                    referer = "https://www.tiktok.com/",
                    dest = dest,
                    jobId = jobId,
                    onProgress = onProgress,
                )
                if (ok && dest.length() > 4096L) {
                    publishToGalleryMediaStore(dest, request.slotName)
                    val probed = probeMediaFile(dest)
                    onProgress(
                        DownloadProgress(
                            jobId = jobId,
                            stage = "Completed",
                            percent = 100f,
                            detail = dest.name,
                            isActive = false,
                        )
                    )
                    onLog("Saved ${dest.name} (${AppLogic.formatBytes(dest.length())}).")
                    return Result.success(DownloadExecutionResult(files = listOf(dest), primaryFile = dest, probed = probed))
                } else {
                    dest.delete()
                }
            }
        }

        // Case 2: TikTok Photo Slideshow (save all high-res slides to Gallery + save soundtrack to Library)
        var savedPhotoCount = 0
        if (payload.imageUrls.isNotEmpty()) {
            val total = payload.imageUrls.size
            payload.imageUrls.forEachIndexed { idx, imgUrl ->
                if (AppLogic.validateUrl(imgUrl).isFailure) return@forEachIndexed
                val pct = 20f + ((idx + 1).toFloat() / total.toFloat()) * 55f
                onProgress(
                    DownloadProgress(
                        jobId = jobId,
                        stage = "Saving Slides",
                        percent = pct,
                        detail = "Saving photo ${idx + 1} of $total to Gallery...",
                        isActive = true,
                    )
                )
                val tmpImg = File(appContext.cacheDir, "tt_slide_${System.currentTimeMillis()}_$idx.jpg")
                val ok = downloadBinaryStream(
                    client = tiktokClient,
                    url = imgUrl,
                    referer = "https://www.tiktok.com/",
                    dest = tmpImg,
                    jobId = jobId,
                    onProgress = null,
                )
                if (ok && tmpImg.length() > 1024L) {
                    val galleryName = "${baseStem}_slide_${idx + 1}.jpg"
                    val namedCopy = File(appContext.cacheDir, galleryName)
                    if (tmpImg.renameTo(namedCopy)) {
                        publishImageToGalleryMediaStore(namedCopy, request.slotName)
                        namedCopy.delete()
                    } else {
                        publishImageToGalleryMediaStore(tmpImg, request.slotName)
                        tmpImg.delete()
                    }
                    savedPhotoCount++
                } else {
                    tmpImg.delete()
                }
            }
        }

        val audioUrl = payload.audioUrl
        if (!audioUrl.isNullOrBlank() && AppLogic.validateUrl(audioUrl).isSuccess) {
            val audioDest = uniqueFile(outDir, baseStem, "mp3")
            val audioOk = downloadBinaryStream(
                client = tiktokClient,
                url = audioUrl,
                referer = "https://www.tiktok.com/",
                dest = audioDest,
                jobId = jobId,
                onProgress = onProgress,
            )
            if (audioOk && audioDest.length() > 2048L) {
                publishToGalleryMediaStore(audioDest, request.slotName)
                val probed = probeMediaFile(audioDest)
                val summary = if (savedPhotoCount > 0) {
                    "Saved $savedPhotoCount slideshow photo${if (savedPhotoCount == 1) "" else "s"} to Gallery + soundtrack (${audioDest.name})"
                } else {
                    "Saved ${audioDest.name}"
                }
                onProgress(
                    DownloadProgress(
                        jobId = jobId,
                        stage = "Completed",
                        percent = 100f,
                        detail = summary,
                        isActive = false,
                    )
                )
                onLog(summary)
                return Result.success(
                    DownloadExecutionResult(
                        files = listOf(audioDest),
                        primaryFile = audioDest,
                        probed = probed,
                        summaryNote = summary,
                    )
                )
            } else {
                audioDest.delete()
            }
        }

        return Result.failure(
            IllegalStateException("This TikTok post could not be downloaded directly. Try a public video link.")
        )
    }

    private fun parseTikTokUniversalData(html: String): TikTokDirectPayload? {
        val marker = "id=\"__UNIVERSAL_DATA_FOR_REHYDRATION__\""
        val idx = html.indexOf(marker)
        if (idx < 0) return null
        val startTagEnd = html.indexOf('>', idx)
        if (startTagEnd < 0) return null
        val closeTag = html.indexOf("</script>", startTagEnd)
        if (closeTag < 0) return null
        val rawJson = html.substring(startTagEnd + 1, closeTag).trim()
        val root = runCatching { json.parseToJsonElement(rawJson) as? JsonObject }.getOrNull() ?: return null
        val defaultScope = root["__DEFAULT_SCOPE__"] as? JsonObject ?: return null
        val detail = defaultScope["webapp.video-detail"] as? JsonObject
            ?: defaultScope["webapp.reflow.video.detail"] as? JsonObject
            ?: return null
        val itemInfo = detail["itemInfo"] as? JsonObject ?: return null
        val itemStruct = itemInfo["itemStruct"] as? JsonObject ?: return null

        val desc = (itemStruct["desc"] as? JsonPrimitive)?.contentOrNull?.trim().orEmpty()
        val author = ((itemStruct["author"] as? JsonObject)?.get("uniqueId") as? JsonPrimitive)?.contentOrNull?.trim().orEmpty()
        val title = desc.ifBlank { if (author.isNotBlank()) "tiktok_$author" else "TikTok_Clip" }.take(80)

        val videoUrls = LinkedHashSet<String>()
        val videoObj = itemStruct["video"] as? JsonObject
        if (videoObj != null) {
            listOf("downloadAddr", "playAddr").forEach { field ->
                val v = (videoObj[field] as? JsonPrimitive)?.contentOrNull?.trim()
                if (!v.isNullOrBlank() && v.startsWith("http")) videoUrls.add(v)
            }
            val bitrateInfo = videoObj["bitrateInfo"] as? JsonArray
            bitrateInfo?.forEach { entry ->
                val playAddr = (entry as? JsonObject)?.get("PlayAddr") as? JsonObject
                val urlList = playAddr?.get("UrlList") as? JsonArray
                urlList?.forEach { u ->
                    val s = (u as? JsonPrimitive)?.contentOrNull?.trim()
                    if (!s.isNullOrBlank() && s.startsWith("http")) videoUrls.add(s)
                }
            }
        }

        val imageUrls = ArrayList<String>()
        val imagePost = itemStruct["imagePost"] as? JsonObject
        val imagesArr = imagePost?.get("images") as? JsonArray
        imagesArr?.forEach { entry ->
            val imgObj = (entry as? JsonObject)?.get("imageURL") as? JsonObject
            val urlList = imgObj?.get("urlList") as? JsonArray
            val first = urlList?.firstNotNullOfOrNull { (it as? JsonPrimitive)?.contentOrNull?.takeIf { s -> s.startsWith("http") } }
            if (first != null) imageUrls.add(first)
        }

        val musicObj = itemStruct["music"] as? JsonObject
        val audioUrl = (musicObj?.get("playUrl") as? JsonPrimitive)?.contentOrNull?.trim()?.takeIf { it.startsWith("http") }

        if (videoUrls.isEmpty() && imageUrls.isEmpty() && audioUrl == null) return null
        return TikTokDirectPayload(
            title = title,
            videoUrls = videoUrls.toList(),
            imageUrls = imageUrls,
            audioUrl = audioUrl,
        )
    }

    private fun downloadBinaryStream(
        client: OkHttpClient,
        url: String,
        referer: String,
        dest: File,
        jobId: String,
        onProgress: ((DownloadProgress) -> Unit)?,
    ): Boolean {
        return runCatching {
            val req = Request.Builder()
                .url(url)
                .header("User-Agent", DESKTOP_BROWSER_UA)
                .header("Referer", referer)
                .build()
            client.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) return false
                val body = resp.body ?: return false
                val total = body.contentLength()
                dest.parentFile?.mkdirs()
                body.byteStream().use { input ->
                    FileOutputStream(dest).use { output ->
                        val buf = ByteArray(32_768)
                        var downloaded = 0L
                        var lastEmit = 0L
                        while (true) {
                            val read = input.read(buf)
                            if (read <= 0) break
                            output.write(buf, 0, read)
                            downloaded += read
                            val now = System.currentTimeMillis()
                            if (onProgress != null && now - lastEmit > 150L) {
                                lastEmit = now
                                val pct = if (total > 0L) ((downloaded.toFloat() / total.toFloat()) * 95f).coerceIn(10f, 95f) else 50f
                                onProgress(
                                    DownloadProgress(
                                        jobId = jobId,
                                        stage = "Downloading",
                                        percent = pct,
                                        detail = AppLogic.formatBytes(downloaded),
                                        isActive = true,
                                    )
                                )
                            }
                        }
                    }
                }
                true
            }
        }.getOrDefault(false)
    }

    private fun uniqueFile(dir: File, stem: String, ext: String): File {
        var candidate = File(dir, "$stem.$ext")
        var idx = 2
        while (candidate.exists()) {
            candidate = File(dir, "${stem}_$idx.$ext")
            idx++
        }
        return candidate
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

    private fun publishImageToGalleryMediaStore(file: File, slotName: String) {
        runCatching {
            val relDir = AppLogic.publicRelativeFolderFor("jpg", slotName)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                val resolver = appContext.contentResolver
                val collection = MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
                val values = ContentValues().apply {
                    put(MediaStore.MediaColumns.DISPLAY_NAME, file.name)
                    put(MediaStore.MediaColumns.MIME_TYPE, "image/jpeg")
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

    companion object {
        private const val ENGINE_UPDATE_INTERVAL_MS = 24L * 60L * 60L * 1000L
        private const val MOBILE_BROWSER_UA =
            "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36"
        private const val DESKTOP_BROWSER_UA =
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    }
}
