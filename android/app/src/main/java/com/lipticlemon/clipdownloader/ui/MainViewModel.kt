package com.lipticlemon.clipdownloader.ui

import android.app.Application
import android.content.Context
import android.content.Intent
import android.os.Build
import android.provider.Settings
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.lipticlemon.clipdownloader.ClipDownloaderApp
import com.lipticlemon.clipdownloader.audio.SoundEffects
import com.lipticlemon.clipdownloader.engine.AppLogic
import com.lipticlemon.clipdownloader.model.AppSettings
import com.lipticlemon.clipdownloader.model.DownloaderTab
import com.lipticlemon.clipdownloader.model.LicenseDetails
import com.lipticlemon.clipdownloader.model.LicenseStatus
import com.lipticlemon.clipdownloader.model.LibraryFormatFilter
import com.lipticlemon.clipdownloader.model.LibrarySortMode
import com.lipticlemon.clipdownloader.model.LibraryVideo
import com.lipticlemon.clipdownloader.model.MandatoryUpdateInfo
import com.lipticlemon.clipdownloader.model.PlatformFilter
import com.lipticlemon.clipdownloader.model.ReferralStatus
import com.lipticlemon.clipdownloader.model.UiPreferences
import com.lipticlemon.clipdownloader.model.UpdateCleanupReport
import com.lipticlemon.clipdownloader.model.WorkspaceSection
import com.lipticlemon.clipdownloader.security.SecurityGuard
import com.lipticlemon.clipdownloader.service.CoordinatorState
import com.lipticlemon.clipdownloader.service.DownloadCoordinator
import com.lipticlemon.clipdownloader.service.FloatingQuickPasteService
import com.lipticlemon.clipdownloader.updater.ApkInstallCompatibility
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File

data class UiState(
    val initializing: Boolean = true,
    val unlocked: Boolean = false,
    val freeClipMode: Boolean = false,
    val licenseStatus: LicenseStatus? = null,
    val licenseDetails: LicenseDetails? = null,
    val referralStatus: ReferralStatus? = null,
    val mandatoryUpdate: MandatoryUpdateInfo? = null,
    val updateDownloadProgress: Float? = null,
    val updateStatusMessage: String? = null,
    val updateRequiresCleanReinstall: Boolean = false,
    val updateExportedDownloadsPath: String? = null,
    val updateSavedLicenseKey: String? = null,
    val pendingUpdateApkPath: String? = null,
    val lastCleanupReport: UpdateCleanupReport? = null,
    val section: WorkspaceSection = WorkspaceSection.DOWNLOADER,
    val activePlatform: PlatformFilter = PlatformFilter.ALL,
    val platformDrafts: Map<PlatformFilter, String> = mapOf(
        PlatformFilter.ALL to "",
        PlatformFilter.INSTAGRAM to "",
        PlatformFilter.YOUTUBE to "",
        PlatformFilter.TIKTOK to "",
    ),
    val customFileName: String = "",
    val trimStart: String = "",
    val trimEnd: String = "",
    val activeDownloaderTab: DownloaderTab = DownloaderTab.QUEUE,
    val librarySearch: String = "",
    val librarySlotFilter: Int? = null,
    val libraryFormatFilter: LibraryFormatFilter = LibraryFormatFilter.ALL,
    val librarySortMode: LibrarySortMode = LibrarySortMode.NEWEST,
    val activePlayerVideoId: String? = null,
    val isTrimming: Boolean = false,
    val showLicenseModal: Boolean = false,
    val showReferralModal: Boolean = false,
    val authBusy: Boolean = false,
    val authError: String? = null,
    val savedLicenseKeyDraft: String = "",
    val resetBusy: Boolean = false,
    val resetMessage: String? = null,
    val referralBusy: Boolean = false,
    val referralMessage: String? = null,
    val cloudSyncStatus: String? = null,
    val lastSyncTimeMs: Long = 0L,
    val engineVersion: String = "",
    val engineUpdateBusy: Boolean = false,
    val engineUpdateMessage: String? = null,
)

class MainViewModel(application: Application) : AndroidViewModel(application) {
    private val app: ClipDownloaderApp = application as ClipDownloaderApp

    val coordinatorState: StateFlow<CoordinatorState> = DownloadCoordinator.state

    private val _ui = MutableStateFlow(UiState())
    val ui: StateFlow<UiState> = _ui.asStateFlow()

    init {
        bootstrap()
        startBackgroundLoops()
    }

    private fun bootstrap() {
        viewModelScope.launch {
            val loadedSettings = app.repository.loadSettings()
            DownloadCoordinator.updateSettings(loadedSettings)
            val cleanupReport = runCatching { app.repository.cleanupOldUpdateFiles() }.getOrNull()
            DownloadCoordinator.refreshLibraryAndHistory()
            _ui.update {
                it.copy(
                    lastSyncTimeMs = System.currentTimeMillis(),
                    lastCleanupReport = cleanupReport ?: it.lastCleanupReport,
                )
            }

            // Silently keep embedded Media Core extractors fresh in background (24h throttled, never blocks startup)
            viewModelScope.launch(Dispatchers.IO) {
                app.mediaCore.ensureFreshEngineInBackground()
                val ver = app.mediaCore.installedEngineVersion()
                if (ver.isNotBlank()) {
                    _ui.update { it.copy(engineVersion = ver) }
                }
            }

            // Check mandatory security update feed
            app.updater.checkForUpdates().onSuccess { info ->
                if (info.updateRequired) {
                    _ui.update { it.copy(mandatoryUpdate = info, initializing = false) }
                    return@launch
                }
            }

            // Try auto-validating encrypted saved license key (with automatic retry on transient network glitch)
            val savedKey = app.vault.loadLicenseKey()
            val deviceId = app.vault.getOrCreateDeviceId()
            var savedKeyFailure: String? = null
            if (!savedKey.isNullOrBlank()) {
                var res = app.apiClient.validateLicense(savedKey, deviceId)
                if (res.isFailure) {
                    delay(1_500L)
                    res = app.apiClient.validateLicense(savedKey, deviceId)
                }
                res.onSuccess { status ->
                    if (status.active) {
                        // Re-save to guarantee dual-layer encrypted vault persistence after updates
                        app.vault.saveLicenseKey(savedKey)
                        val syncedSettings = app.repository.syncCloudPreferences(loadedSettings, writeLocal = false)
                            .getOrDefault(loadedSettings)
                        DownloadCoordinator.updateSettings(syncedSettings)
                        DownloadCoordinator.setAuthState(isLicensed = true, referralStatus = null)
                        app.repository.flushPendingLicensedDownloads()
                        val details = app.apiClient.fetchLicenseDetails().getOrNull()
                        _ui.update {
                            it.copy(
                                initializing = false,
                                unlocked = true,
                                freeClipMode = false,
                                savedLicenseKeyDraft = savedKey,
                                licenseStatus = status,
                                licenseDetails = details,
                                mandatoryUpdate = SecurityGuard.currentLockout(),
                            )
                        }
                        return@launch
                    } else if (status.status == "update_required") {
                        _ui.update {
                            it.copy(
                                initializing = false,
                                savedLicenseKeyDraft = savedKey,
                                mandatoryUpdate = SecurityGuard.currentLockout(),
                            )
                        }
                        return@launch
                    } else {
                        savedKeyFailure = status.message.ifBlank {
                            "Saved license key could not be activated (${status.status})."
                        }
                    }
                }.onFailure { err ->
                    savedKeyFailure = err.message ?: "Could not verify saved license key. Check your connection and tap Activate License."
                }
            }

            // Load referral status so users can enter free-clip mode immediately
            val hwId = app.vault.hardwareFingerprint()
            val refStatus = app.apiClient.fetchReferralStatus(deviceId, hwId).getOrNull()
            DownloadCoordinator.setAuthState(isLicensed = false, referralStatus = refStatus)
            _ui.update {
                it.copy(
                    initializing = false,
                    unlocked = false,
                    savedLicenseKeyDraft = savedKey.orEmpty(),
                    authError = savedKeyFailure,
                    referralStatus = refStatus,
                    mandatoryUpdate = SecurityGuard.currentLockout(),
                )
            }
        }
    }

    private fun startBackgroundLoops() {
        // 12-minute licensed session heartbeat & pending download flush
        viewModelScope.launch {
            while (isActive) {
                delay(12L * 60L * 1000L)
                if (SecurityGuard.isSessionVerified()) {
                    val hb = app.apiClient.refreshSessionHeartbeat()
                    hb.onSuccess {
                        app.repository.flushPendingLicensedDownloads()
                    }.onFailure { err ->
                        val lockout = SecurityGuard.currentLockout()
                        if (lockout != null) {
                            _ui.update { it.copy(mandatoryUpdate = lockout) }
                        } else if (!SecurityGuard.isSessionVerified()) {
                            _ui.update {
                                it.copy(
                                    unlocked = false,
                                    authError = err.message ?: "License session expired.",
                                )
                            }
                        }
                    }
                }
            }
        }

        // 15-minute mandatory update check
        viewModelScope.launch {
            while (isActive) {
                delay(15L * 60L * 1000L)
                app.updater.checkForUpdates().onSuccess { info ->
                    if (info.updateRequired) {
                        _ui.update { it.copy(mandatoryUpdate = info) }
                    }
                }
            }
        }

        // Automatic storage sync loop (keeps Library & History synced automatically every 10s when Library is open)
        viewModelScope.launch {
            while (isActive) {
                delay(10_000L)
                if (_ui.value.unlocked && _ui.value.section == WorkspaceSection.LIBRARY) {
                    DownloadCoordinator.refreshLibraryAndHistory()
                    _ui.update { it.copy(lastSyncTimeMs = System.currentTimeMillis()) }
                }
            }
        }
    }

    fun activateLicense(rawKey: String) {
        viewModelScope.launch {
            _ui.update { it.copy(authBusy = true, authError = null) }
            val deviceId = app.vault.getOrCreateDeviceId()
            val result = app.apiClient.validateLicense(rawKey, deviceId)
            result.onSuccess { status ->
                if (status.active) {
                    app.vault.saveLicenseKey(rawKey.trim())
                    val currentSettings = coordinatorState.value.settings
                    val synced = app.repository.syncCloudPreferences(currentSettings, writeLocal = false)
                        .getOrDefault(currentSettings)
                    DownloadCoordinator.updateSettings(synced)
                    DownloadCoordinator.setAuthState(isLicensed = true, referralStatus = _ui.value.referralStatus)
                    app.repository.flushPendingLicensedDownloads()
                    val details = app.apiClient.fetchLicenseDetails().getOrNull()
                    _ui.update {
                        it.copy(
                            authBusy = false,
                            unlocked = true,
                            freeClipMode = false,
                            savedLicenseKeyDraft = rawKey.trim(),
                            licenseStatus = status,
                            licenseDetails = details,
                            authError = null,
                        )
                    }
                    DownloadCoordinator.pushToast("License activated!")
                } else {
                    _ui.update {
                        it.copy(
                            authBusy = false,
                            authError = status.message.ifBlank { "License key is not active (${status.status})." },
                            mandatoryUpdate = SecurityGuard.currentLockout(),
                        )
                    }
                }
            }.onFailure { err ->
                _ui.update {
                    it.copy(
                        authBusy = false,
                        authError = err.message ?: "Could not verify license key.",
                    )
                }
            }
        }
    }

    fun continueWithFreeClips(optionalFriendCode: String = "") {
        viewModelScope.launch {
            _ui.update { it.copy(authBusy = true, authError = null) }
            val deviceId = app.vault.getOrCreateDeviceId()
            val hwId = app.vault.hardwareFingerprint()

            if (optionalFriendCode.isNotBlank()) {
                val redeem = app.apiClient.redeemReferralCode(deviceId, hwId, optionalFriendCode)
                redeem.onSuccess { resp ->
                    DownloadCoordinator.setAuthState(isLicensed = false, referralStatus = resp.status)
                    _ui.update {
                        it.copy(
                            authBusy = false,
                            unlocked = true,
                            freeClipMode = true,
                            referralStatus = resp.status,
                        )
                    }
                    DownloadCoordinator.pushToast("Added +${resp.awarded} bonus free clips!")
                    return@launch
                }.onFailure { err ->
                    _ui.update {
                        it.copy(authBusy = false, authError = err.message ?: "Could not redeem referral code.")
                    }
                    return@launch
                }
            }

            val ref = app.apiClient.fetchReferralStatus(deviceId, hwId)
            ref.onSuccess { status ->
                DownloadCoordinator.setAuthState(isLicensed = false, referralStatus = status)
                _ui.update {
                    it.copy(
                        authBusy = false,
                        unlocked = true,
                        freeClipMode = true,
                        referralStatus = status,
                    )
                }
            }.onFailure { err ->
                _ui.update {
                    it.copy(authBusy = false, authError = err.message ?: "Could not load free clip balance.")
                }
            }
        }
    }

    fun logoutToActivation() {
        SecurityGuard.invalidateSession()
        app.vault.clearLicenseKey()
        DownloadCoordinator.setAuthState(isLicensed = false, referralStatus = _ui.value.referralStatus)
        _ui.update {
            it.copy(
                unlocked = false,
                freeClipMode = false,
                savedLicenseKeyDraft = "",
                licenseStatus = null,
                licenseDetails = null,
                showLicenseModal = false,
            )
        }
    }

    fun selectSection(section: WorkspaceSection) {
        _ui.update { st ->
            val nextPlayerId = if (section == WorkspaceSection.PLAYER) {
                val clips = coordinatorState.value.library
                val currentValid = st.activePlayerVideoId?.takeIf { id -> clips.any { it.id == id } }
                currentValid ?: clips.firstOrNull()?.id
            } else {
                st.activePlayerVideoId
            }
            st.copy(section = section, activePlayerVideoId = nextPlayerId)
        }
        if (section == WorkspaceSection.LIBRARY || section == WorkspaceSection.PLAYER) {
            syncLibraryNow()
        }
    }

    fun selectPlatform(platform: PlatformFilter) {
        _ui.update { it.copy(activePlatform = platform) }
    }

    fun updateUrlDraft(text: String) {
        val currentPlatform = _ui.value.activePlatform
        _ui.update { st ->
            st.copy(platformDrafts = st.platformDrafts + (currentPlatform to text))
        }
    }

    fun handlePastedUrl(pastedText: String) {
        val extracted = AppLogic.extractFirstDownloadableUrl(pastedText)
        val clean = extracted ?: pastedText.trim()
        updateUrlDraft(clean)
        if (extracted != null && coordinatorState.value.settings.ui.downloaderAutoDownload) {
            startDownloadFromDraft()
        }
    }

    fun handleSharedIntentText(sharedText: String) {
        val extracted = AppLogic.extractFirstDownloadableUrl(sharedText) ?: return
        _ui.update { st ->
            st.copy(
                section = WorkspaceSection.DOWNLOADER,
                platformDrafts = st.platformDrafts + (st.activePlatform to extracted),
            )
        }
        if (_ui.value.unlocked && coordinatorState.value.settings.ui.downloaderAutoDownload) {
            DownloadCoordinator.enqueueDownloads(app, extracted)
            updateUrlDraft("")
            DownloadCoordinator.pushToast("Shared link queued for download")
        } else {
            DownloadCoordinator.pushToast("Shared link ready in Downloader")
        }
    }

    fun updateCustomFileName(name: String) {
        _ui.update { it.copy(customFileName = name) }
    }

    fun updateTrimStart(value: String) {
        _ui.update { it.copy(trimStart = value) }
    }

    fun updateTrimEnd(value: String) {
        _ui.update { it.copy(trimEnd = value) }
    }

    fun selectDownloaderTab(tab: DownloaderTab) {
        _ui.update { it.copy(activeDownloaderTab = tab) }
    }

    fun startDownloadFromDraft(autoStart: Boolean = true) {
        val st = _ui.value
        val draft = st.platformDrafts[st.activePlatform].orEmpty()
        val res = DownloadCoordinator.enqueueDownloads(
            context = app,
            rawInput = draft,
            customName = st.customFileName,
            trimStart = st.trimStart,
            trimEnd = st.trimEnd,
            autoStart = autoStart,
        )
        if (res.isSuccess) {
            val count = res.getOrDefault(1)
            updateUrlDraft("")
            _ui.update { it.copy(customFileName = "", trimStart = "", trimEnd = "") }
            DownloadCoordinator.pushToast(
                if (autoStart) "Started $count download${if (count > 1) "s" else ""}"
                else "Added $count link${if (count > 1) "s" else ""} to queue"
            )
        }
    }

    fun updateSettings(transform: (AppSettings) -> AppSettings, syncCloud: Boolean = false) {
        val next = transform(coordinatorState.value.settings)
        DownloadCoordinator.updateSettings(next)
        if (syncCloud && SecurityGuard.isSessionVerified()) {
            viewModelScope.launch {
                app.repository.syncCloudPreferences(next, writeLocal = true)
                    .onSuccess { synced ->
                        DownloadCoordinator.updateSettings(synced)
                        _ui.update { it.copy(cloudSyncStatus = "Synced revision #${synced.cloudRevision}") }
                    }
                    .onFailure { err ->
                        _ui.update { it.copy(cloudSyncStatus = err.message ?: "Cloud sync pending") }
                    }
            }
        }
    }

    fun updateUiPref(transform: (UiPreferences) -> UiPreferences) {
        updateSettings({ s -> s.copy(ui = transform(s.ui)) }, syncCloud = false)
    }

    fun renameFolderSlot(index: Int, newName: String) {
        val clean = newName.trim().ifBlank { if (index == 0) "Default" else "Folder ${index + 1}" }
        updateSettings({ s ->
            val names = s.folderNames.toMutableList()
            while (names.size < 5) names.add("Folder ${names.size + 1}")
            names[index] = clean
            s.copy(folderNames = names)
        }, syncCloud = true)
    }

    fun syncLibraryNow() {
        viewModelScope.launch {
            DownloadCoordinator.refreshLibraryAndHistory()
            _ui.update { it.copy(lastSyncTimeMs = System.currentTimeMillis()) }
        }
    }

    fun updateLibrarySearch(q: String) = _ui.update { it.copy(librarySearch = q) }
    fun updateLibrarySlotFilter(slot: Int?) = _ui.update { it.copy(librarySlotFilter = slot) }
    fun updateLibraryFormatFilter(format: LibraryFormatFilter) = _ui.update { it.copy(libraryFormatFilter = format) }
    fun updateLibrarySortMode(sort: LibrarySortMode) = _ui.update { it.copy(librarySortMode = sort) }

    fun openMediaPlayer(videoId: String) {
        _ui.update { it.copy(activePlayerVideoId = videoId, section = WorkspaceSection.PLAYER) }
    }

    fun closeMediaPlayer() {
        _ui.update { it.copy(section = WorkspaceSection.LIBRARY) }
    }

    fun deleteLibraryVideo(video: LibraryVideo) {
        viewModelScope.launch {
            app.repository.deleteLibraryFile(video.filePath)
                .onSuccess {
                    if (_ui.value.activePlayerVideoId == video.id) {
                        _ui.update { it.copy(activePlayerVideoId = null) }
                    }
                    DownloadCoordinator.refreshLibraryAndHistory()
                    DownloadCoordinator.pushToast("Deleted ${video.title}")
                }
                .onFailure { err ->
                    DownloadCoordinator.pushError(err.message ?: "Could not delete clip.")
                }
        }
    }

    fun trimActiveVideo(
        video: LibraryVideo,
        startSeconds: Double,
        endSeconds: Double,
        replaceOriginal: Boolean,
    ) {
        viewModelScope.launch {
            _ui.update { it.copy(isTrimming = true) }
            val result = app.mediaCore.trimLibraryMedia(
                sourceFile = File(video.filePath),
                startSeconds = startSeconds,
                endSeconds = endSeconds,
                replaceOriginal = replaceOriginal,
                slotName = video.slotName,
            )
            result.onSuccess { trimmedFile ->
                DownloadCoordinator.refreshLibraryAndHistory()
                val updated = coordinatorState.value.library.firstOrNull { it.filePath == trimmedFile.absolutePath }
                _ui.update {
                    it.copy(
                        isTrimming = false,
                        activePlayerVideoId = updated?.id ?: it.activePlayerVideoId,
                    )
                }
                DownloadCoordinator.pushToast(
                    if (replaceOriginal) "Clip trimmed and updated!" else "Saved trimmed copy: ${trimmedFile.name}"
                )
            }.onFailure { err ->
                _ui.update { it.copy(isTrimming = false) }
                DownloadCoordinator.pushError(err.message ?: "Could not trim clip.")
            }
        }
    }

    fun openLicenseModal() {
        _ui.update { it.copy(showLicenseModal = true, resetMessage = null) }
        if (SecurityGuard.isSessionVerified()) {
            viewModelScope.launch {
                app.apiClient.fetchLicenseDetails().onSuccess { details ->
                    _ui.update { it.copy(licenseDetails = details) }
                }
            }
        }
    }

    fun closeLicenseModal() {
        _ui.update { it.copy(showLicenseModal = false) }
    }

    fun submitDeviceResetRequest(reason: String) {
        viewModelScope.launch {
            _ui.update { it.copy(resetBusy = true, resetMessage = null) }
            app.apiClient.submitDeviceReset(reason)
                .onSuccess { req ->
                    _ui.update { st ->
                        st.copy(
                            resetBusy = false,
                            resetMessage = "Reset request submitted (${req.status}).",
                            licenseDetails = st.licenseDetails?.copy(resetRequest = req),
                        )
                    }
                }
                .onFailure { err ->
                    _ui.update {
                        it.copy(resetBusy = false, resetMessage = err.message ?: "Could not submit reset request.")
                    }
                }
        }
    }

    fun acknowledgeResetNotification(resetId: String) {
        viewModelScope.launch {
            app.apiClient.fetchLicenseDetails(ackResetId = resetId).onSuccess { details ->
                _ui.update { it.copy(licenseDetails = details) }
            }
        }
    }

    fun openReferralModal() {
        _ui.update { it.copy(showReferralModal = true, referralMessage = null) }
        viewModelScope.launch {
            val deviceId = app.vault.getOrCreateDeviceId()
            val hwId = app.vault.hardwareFingerprint()
            app.apiClient.fetchReferralStatus(deviceId, hwId).onSuccess { status ->
                DownloadCoordinator.setAuthState(SecurityGuard.isSessionVerified(), status)
                _ui.update { it.copy(referralStatus = status) }
            }
        }
    }

    fun closeReferralModal() {
        _ui.update { it.copy(showReferralModal = false) }
    }

    fun redeemFriendCodeInModal(code: String) {
        viewModelScope.launch {
            _ui.update { it.copy(referralBusy = true, referralMessage = null) }
            val deviceId = app.vault.getOrCreateDeviceId()
            val hwId = app.vault.hardwareFingerprint()
            app.apiClient.redeemReferralCode(deviceId, hwId, code)
                .onSuccess { resp ->
                    DownloadCoordinator.setAuthState(SecurityGuard.isSessionVerified(), resp.status)
                    _ui.update {
                        it.copy(
                            referralBusy = false,
                            referralStatus = resp.status,
                            referralMessage = "Redeemed! +${resp.awarded} bonus clips added.",
                        )
                    }
                }
                .onFailure { err ->
                    _ui.update {
                        it.copy(
                            referralBusy = false,
                            referralMessage = err.message ?: "Could not redeem referral code.",
                        )
                    }
                }
        }
    }

    fun testCompletionSound() {
        viewModelScope.launch {
            val ok = SoundEffects.playDownloadCompleteChime(enabled = true)
            if (!ok) {
                DownloadCoordinator.pushToast("Raise Media volume to hear the completion chime.")
            }
        }
    }

    fun checkForUpdatesManual() {
        viewModelScope.launch {
            _ui.update { it.copy(updateStatusMessage = "Checking signed update feed...") }
            app.updater.checkForUpdates()
                .onSuccess { info ->
                    if (info.updateRequired) {
                        _ui.update {
                            it.copy(
                                mandatoryUpdate = info,
                                updateStatusMessage = "Update v${info.latestVersion} available.",
                            )
                        }
                    } else {
                        _ui.update { it.copy(updateStatusMessage = "Up to date (v${info.currentVersion}).") }
                    }
                }
                .onFailure { err ->
                    _ui.update { it.copy(updateStatusMessage = err.message ?: "Could not reach update feed.") }
                }
        }
    }

    fun refreshMediaCoreNow() {
        viewModelScope.launch {
            _ui.update { it.copy(engineUpdateBusy = true, engineUpdateMessage = "Updating Media Core extractors...") }
            val result = withContext(Dispatchers.IO) {
                app.mediaCore.updateMediaCore(force = true, preferNightly = false) { line ->
                    DownloadCoordinator.appendLog(line)
                }
            }
            result.onSuccess { outcome ->
                val msg = if (outcome.updated) {
                    "Media Core updated to ${outcome.version}."
                } else {
                    "Media Core is already up to date (${outcome.version})."
                }
                _ui.update {
                    it.copy(
                        engineUpdateBusy = false,
                        engineVersion = outcome.version,
                        engineUpdateMessage = msg,
                    )
                }
                DownloadCoordinator.pushToast(msg)
            }.onFailure { err ->
                val msg = err.message ?: "Could not refresh Media Core right now."
                _ui.update { it.copy(engineUpdateBusy = false, engineUpdateMessage = msg) }
            }
        }
    }

    fun retryQueueItem(id: String) {
        DownloadCoordinator.retryQueueItem(app, id)
    }

    fun retryLastFailed() {
        DownloadCoordinator.retryLastFailed(app)
    }

    fun downloadAndInstallMandatoryUpdate(context: Context) {
        val info = _ui.value.mandatoryUpdate ?: return
        viewModelScope.launch {
            _ui.update {
                it.copy(
                    updateDownloadProgress = 0.02f,
                    updateRequiresCleanReinstall = false,
                    updateExportedDownloadsPath = null,
                    pendingUpdateApkPath = null,
                    updateStatusMessage = "Downloading verified APK...",
                )
            }
            app.updater.downloadAndVerifyApk(info) { progress ->
                _ui.update { it.copy(updateDownloadProgress = progress) }
            }.onSuccess { apkFile ->
                when (app.updater.checkInstallCompatibility(apkFile, info.signingCertSha256)) {
                    ApkInstallCompatibility.SIGNATURE_MISMATCH -> {
                        val fileName = "Clip-Downloader-${info.latestVersion}-android.apk"
                        val exported = app.updater.exportApkToPublicDownloads(apkFile, fileName).getOrNull()
                        val savedKey = withContext(Dispatchers.IO) { app.vault.loadLicenseKey() }
                        val savedHint = if (exported != null) {
                            "Saved verified v${info.latestVersion} APK to $exported. Tap 'Uninstall Old Version' below, then open your Downloads folder and tap $fileName. All future updates will install automatically in place."
                        } else {
                            "This release uses our permanent signing certificate. Uninstall your old version once, then install v${info.latestVersion} from the website — all future updates will install automatically in place."
                        }
                        _ui.update {
                            it.copy(
                                updateDownloadProgress = null,
                                updateRequiresCleanReinstall = true,
                                updateExportedDownloadsPath = exported,
                                updateSavedLicenseKey = savedKey,
                                updateStatusMessage = savedHint,
                            )
                        }
                        return@onSuccess
                    }
                    ApkInstallCompatibility.PACKAGE_OR_VERSION_CONFLICT -> {
                        _ui.update {
                            it.copy(
                                updateDownloadProgress = null,
                                updateStatusMessage = "Downloaded package conflicts with your installed version. Please check for a newer release.",
                            )
                        }
                        return@onSuccess
                    }
                    ApkInstallCompatibility.COMPATIBLE -> Unit
                }

                if (!app.updater.canRequestPackageInstalls()) {
                    _ui.update {
                        it.copy(
                            updateDownloadProgress = null,
                            pendingUpdateApkPath = apkFile.absolutePath,
                            updateStatusMessage = "Enable 'Allow from this source' for Clip Downloader — the installer will open automatically when you return.",
                        )
                    }
                    runCatching {
                        context.startActivity(app.updater.buildUnknownSourcesSettingsIntent())
                    }
                    return@onSuccess
                }

                _ui.update {
                    it.copy(
                        updateDownloadProgress = 1f,
                        pendingUpdateApkPath = null,
                        updateStatusMessage = "SHA-256 & certificate verified. Opening Android installer...",
                    )
                }
                runCatching {
                    context.startActivity(app.updater.buildInstallIntent(apkFile))
                }.onFailure { err ->
                    _ui.update {
                        it.copy(
                            updateDownloadProgress = null,
                            updateStatusMessage = err.message ?: "Enable 'Install unknown apps' for Clip Downloader.",
                        )
                    }
                }
            }.onFailure { err ->
                _ui.update {
                    it.copy(
                        updateDownloadProgress = null,
                        updateStatusMessage = err.message ?: "Update download failed.",
                    )
                }
            }
        }
    }

    fun resumePendingUpdateInstall(context: Context) {
        val pendingPath = _ui.value.pendingUpdateApkPath ?: return
        if (!app.updater.canRequestPackageInstalls()) return
        val apkFile = File(pendingPath)
        if (!apkFile.exists()) {
            _ui.update { it.copy(pendingUpdateApkPath = null) }
            return
        }
        _ui.update {
            it.copy(
                pendingUpdateApkPath = null,
                updateDownloadProgress = 1f,
                updateStatusMessage = "Permission granted. Opening Android installer...",
            )
        }
        runCatching {
            context.startActivity(app.updater.buildInstallIntent(apkFile))
        }.onFailure { err ->
            _ui.update {
                it.copy(
                    updateDownloadProgress = null,
                    updateStatusMessage = err.message ?: "Could not open Android package installer.",
                )
            }
        }
    }

    fun launchUninstallForCleanUpdate(context: Context) {
        runCatching {
            context.startActivity(app.updater.buildUninstallSelfIntent())
        }.onFailure { err ->
            _ui.update {
                it.copy(
                    updateStatusMessage = err.message ?: "Please uninstall Clip Downloader from Android Settings, then install the APK from Downloads.",
                )
            }
        }
    }

    fun toggleFloatingQuickPaste(context: Context): Boolean {
        if (coordinatorState.value.isFloatingRunning) {
            context.stopService(Intent(context, FloatingQuickPasteService::class.java))
            return true
        }
        if (!Settings.canDrawOverlays(context)) {
            return false // Caller opens Android overlay permission screen
        }
        val intent = Intent(context, FloatingQuickPasteService::class.java)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            context.startForegroundService(intent)
        } else {
            context.startService(intent)
        }
        return true
    }
}
