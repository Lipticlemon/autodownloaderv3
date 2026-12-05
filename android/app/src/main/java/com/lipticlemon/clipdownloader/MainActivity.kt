package com.lipticlemon.clipdownloader

import android.Manifest
import android.app.DownloadManager
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.DocumentsContract
import android.provider.Settings
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.viewModels
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.CardGiftcard
import androidx.compose.material.icons.rounded.Download
import androidx.compose.material.icons.rounded.PictureInPictureAlt
import androidx.compose.material.icons.rounded.PlayCircle
import androidx.compose.material.icons.rounded.Settings
import androidx.compose.material.icons.rounded.VerifiedUser
import androidx.compose.material.icons.rounded.VideoLibrary
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Snackbar
import androidx.compose.material3.SnackbarDuration
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import com.lipticlemon.clipdownloader.engine.AppLogic
import com.lipticlemon.clipdownloader.model.LibraryVideo
import com.lipticlemon.clipdownloader.model.WorkspaceSection
import com.lipticlemon.clipdownloader.service.DownloadCoordinator
import com.lipticlemon.clipdownloader.ui.MainViewModel
import com.lipticlemon.clipdownloader.ui.components.LicenseDetailsSheet
import com.lipticlemon.clipdownloader.ui.components.MandatoryUpdateLockoutOverlay
import com.lipticlemon.clipdownloader.ui.components.ReferralSheet
import com.lipticlemon.clipdownloader.ui.screens.ActivationScreen
import com.lipticlemon.clipdownloader.ui.screens.DownloaderScreen
import com.lipticlemon.clipdownloader.ui.screens.EmptyMediaPlayerView
import com.lipticlemon.clipdownloader.ui.screens.LibraryScreen
import com.lipticlemon.clipdownloader.ui.screens.MediaPlayerScreen
import com.lipticlemon.clipdownloader.ui.screens.SettingsScreen
import com.lipticlemon.clipdownloader.ui.theme.ClipDownloaderTheme
import java.io.File

class MainActivity : ComponentActivity() {
    private val viewModel: MainViewModel by viewModels()

    private val notifPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { /* Notification permission optional; downloads still work */ }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        requestNotificationPermissionIfNeeded()
        handleIncomingShareIntent(intent)

        setContent {
            val ui by viewModel.ui.collectAsState()
            val coord by viewModel.coordinatorState.collectAsState()
            val darkTheme = coord.settings.theme != "light"

            ClipDownloaderTheme(darkTheme = darkTheme) {
                ClipDownloaderRoot(
                    ui = ui,
                    coord = coord,
                    viewModel = viewModel,
                    onLaunchFloating = { launchOrRequestOverlay() },
                    onShowVideoFolder = { openVideoFolder(it) },
                    onShareLibraryFile = { shareMediaFile(it) },
                    onInstallUpdate = { viewModel.downloadAndInstallMandatoryUpdate(this) },
                    onUninstallOldVersion = { viewModel.launchUninstallForCleanUpdate(this) },
                )
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleIncomingShareIntent(intent)
    }

    override fun onResume() {
        super.onResume()
        // Resume pending APK install if user just granted "Install unknown apps" permission
        viewModel.resumePendingUpdateInstall(this)
        // Automatically sync Library whenever user returns from Files / Gallery
        viewModel.syncLibraryNow()
    }

    private fun handleIncomingShareIntent(intent: Intent?) {
        if (intent?.action == Intent.ACTION_SEND && intent.type == "text/plain") {
            val shared = intent.getStringExtra(Intent.EXTRA_TEXT).orEmpty()
            if (shared.isNotBlank()) {
                viewModel.handleSharedIntentText(shared)
            }
        }
    }

    private fun requestNotificationPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val granted = ContextCompat.checkSelfPermission(
                this,
                Manifest.permission.POST_NOTIFICATIONS,
            ) == PackageManager.PERMISSION_GRANTED
            if (!granted) {
                notifPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
            }
        }
    }

    private fun launchOrRequestOverlay() {
        val started = viewModel.toggleFloatingQuickPaste(this)
        if (!started) {
            DownloadCoordinator.pushToast("Enable 'Display over other apps' for Clip Downloader.")
            val overlaySettings = Intent(
                Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                Uri.parse("package:$packageName"),
            )
            runCatching { startActivity(overlaySettings) }
        }
    }

    private fun shareMediaFile(video: LibraryVideo) {
        runCatching {
            val file = File(video.filePath)
            if (!file.exists()) {
                DownloadCoordinator.pushError("File no longer exists on storage.")
                viewModel.syncLibraryNow()
                return
            }
            val uri = FileProvider.getUriForFile(this, "$packageName.fileprovider", file)
            val mime = if (video.format.equals("MP3", ignoreCase = true)) "audio/mpeg" else "video/mp4"
            val intent = Intent(Intent.ACTION_SEND).apply {
                type = mime
                putExtra(Intent.EXTRA_STREAM, uri)
                putExtra(Intent.EXTRA_SUBJECT, video.title)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            startActivity(Intent.createChooser(intent, "Share or open ${video.title}"))
        }.onFailure { err ->
            DownloadCoordinator.pushError(err.message ?: "Could not share media file.")
        }
    }

    private fun openVideoFolder(video: LibraryVideo) {
        val relDir = AppLogic.publicRelativeFolderFor(video.format, video.slotName)
        val docUri = DocumentsContract.buildDocumentUri(
            "com.android.externalstorage.documents",
            "primary:$relDir",
        )
        val directIntent = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(docUri, DocumentsContract.Document.MIME_TYPE_DIR)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                putExtra(DocumentsContract.EXTRA_INITIAL_URI, docUri)
            }
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        val openedDirect = runCatching { startActivity(directIntent) }.isSuccess
        if (!openedDirect) {
            val rootUri = DocumentsContract.buildRootUri("com.android.externalstorage.documents", "primary")
            val rootIntent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(rootUri, DocumentsContract.Document.MIME_TYPE_DIR)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    putExtra(DocumentsContract.EXTRA_INITIAL_URI, docUri)
                }
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            val openedRoot = runCatching { startActivity(rootIntent) }.isSuccess
            if (!openedRoot) {
                runCatching {
                    startActivity(Intent(DownloadManager.ACTION_VIEW_DOWNLOADS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                }
            }
        }
        DownloadCoordinator.pushToast("Saved in $relDir · ${video.fileName}")
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun ClipDownloaderRoot(
    ui: com.lipticlemon.clipdownloader.ui.UiState,
    coord: com.lipticlemon.clipdownloader.service.CoordinatorState,
    viewModel: MainViewModel,
    onLaunchFloating: () -> Unit,
    onShowVideoFolder: (LibraryVideo) -> Unit,
    onShareLibraryFile: (LibraryVideo) -> Unit,
    onInstallUpdate: () -> Unit,
    onUninstallOldVersion: () -> Unit,
) {
    val snackbarHost = remember { SnackbarHostState() }

    LaunchedEffect(coord.toastMessage) {
        val msg = coord.toastMessage
        if (!msg.isNullOrBlank()) {
            snackbarHost.currentSnackbarData?.dismiss()
            snackbarHost.showSnackbar(
                message = msg.take(140),
                duration = SnackbarDuration.Short,
            )
            DownloadCoordinator.clearToast()
        }
    }

    LaunchedEffect(coord.lastError) {
        val err = coord.lastError
        if (!err.isNullOrBlank()) {
            snackbarHost.currentSnackbarData?.dismiss()
            snackbarHost.showSnackbar(
                message = err.take(150),
                actionLabel = "OK",
                duration = SnackbarDuration.Short,
            )
            DownloadCoordinator.clearError()
        }
    }

    // Mandatory signed security update lockout takes top priority
    val mandatory = ui.mandatoryUpdate
    if (mandatory != null && mandatory.updateRequired) {
        MandatoryUpdateLockoutOverlay(
            info = mandatory,
            progress = ui.updateDownloadProgress,
            statusMessage = ui.updateStatusMessage,
            requiresCleanReinstall = ui.updateRequiresCleanReinstall,
            exportedDownloadsPath = ui.updateExportedDownloadsPath,
            savedLicenseKey = ui.updateSavedLicenseKey,
            onDownloadAndInstall = onInstallUpdate,
            onUninstallOldVersion = onUninstallOldVersion,
        )
        return
    }

    if (ui.initializing) {
        Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            CircularProgressIndicator()
        }
        return
    }

    if (!ui.unlocked) {
        ActivationScreen(
            busy = ui.authBusy,
            error = ui.authError,
            referralStatus = ui.referralStatus,
            initialLicenseKey = ui.savedLicenseKeyDraft,
            onActivateLicense = { viewModel.activateLicense(it) },
            onContinueFreeClips = { viewModel.continueWithFreeClips(it) },
        )
        return
    }

    Scaffold(
        snackbarHost = {
            SnackbarHost(snackbarHost) { data ->
                Snackbar(
                    modifier = Modifier.padding(horizontal = 14.dp, vertical = 8.dp),
                    shape = RoundedCornerShape(14.dp),
                    containerColor = MaterialTheme.colorScheme.surfaceVariant,
                    contentColor = MaterialTheme.colorScheme.onSurface,
                    action = data.visuals.actionLabel?.let { actionLabel ->
                        {
                            TextButton(onClick = { data.dismiss() }) {
                                Text(actionLabel, color = MaterialTheme.colorScheme.primary)
                            }
                        }
                    },
                ) {
                    Text(
                        text = data.visuals.message,
                        style = MaterialTheme.typography.bodySmall,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
        },
        topBar = {
            TopAppBar(
                colors = TopAppBarDefaults.topAppBarColors(
                    containerColor = MaterialTheme.colorScheme.surface,
                ),
                title = {
                    Column {
                        Text("Clip Downloader", style = MaterialTheme.typography.titleMedium)
                        val subtitle = if (coord.isLicensed) {
                            "Licensed · Active"
                        } else {
                            val rem = ui.referralStatus?.remainingClips ?: coord.referralStatus?.remainingClips ?: 0
                            "Free Mode · $rem clip${if (rem == 1) "" else "s"} left"
                        }
                        Text(
                            text = subtitle,
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                },
                actions = {
                    IconButton(onClick = onLaunchFloating) {
                        Icon(
                            imageVector = Icons.Rounded.PictureInPictureAlt,
                            contentDescription = "Floating Quick-Paste Window",
                            tint = if (coord.isFloatingRunning) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    if (coord.settings.ui.showReferralActions) {
                        IconButton(onClick = { viewModel.openReferralModal() }) {
                            Icon(Icons.Rounded.CardGiftcard, contentDescription = "Refer & Earn")
                        }
                    }
                    IconButton(onClick = { viewModel.openLicenseModal() }) {
                        Icon(Icons.Rounded.VerifiedUser, contentDescription = "License status")
                    }
                },
            )
        },
        bottomBar = {
            NavigationBar(containerColor = MaterialTheme.colorScheme.surface) {
                NavigationBarItem(
                    selected = ui.section == WorkspaceSection.DOWNLOADER,
                    onClick = { viewModel.selectSection(WorkspaceSection.DOWNLOADER) },
                    icon = { Icon(Icons.Rounded.Download, contentDescription = "Download") },
                    label = { Text("Download", maxLines = 1, softWrap = false) },
                )
                NavigationBarItem(
                    selected = ui.section == WorkspaceSection.LIBRARY,
                    onClick = { viewModel.selectSection(WorkspaceSection.LIBRARY) },
                    icon = {
                        BadgedBox(
                            badge = {
                                if (coord.library.isNotEmpty()) {
                                    Badge { Text("${coord.library.size}") }
                                }
                            }
                        ) {
                            Icon(Icons.Rounded.VideoLibrary, contentDescription = "Library")
                        }
                    },
                    label = { Text("Library", maxLines = 1, softWrap = false) },
                )
                NavigationBarItem(
                    selected = ui.section == WorkspaceSection.PLAYER,
                    onClick = { viewModel.selectSection(WorkspaceSection.PLAYER) },
                    icon = { Icon(Icons.Rounded.PlayCircle, contentDescription = "Player") },
                    label = { Text("Player", maxLines = 1, softWrap = false) },
                )
                NavigationBarItem(
                    selected = ui.section == WorkspaceSection.SETTINGS,
                    onClick = { viewModel.selectSection(WorkspaceSection.SETTINGS) },
                    icon = { Icon(Icons.Rounded.Settings, contentDescription = "Settings") },
                    label = { Text("Settings", maxLines = 1, softWrap = false) },
                )
            }
        },
    ) { innerPadding ->
        Box(modifier = Modifier.fillMaxSize().padding(innerPadding)) {
            when (ui.section) {
                WorkspaceSection.DOWNLOADER -> DownloaderScreen(
                    ui = ui,
                    coord = coord,
                    onSelectPlatform = { viewModel.selectPlatform(it) },
                    onUpdateDraft = { viewModel.updateUrlDraft(it) },
                    onPasteFromClipboard = { viewModel.handlePastedUrl(it) },
                    onUpdateCustomName = { viewModel.updateCustomFileName(it) },
                    onUpdateTrimStart = { viewModel.updateTrimStart(it) },
                    onUpdateTrimEnd = { viewModel.updateTrimEnd(it) },
                    onSetQuality = { q -> viewModel.updateSettings({ it.copy(quality = q) }, syncCloud = true) },
                    onToggleAudioOnly = { a -> viewModel.updateSettings({ it.copy(audioOnly = a) }) },
                    onTogglePlaylist = { p -> viewModel.updateSettings({ it.copy(playlist = p) }) },
                    onToggleH264 = { h -> viewModel.updateSettings({ it.copy(h264Compat = h) }) },
                    onToggleAutoDownloadOnPaste = { v -> viewModel.updateUiPref { it.copy(downloaderAutoDownload = v) } },
                    onSelectSlot = { idx -> viewModel.updateSettings({ it.copy(activeSlot = idx) }) },
                    onStartDownload = { startNow -> viewModel.startDownloadFromDraft(autoStart = startNow) },
                    onCancelDownload = { DownloadCoordinator.cancelActiveDownload() },
                    onSelectTab = { viewModel.selectDownloaderTab(it) },
                    onRemoveQueueItem = { DownloadCoordinator.removeQueueItem(it) },
                    onRetryQueueItem = { viewModel.retryQueueItem(it) },
                    onRetryLastFailed = { viewModel.retryLastFailed() },
                    onClearCompletedQueue = { DownloadCoordinator.clearCompletedQueueItems() },
                    onClearLogs = { DownloadCoordinator.clearLogs() },
                    onLaunchFloating = onLaunchFloating,
                    onDismissFloatingGuide = { viewModel.updateUiPref { it.copy(showFloatingGuide = false) } },
                    onPlayHistoryFile = { entry ->
                        val vid = coord.library.firstOrNull { it.filePath == entry.filePath }
                        if (vid != null) {
                            viewModel.openMediaPlayer(vid.id)
                        } else {
                            DownloadCoordinator.pushToast("Clip file is no longer in storage.")
                            viewModel.syncLibraryNow()
                        }
                    },
                    onOpenCompletedVideo = { videoId -> viewModel.openMediaPlayer(videoId) },
                    onShowCompletedFolder = onShowVideoFolder,
                )

                WorkspaceSection.LIBRARY -> LibraryScreen(
                    ui = ui,
                    coord = coord,
                    onSearchChange = { viewModel.updateLibrarySearch(it) },
                    onSlotFilterChange = { viewModel.updateLibrarySlotFilter(it) },
                    onFormatFilterChange = { viewModel.updateLibraryFormatFilter(it) },
                    onSortModeChange = { viewModel.updateLibrarySortMode(it) },
                    onSyncNow = { viewModel.syncLibraryNow() },
                    onOpenPlayer = { viewModel.openMediaPlayer(it.id) },
                    onShowInFolder = onShowVideoFolder,
                    onShareFile = onShareLibraryFile,
                    onDeleteVideo = { viewModel.deleteLibraryVideo(it) },
                )

                WorkspaceSection.PLAYER -> {
                    val activeVideo = ui.activePlayerVideoId
                        ?.let { id -> coord.library.firstOrNull { it.id == id } }
                        ?: coord.library.firstOrNull()
                    if (activeVideo != null) {
                        MediaPlayerScreen(
                            video = activeVideo,
                            playlist = coord.library,
                            isTrimming = ui.isTrimming,
                            onSelectVideo = { viewModel.openMediaPlayer(it) },
                            onShowInFolder = onShowVideoFolder,
                            onShareFile = onShareLibraryFile,
                            onTrimVideo = { vid, start, end, replace ->
                                viewModel.trimActiveVideo(vid, start, end, replace)
                            },
                        )
                    } else {
                        EmptyMediaPlayerView(
                            onGoDownloader = { viewModel.selectSection(WorkspaceSection.DOWNLOADER) }
                        )
                    }
                }

                WorkspaceSection.SETTINGS -> SettingsScreen(
                    ui = ui,
                    coord = coord,
                    onUpdateUiPref = { viewModel.updateUiPref(it) },
                    onSetTheme = { theme -> viewModel.updateSettings({ it.copy(theme = theme) }) },
                    onSetLaunchOnStartup = { v -> viewModel.updateSettings({ it.copy(launchOnStartup = v) }) },
                    onSelectActiveSlot = { idx -> viewModel.updateSettings({ it.copy(activeSlot = idx) }) },
                    onRenameSlot = { idx, name -> viewModel.renameFolderSlot(idx, name) },
                    onTestSound = { viewModel.testCompletionSound() },
                    onCheckUpdates = { viewModel.checkForUpdatesManual() },
                    onRefreshMediaCore = { viewModel.refreshMediaCoreNow() },
                    onOpenLicense = { viewModel.openLicenseModal() },
                    onOpenReferral = { viewModel.openReferralModal() },
                )
            }
        }
    }

    if (ui.showLicenseModal) {
        LicenseDetailsSheet(
            licenseStatus = ui.licenseStatus,
            licenseDetails = ui.licenseDetails,
            isLicensed = coord.isLicensed,
            resetBusy = ui.resetBusy,
            resetMessage = ui.resetMessage,
            onDismiss = { viewModel.closeLicenseModal() },
            onSubmitReset = { viewModel.submitDeviceResetRequest(it) },
            onAckReset = { viewModel.acknowledgeResetNotification(it) },
            onSwitchOrActivate = { viewModel.logoutToActivation() },
        )
    }

    if (ui.showReferralModal) {
        ReferralSheet(
            referralStatus = ui.referralStatus ?: coord.referralStatus,
            busy = ui.referralBusy,
            message = ui.referralMessage,
            onDismiss = { viewModel.closeReferralModal() },
            onRedeemCode = { viewModel.redeemFriendCodeInModal(it) },
        )
    }
}
