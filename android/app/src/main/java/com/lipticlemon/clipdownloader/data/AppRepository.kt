package com.lipticlemon.clipdownloader.data

import android.content.Context
import android.os.Environment
import com.lipticlemon.clipdownloader.engine.AppLogic
import com.lipticlemon.clipdownloader.engine.MediaCoreEngine
import com.lipticlemon.clipdownloader.model.AppSettings
import com.lipticlemon.clipdownloader.model.CloudPreferences
import com.lipticlemon.clipdownloader.model.HistoryEntry
import com.lipticlemon.clipdownloader.model.LibraryVideo
import com.lipticlemon.clipdownloader.model.PendingDownloadSync
import com.lipticlemon.clipdownloader.model.UpdateCleanupReport
import com.lipticlemon.clipdownloader.network.LicensingApiClient
import com.lipticlemon.clipdownloader.security.SecurityGuard
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.UUID

class AppRepository(
    context: Context,
    private val mediaCore: MediaCoreEngine,
    private val api: LicensingApiClient,
) {
    private val appContext = context.applicationContext
    private val json = Json {
        ignoreUnknownKeys = true
        prettyPrint = true
        encodeDefaults = true
    }
    private val ioMutex = Mutex()
    private val pendingMutex = Mutex()

    private val dataDir: File = File(appContext.filesDir, "clip_data").apply { mkdirs() }
    private val settingsFile: File = File(dataDir, "settings.json")
    private val historyFile: File = File(dataDir, "history.json")
    private val pendingFile: File = File(dataDir, "pending-downloads.json")

    private val defaultBaseDir: File
        get() {
            val base = appContext.getExternalFilesDir(Environment.DIRECTORY_MOVIES) ?: appContext.filesDir
            return File(base, "ClipDownloader").apply { mkdirs() }
        }

    fun defaultFolderPaths(): List<String> {
        val base = defaultBaseDir
        val names = listOf("Default", "Folder 2", "Folder 3", "Folder 4", "Folder 5")
        return names.map { slot ->
            File(base, slot).apply { mkdirs() }.absolutePath
        }
    }

    suspend fun loadSettings(): AppSettings = ioMutex.withLock {
        withContext(Dispatchers.IO) {
            val defaults = defaultFolderPaths()
            val loaded = if (settingsFile.exists()) {
                runCatching { json.decodeFromString<AppSettings>(settingsFile.readText()) }.getOrNull()
            } else null

            if (loaded == null) {
                val fresh = AppSettings(folderPaths = defaults)
                writeAtomic(settingsFile, json.encodeToString(fresh))
                fresh
            } else {
                val paths = (0 until 5).map { idx ->
                    loaded.folderPaths.getOrNull(idx)?.takeIf { it.isNotBlank() } ?: defaults[idx]
                }
                val names = (0 until 5).map { idx ->
                    loaded.folderNames.getOrNull(idx)?.takeIf { it.isNotBlank() }
                        ?: if (idx == 0) "Default" else "Folder ${idx + 1}"
                }
                paths.forEach { File(it).mkdirs() }
                loaded.copy(
                    folderPaths = paths,
                    folderNames = names,
                    activeSlot = loaded.activeSlot.coerceIn(0, 4),
                    quality = loaded.quality.coerceIn(0, 2),
                )
            }
        }
    }

    suspend fun saveSettings(settings: AppSettings) = ioMutex.withLock {
        withContext(Dispatchers.IO) {
            settings.folderPaths.forEach { path ->
                if (path.isNotBlank()) File(path).mkdirs()
            }
            writeAtomic(settingsFile, json.encodeToString(settings))
        }
    }

    suspend fun loadHistory(): List<HistoryEntry> = ioMutex.withLock {
        withContext(Dispatchers.IO) {
            if (!historyFile.exists()) return@withContext emptyList()
            runCatching { json.decodeFromString<List<HistoryEntry>>(historyFile.readText()) }
                .getOrDefault(emptyList())
        }
    }

    suspend fun saveHistory(entries: List<HistoryEntry>) = ioMutex.withLock {
        withContext(Dispatchers.IO) {
            writeAtomic(historyFile, json.encodeToString(entries.take(250)))
        }
    }

    suspend fun appendHistory(entry: HistoryEntry): List<HistoryEntry> {
        val current = loadHistory().filterNot { it.filePath == entry.filePath }
        val updated = listOf(entry) + current
        saveHistory(updated)
        return updated
    }

    /**
     * Automatically reconciles all 5 configured Folder Slots with real files on disk,
     * removing deleted files from Library & History and probing metadata/thumbnails.
     */
    suspend fun syncLibraryWithDisk(settings: AppSettings): Pair<List<LibraryVideo>, List<HistoryEntry>> =
        withContext(Dispatchers.IO) {
            val existingHistory = loadHistory()
            val historyByPath = existingHistory.associateBy { it.filePath }
            val mediaExtensions = setOf("mp4", "mp3", "m4a", "mkv", "webm", "mov")

            val discovered = mutableListOf<LibraryVideo>()
            val seenPaths = HashSet<String>()

            settings.folderPaths.forEachIndexed { slotIdx, folderPath ->
                val slotName = settings.folderNames.getOrElse(slotIdx) { "Folder ${slotIdx + 1}" }
                val safeSlot = slotName.replace(Regex("""[^A-Za-z0-9 _-]"""), "").trim().ifBlank { "Default" }
                val candidateDirs = listOf(
                    File(folderPath),
                    File(File(appContext.filesDir, "ClipDownloader"), safeSlot),
                ).distinctBy { it.absolutePath }

                candidateDirs.forEach { dir ->
                    if (!dir.exists() || !dir.isDirectory) return@forEach
                    dir.listFiles()?.forEach { file ->
                        if (!file.isFile) return@forEach
                        val ext = file.extension.lowercase(Locale.US)
                        if (ext !in mediaExtensions || file.name.startsWith(".")) return@forEach
                        val absPath = file.absolutePath
                        if (!seenPaths.add(absPath)) return@forEach

                    val hist = historyByPath[absPath]
                    val format = if (ext == "mp3" || ext == "m4a") "MP3" else "MP4"
                    val needProbe = hist == null || hist.durationSeconds == null || (format == "MP4" && hist.thumbnailPath.isNullOrBlank())
                    val probed = if (needProbe) mediaCore.probeMediaFile(file) else null

                    val width = probed?.width ?: hist?.width
                    val height = probed?.height ?: hist?.height
                    val duration = probed?.durationSeconds ?: hist?.durationSeconds
                    val bitrate = probed?.bitrateKbps ?: hist?.bitrateKbps
                    val thumb = probed?.thumbnailPath ?: hist?.thumbnailPath?.takeIf { File(it).exists() }
                    val quality = hist?.quality?.takeIf { it.isNotBlank() && it != "Unknown" }
                        ?: AppLogic.inferQualityLabel(width, height, format)

                    discovered.add(
                        LibraryVideo(
                            id = SecurityGuard.sha256Hex(absPath).take(16),
                            fileName = file.name,
                            title = hist?.title?.takeIf { it.isNotBlank() } ?: file.nameWithoutExtension,
                            filePath = absPath,
                            folder = dir.absolutePath,
                            slotName = slotName,
                            slotIndex = slotIdx,
                            format = format,
                            quality = quality,
                            fileSize = file.length(),
                            modifiedAt = file.lastModified(),
                            url = hist?.url.orEmpty(),
                            durationSeconds = duration,
                            width = width,
                            height = height,
                            videoCodec = probed?.videoCodec ?: hist?.videoCodec,
                            audioCodec = probed?.audioCodec ?: hist?.audioCodec,
                            bitrateKbps = bitrate,
                            thumbnailPath = thumb,
                        )
                    )
                    }
                }
            }

            // Reconcile history: drop entries whose files were deleted from storage
            val cleanedHistory = existingHistory.filter { File(it.filePath).exists() }
            if (cleanedHistory.size != existingHistory.size) {
                saveHistory(cleanedHistory)
            }

            discovered.sortedByDescending { it.modifiedAt } to cleanedHistory
        }

    suspend fun deleteLibraryFile(filePath: String): Result<Unit> = withContext(Dispatchers.IO) {
        runCatching {
            val target = File(filePath)
            if (target.exists() && !target.delete()) {
                throw IllegalStateException("Could not delete file from storage.")
            }
            val cleaned = loadHistory().filterNot { it.filePath == filePath }
            saveHistory(cleaned)
        }
    }

    suspend fun enqueueLicensedDownload(clipCount: Int) {
        val (key, _) = SecurityGuard.currentCredentials() ?: return
        val keyHash = SecurityGuard.hashLicenseKey(key)
        val delta = clipCount.coerceAtLeast(1)
        pendingMutex.withLock {
            withContext(Dispatchers.IO) {
                val existing = readPendingSync()
                val next = if (existing != null && existing.keyHash == keyHash) {
                    existing.copy(count = (existing.count + delta).coerceAtMost(500))
                } else {
                    PendingDownloadSync(keyHash = keyHash, count = delta)
                }
                writeAtomic(pendingFile, json.encodeToString(next))
            }
        }
        flushPendingLicensedDownloads()
    }

    suspend fun flushPendingLicensedDownloads() {
        val (key, _) = SecurityGuard.currentCredentials() ?: return
        val keyHash = SecurityGuard.hashLicenseKey(key)
        pendingMutex.withLock {
            val current = withContext(Dispatchers.IO) { readPendingSync() } ?: return
            if (current.keyHash != keyHash || current.count <= 0) return
            val batch = current.count.coerceIn(1, 50)
            val result = api.reportLicensedDownload(batch)
            if (result.isSuccess) {
                withContext(Dispatchers.IO) {
                    val remaining = (current.count - batch).coerceAtLeast(0)
                    if (remaining == 0) {
                        pendingFile.delete()
                    } else {
                        writeAtomic(pendingFile, json.encodeToString(current.copy(count = remaining)))
                    }
                }
            }
        }
    }

    suspend fun syncCloudPreferences(settings: AppSettings, writeLocal: Boolean): Result<AppSettings> {
        val local = CloudPreferences(
            revision = settings.cloudRevision,
            quality = settings.quality,
            names = settings.folderNames,
        )
        val synced = api.syncPreferences(local, writeLocal).getOrElse { return Result.failure(it) }
        val mergedNames = (0 until 5).map { idx ->
            synced.names.getOrNull(idx)?.takeIf { it.isNotBlank() }
                ?: settings.folderNames.getOrElse(idx) { if (idx == 0) "Default" else "Folder ${idx + 1}" }
        }
        val updated = settings.copy(
            cloudRevision = synced.revision,
            quality = synced.quality.coerceIn(0, 2),
            folderNames = mergedNames,
        )
        saveSettings(updated)
        return Result.success(updated)
    }

    /**
     * Automatically deletes old downloaded APK update installers, temporary trim leftovers,
     * and stale caches across internal & external dirs during installation, updates, and startup.
     */
    suspend fun cleanupOldUpdateFiles(): UpdateCleanupReport = withContext(Dispatchers.IO) {
        var removed = 0
        var freed = 0L

        val versionMarker = File(dataDir, "installed-version.txt")
        val previousMarker = runCatching { versionMarker.readText().trim() }.getOrDefault("")
        val currentMarker = "${com.lipticlemon.clipdownloader.BuildConfig.APP_VERSION_NAME}#${com.lipticlemon.clipdownloader.BuildConfig.VERSION_CODE}"
        val versionChanged = previousMarker.isNotEmpty() && previousMarker != currentMarker

        val updateDirs = listOfNotNull(
            File(appContext.cacheDir, "updates"),
            File(appContext.filesDir, "updates"),
            appContext.externalCacheDir?.let { File(it, "updates") },
        )
        updateDirs.forEach { updatesDir ->
            if (updatesDir.exists() && updatesDir.isDirectory) {
                updatesDir.listFiles()?.forEach { file ->
                    val ext = file.extension.lowercase(Locale.US)
                    if (file.isFile && (ext == "apk" || ext == "tmp" || ext == "part" || ext == "sig")) {
                        val size = file.length()
                        if (file.delete()) {
                            removed++
                            freed += size
                        }
                    }
                }
            }
        }

        // Remove orphaned temporary trim/part files inside folder slots (never real user media)
        val settings = loadSettings()
        settings.folderPaths.forEach { path ->
            val dir = File(path)
            if (dir.exists() && dir.isDirectory) {
                dir.listFiles()?.forEach { f ->
                    if (f.isFile && (f.name.startsWith(".trim_") || f.name.startsWith(".backup_") || f.name.endsWith(".part") || f.name.endsWith(".ytdl"))) {
                        val size = f.length()
                        if (f.delete()) {
                            removed++
                            freed += size
                        }
                    }
                }
            }
        }

        // Prune stale thumbnail cache (purge older than 14 days, or older than 24h after an upgrade)
        val thumbsDir = File(appContext.cacheDir, "thumbnails")
        val maxAgeMs = if (versionChanged) 24L * 3600L * 1000L else 14L * 24L * 3600L * 1000L
        val cutoff = System.currentTimeMillis() - maxAgeMs
        if (thumbsDir.exists() && thumbsDir.isDirectory) {
            thumbsDir.listFiles()?.forEach { f ->
                if (f.isFile && f.lastModified() < cutoff) {
                    val size = f.length()
                    if (f.delete()) {
                        removed++
                        freed += size
                    }
                }
            }
        }

        runCatching { writeAtomic(versionMarker, currentMarker) }

        UpdateCleanupReport(filesRemoved = removed, bytesFreed = freed)
    }

    fun formatCurrentDate(): String =
        SimpleDateFormat("yyyy-MM-dd HH:mm", Locale.US).format(Date())

    private fun readPendingSync(): PendingDownloadSync? {
        if (!pendingFile.exists()) return null
        return runCatching { json.decodeFromString<PendingDownloadSync>(pendingFile.readText()) }.getOrNull()
    }

    private fun writeAtomic(target: File, content: String) {
        target.parentFile?.mkdirs()
        val tmp = File(target.parentFile, "${target.name}.${UUID.randomUUID()}.tmp")
        tmp.writeText(content, Charsets.UTF_8)
        if (!tmp.renameTo(target)) {
            target.writeText(content, Charsets.UTF_8)
            tmp.delete()
        }
    }
}
