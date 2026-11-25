package com.lipticlemon.clipdownloader.service

import android.content.Context
import android.content.Intent
import android.os.Build
import com.lipticlemon.clipdownloader.ClipDownloaderApp
import com.lipticlemon.clipdownloader.audio.SoundEffects
import com.lipticlemon.clipdownloader.engine.AppLogic
import com.lipticlemon.clipdownloader.model.AppSettings
import com.lipticlemon.clipdownloader.model.DownloadProgress
import com.lipticlemon.clipdownloader.model.DownloadRequest
import com.lipticlemon.clipdownloader.model.HistoryEntry
import com.lipticlemon.clipdownloader.model.LibraryVideo
import com.lipticlemon.clipdownloader.model.QueueItem
import com.lipticlemon.clipdownloader.model.ReferralStatus
import com.lipticlemon.clipdownloader.security.SecurityGuard
import kotlinx.coroutines.CoroutineExceptionHandler
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.util.UUID

data class CoordinatorState(
    val settings: AppSettings = AppSettings(),
    val queue: List<QueueItem> = emptyList(),
    val progress: DownloadProgress = DownloadProgress(),
    val logs: List<String> = emptyList(),
    val library: List<LibraryVideo> = emptyList(),
    val history: List<HistoryEntry> = emptyList(),
    val referralStatus: ReferralStatus? = null,
    val isLicensed: Boolean = false,
    val isFloatingRunning: Boolean = false,
    val lastCompletedVideoId: String? = null,
    val toastMessage: String? = null,
    val lastError: String? = null,
)

/**
 * Shared singleton runtime coordinator bridging MainActivity/ViewModel,
 * DownloadForegroundService, and FloatingQuickPasteService with zero state drift.
 */
object DownloadCoordinator {
    private val errorHandler = CoroutineExceptionHandler { _, throwable ->
        val safe = AppLogic.formatUserFacingEngineError(throwable.message ?: "Download task encountered an unexpected error.")
        val jobId = activeJobId
        if (jobId != null) {
            markItemFailed(jobId, safe)
        } else {
            pushError(safe)
        }
    }
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO + errorHandler)
    private val runnerMutex = Mutex()
    @Volatile
    private var activeJobId: String? = null

    private val _state = MutableStateFlow(CoordinatorState())
    val state: StateFlow<CoordinatorState> = _state.asStateFlow()

    fun updateSettings(newSettings: AppSettings) {
        _state.update { it.copy(settings = newSettings) }
        scope.launch {
            ClipDownloaderApp.instance.repository.saveSettings(newSettings)
        }
    }

    fun setAuthState(isLicensed: Boolean, referralStatus: ReferralStatus?) {
        _state.update { it.copy(isLicensed = isLicensed, referralStatus = referralStatus) }
    }

    fun setFloatingRunning(running: Boolean) {
        _state.update { it.copy(isFloatingRunning = running) }
    }

    fun clearToast() {
        _state.update { it.copy(toastMessage = null) }
    }

    fun clearError() {
        _state.update { it.copy(lastError = null) }
    }

    fun pushToast(msg: String) {
        _state.update { it.copy(toastMessage = msg) }
    }

    fun pushError(msg: String) {
        _state.update { it.copy(lastError = msg) }
    }

    fun appendLog(line: String) {
        val clean = SecurityGuard.sanitizeEngineText(line)
        if (clean.isBlank()) return
        _state.update { st ->
            st.copy(logs = (st.logs + clean).takeLast(250))
        }
    }

    fun clearLogs() {
        _state.update { it.copy(logs = emptyList()) }
    }

    suspend fun refreshLibraryAndHistory() {
        val app = ClipDownloaderApp.instance
        val settings = _state.value.settings.let {
            if (it.folderPaths.isEmpty()) app.repository.loadSettings() else it
        }
        val (videos, history) = app.repository.syncLibraryWithDisk(settings)
        _state.update { it.copy(settings = settings, library = videos, history = history) }
    }

    fun enqueueDownloads(
        context: Context,
        rawInput: String,
        slotIndex: Int? = null,
        qualityOverride: Int? = null,
        audioOnlyOverride: Boolean? = null,
        playlistOverride: Boolean? = null,
        h264Override: Boolean? = null,
        customName: String = "",
        trimStart: String = "",
        trimEnd: String = "",
        autoStart: Boolean = true,
    ): Result<Int> {
        val current = _state.value
        val urls = AppLogic.parseBatchUrls(rawInput)
        if (urls.isEmpty()) {
            val err = "Paste at least one valid http:// or https:// video link."
            pushError(err)
            return Result.failure(IllegalArgumentException(err))
        }

        val licensed = SecurityGuard.isSessionVerified()
        val playlist = playlistOverride ?: current.settings.playlist
        if (!licensed && playlist) {
            val err = "Playlists require an active license key. Turn off Playlist to use free clips."
            pushError(err)
            return Result.failure(IllegalStateException(err))
        }
        if (!licensed && urls.size > 1) {
            val err = "Free clip mode downloads one video link at a time. Activate a license for batch queues."
            pushError(err)
            return Result.failure(IllegalStateException(err))
        }

        AppLogic.normalizeFileName(customName).getOrElse {
            pushError(it.message ?: "Invalid file name.")
            return Result.failure(it)
        }
        AppLogic.validateTrimRange(trimStart, trimEnd).getOrElse {
            pushError(it.message ?: "Invalid trim timestamps.")
            return Result.failure(it)
        }

        val s = current.settings
        val targetSlot = (slotIndex ?: s.activeSlot).coerceIn(0, 4)
        val outDir = s.folderPaths.getOrNull(targetSlot)
            ?: ClipDownloaderApp.instance.repository.defaultFolderPaths()[targetSlot]
        val slotName = s.folderNames.getOrElse(targetSlot) { "Default" }
        val quality = (qualityOverride ?: s.quality).coerceIn(0, 2)
        val audioOnly = audioOnlyOverride ?: s.audioOnly
        val h264 = h264Override ?: s.h264Compat

        val newItems = urls.mapIndexed { idx, url ->
            QueueItem(
                id = UUID.randomUUID().toString().take(12),
                request = DownloadRequest(
                    url = url,
                    outputDir = outDir,
                    slotIndex = targetSlot,
                    slotName = slotName,
                    quality = quality,
                    audioOnly = audioOnly,
                    playlist = playlist,
                    h264Compat = h264,
                    customName = if (urls.size == 1) customName.trim() else "",
                    trimStart = if (idx == 0 && urls.size == 1) trimStart.trim() else "",
                    trimEnd = if (idx == 0 && urls.size == 1) trimEnd.trim() else "",
                ),
                status = "queued",
            )
        }

        _state.update { st -> st.copy(queue = st.queue + newItems, lastError = null) }
        if (autoStart) {
            startQueueRunner(context)
        }
        return Result.success(newItems.size)
    }

    fun removeQueueItem(id: String) {
        _state.update { st -> st.copy(queue = st.queue.filterNot { it.id == id && it.status != "running" }) }
    }

    fun clearCompletedQueueItems() {
        _state.update { st -> st.copy(queue = st.queue.filter { it.status == "queued" || it.status == "running" }) }
    }

    fun retryQueueItem(context: Context, id: String) {
        var found = false
        _state.update { st ->
            st.copy(
                queue = st.queue.map { item ->
                    if (item.id == id && (item.status == "failed" || item.status == "cancelled")) {
                        found = true
                        item.copy(status = "queued", error = "")
                    } else item
                },
                lastError = null,
            )
        }
        if (found) {
            startQueueRunner(context)
        }
    }

    fun retryLastFailed(context: Context) {
        val lastFailed = _state.value.queue.lastOrNull { it.status == "failed" || it.status == "cancelled" } ?: return
        retryQueueItem(context, lastFailed.id)
    }

    fun cancelActiveDownload() {
        val jobId = activeJobId ?: return
        val cancelled = ClipDownloaderApp.instance.mediaCore.cancelDownload(jobId)
        appendLog(if (cancelled) "Cancelled active download." else "Requested cancellation...")
        _state.update { st ->
            st.copy(
                queue = st.queue.map { item ->
                    if (item.id == jobId) item.copy(status = "cancelled", error = "Cancelled by user")
                    else item
                },
                progress = DownloadProgress(stage = "Cancelled", percent = 0f, detail = "Stopped", isActive = false),
            )
        }
        activeJobId = null
    }

    fun startQueueRunner(context: Context) {
        val appContext = context.applicationContext
        scope.launch {
            if (!runnerMutex.tryLock()) return@launch
            var startedFg = false
            try {
                while (true) {
                    val nextItem = _state.value.queue.firstOrNull { it.status == "queued" } ?: break
                    if (!startedFg) {
                        startedFg = startForegroundServiceSafe(appContext)
                    }
                    try {
                        processQueueItem(nextItem)
                    } catch (t: Throwable) {
                        val safe = AppLogic.formatUserFacingEngineError(t.message ?: "Download failed unexpectedly.", nextItem.request.url)
                        appendLog("Error: $safe")
                        markItemFailed(nextItem.id, safe)
                    }
                }
            } finally {
                activeJobId = null
                runnerMutex.unlock()
                if (startedFg) {
                    stopForegroundServiceSafe(appContext)
                }
            }
        }
    }

    private suspend fun processQueueItem(item: QueueItem) {
        val app = ClipDownloaderApp.instance
        val jobId = item.id
        activeJobId = jobId

        _state.update { st ->
            st.copy(
                queue = st.queue.map { if (it.id == jobId) it.copy(status = "running", error = "") else it },
                progress = DownloadProgress(jobId = jobId, stage = "Authorizing", percent = 1f, detail = "Verifying access...", isActive = true),
            )
        }

        // Enforce real online license OR signed v3 referral free-clip permit
        val licensed = SecurityGuard.isSessionVerified()
        if (!licensed) {
            val deviceId = app.vault.getOrCreateDeviceId()
            val hwId = app.vault.hardwareFingerprint()
            val consumeResult = app.apiClient.consumeReferralCredit(deviceId, hwId, item.request.url)
            val updatedReferral = consumeResult.getOrElse { err ->
                val msg = err.message ?: "Activate a license or earn free clips in Refer & Earn."
                markItemFailed(jobId, msg)
                return
            }
            _state.update { it.copy(referralStatus = updatedReferral) }
            SecurityGuard.takeReferralPermit(item.request.url).getOrElse { err ->
                markItemFailed(jobId, err.message ?: "Free clip permit check failed.")
                return
            }
        }

        val result = app.mediaCore.executeDownload(
            request = item.request,
            jobId = jobId,
            onProgress = { progress ->
                _state.update { it.copy(progress = progress) }
            },
            onLog = { line ->
                appendLog(line)
            },
        )

        result.onSuccess { exec ->
            val primary = exec.primaryFile
            val probed = exec.probed
            val format = if (primary.extension.equals("mp3", ignoreCase = true)) "MP3" else "MP4"
            val qualityLabel = AppLogic.inferQualityLabel(probed.width, probed.height, format)

            val historyEntry = HistoryEntry(
                id = jobId,
                title = primary.nameWithoutExtension,
                url = item.request.url,
                filePath = primary.absolutePath,
                folder = item.request.outputDir,
                slotName = item.request.slotName,
                format = format,
                quality = qualityLabel,
                date = app.repository.formatCurrentDate(),
                fileSize = primary.length(),
                durationSeconds = probed.durationSeconds,
                width = probed.width,
                height = probed.height,
                videoCodec = probed.videoCodec,
                audioCodec = probed.audioCodec,
                bitrateKbps = probed.bitrateKbps,
                thumbnailPath = probed.thumbnailPath,
            )
            app.repository.appendHistory(historyEntry)

            // Sync licensed download count with Admin & Reseller portals
            if (licensed) {
                app.repository.enqueueLicensedDownload(exec.files.size.coerceAtLeast(1))
            }

            // Refresh library automatically
            refreshLibraryAndHistory()
            val savedId = _state.value.library.firstOrNull { it.filePath == primary.absolutePath }?.id

            val completionSummary = exec.summaryNote ?: "Saved ${primary.name}"
            _state.update { st ->
                st.copy(
                    queue = st.queue.map { if (it.id == jobId) it.copy(status = "done") else it },
                    progress = DownloadProgress(
                        jobId = jobId,
                        stage = "Completed",
                        percent = 100f,
                        detail = completionSummary,
                        isActive = false,
                    ),
                    lastCompletedVideoId = savedId,
                    toastMessage = completionSummary,
                )
            }

            // Play completion chime if enabled in Settings
            if (_state.value.settings.ui.downloadCompleteSound) {
                scope.launch {
                    SoundEffects.playDownloadCompleteChime(enabled = true)
                }
            }
        }.onFailure { err ->
            val msg = AppLogic.formatUserFacingEngineError(err.message ?: "Download failed.", item.request.url)
            markItemFailed(jobId, msg)
        }
    }

    private fun markItemFailed(jobId: String, message: String) {
        _state.update { st ->
            st.copy(
                queue = st.queue.map {
                    if (it.id == jobId && it.status != "cancelled") it.copy(status = "failed", error = message) else it
                },
                progress = DownloadProgress(stage = "Failed", percent = 0f, detail = message, isActive = false),
                lastError = message,
            )
        }
    }

    private fun startForegroundServiceSafe(context: Context): Boolean {
        return runCatching {
            val intent = Intent(context, DownloadForegroundService::class.java)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(intent)
            } else {
                context.startService(intent)
            }
            true
        }.getOrDefault(false)
    }

    private fun stopForegroundServiceSafe(context: Context) {
        runCatching {
            val stopIntent = Intent(context, DownloadForegroundService::class.java).apply {
                action = DownloadForegroundService.ACTION_STOP
            }
            context.startService(stopIntent)
        }.onFailure {
            runCatching { context.stopService(Intent(context, DownloadForegroundService::class.java)) }
        }
    }
}
