package com.lipticlemon.clipdownloader.model

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

@Serializable
data class UiPreferences(
    val showPlatformTabs: Boolean = true,
    val showTrimControls: Boolean = true,
    val showFolderSlots: Boolean = true,
    val showHistoryTab: Boolean = true,
    val showThumbnails: Boolean = true,
    val showReferralActions: Boolean = true,
    val showEngineLogs: Boolean = true,
    val showFloatingGuide: Boolean = true,
    val downloaderAutoDownload: Boolean = false,
    val floatingAutoDownload: Boolean = true,
    val confirmBeforeDelete: Boolean = true,
    val compactLayout: Boolean = false,
    val downloadCompleteSound: Boolean = true,
)

@Serializable
data class AppSettings(
    val folderPaths: List<String> = emptyList(),
    val folderNames: List<String> = listOf("Default", "Folder 2", "Folder 3", "Folder 4", "Folder 5"),
    val activeSlot: Int = 0,
    val quality: Int = 0, // 0 = Best, 1 = 1080p, 2 = 720p
    val audioOnly: Boolean = false,
    val playlist: Boolean = false,
    val h264Compat: Boolean = true,
    val theme: String = "dark", // "dark" | "light"
    val cloudRevision: Long = 0L,
    val launchOnStartup: Boolean = false,
    val ui: UiPreferences = UiPreferences(),
)

@Serializable
data class HistoryEntry(
    val id: String,
    val title: String,
    val url: String,
    val filePath: String,
    val folder: String,
    val slotName: String,
    val format: String, // "MP4" | "MP3"
    val quality: String,
    val date: String,
    val fileSize: Long = 0L,
    val durationSeconds: Long? = null,
    val width: Int? = null,
    val height: Int? = null,
    val videoCodec: String? = null,
    val audioCodec: String? = null,
    val bitrateKbps: Int? = null,
    val thumbnailPath: String? = null,
)

@Serializable
data class LibraryVideo(
    val id: String,
    val fileName: String,
    val title: String,
    val filePath: String,
    val folder: String,
    val slotName: String,
    val slotIndex: Int,
    val format: String, // "MP4" | "MP3"
    val quality: String,
    val fileSize: Long,
    val modifiedAt: Long,
    val url: String = "",
    val durationSeconds: Long? = null,
    val width: Int? = null,
    val height: Int? = null,
    val videoCodec: String? = null,
    val audioCodec: String? = null,
    val bitrateKbps: Int? = null,
    val thumbnailPath: String? = null,
)

enum class PlatformFilter(val key: String, val label: String) {
    ALL("all", "All"),
    INSTAGRAM("instagram", "Instagram"),
    YOUTUBE("youtube", "YouTube"),
    TIKTOK("tiktok", "TikTok"),
}

enum class LibraryFormatFilter(val key: String, val label: String) {
    ALL("all", "All"),
    MP4("MP4", "MP4"),
    MP3("MP3", "MP3"),
}

enum class LibrarySortMode(val key: String, val label: String) {
    NEWEST("newest", "Newest"),
    LARGEST("largest", "Largest"),
    LONGEST("longest", "Longest"),
    NAME("name", "Name A-Z"),
}

enum class WorkspaceSection {
    DOWNLOADER,
    LIBRARY,
    PLAYER,
    SETTINGS,
}

enum class DownloaderTab {
    QUEUE,
    HISTORY,
    LOGS,
}

@Serializable
data class DownloadRequest(
    val url: String,
    val outputDir: String,
    val slotIndex: Int = 0,
    val slotName: String = "Default",
    val quality: Int = 0,
    val audioOnly: Boolean = false,
    val playlist: Boolean = false,
    val h264Compat: Boolean = true,
    val customName: String = "",
    val trimStart: String = "",
    val trimEnd: String = "",
)

@Serializable
data class QueueItem(
    val id: String,
    val request: DownloadRequest,
    val status: String = "queued", // "queued" | "running" | "done" | "failed" | "cancelled"
    val error: String = "",
)

@Serializable
data class DownloadProgress(
    val jobId: String = "",
    val stage: String = "Idle",
    val percent: Float = 0f,
    val detail: String = "",
    val isActive: Boolean = false,
)

@Serializable
data class ResetRequestInfo(
    val id: String = "",
    val status: String = "",
    val reason: String = "",
    val adminNote: String = "",
    val createdAt: String = "",
    val resolvedAt: String? = null,
    val notified: Boolean = false,
)

@Serializable
data class LicenseDetails(
    val active: Boolean = false,
    val status: String = "invalid",
    val days: Int = 0,
    val maxDevices: Int = 1,
    val activeDevices: Int = 0,
    val activatedAt: String? = null,
    val expiresAt: String? = null,
    val resetRequest: ResetRequestInfo? = null,
)

@Serializable
data class LicenseProof(
    val nonce: String,
    val issuedAt: Long,
    val signature: String,
)

@Serializable
data class RuntimePolicy(
    val version: Int = 1,
    val nonce: String,
    val mode: String,
    val issuedAt: Long,
    val expiresAt: Long,
    val engineSha256: String? = null,
    val maxFragments: Int = 4,
    val formatH264: String = "",
    val formatStandard: String = "",
    val signature: String,
)

@Serializable
data class LicenseStatus(
    val active: Boolean = false,
    val status: String = "invalid",
    val message: String = "",
    val expiresAt: String? = null,
    val days: Int? = null,
    val maxDevices: Int? = null,
    val activeDevices: Int? = null,
    val activatedAt: String? = null,
    val resetRequest: ResetRequestInfo? = null,
    val minVersion: String? = null,
)

@Serializable
data class ReferralStatus(
    val enabled: Boolean = true,
    val code: String = "",
    val referredBy: String? = null,
    val starterClips: Int = 0,
    val bonusCredits: Int = 0,
    val usedCredits: Int = 0,
    val remainingClips: Int = 0,
    val referralsCount: Int = 0,
    val referrerRewardClips: Int = 5,
    val refereeRewardClips: Int = 5,
    val maxReferralsPerAccount: Int = 20,
)

@Serializable
data class ReferralPermit(
    val version: Int? = null,
    val nonce: String,
    val issuedAt: Long,
    val remainingClips: Int,
    val urlHash: String? = null,
    val signature: String,
)

@Serializable
data class ReferralRedeemResponse(
    val awarded: Int = 0,
    val status: ReferralStatus = ReferralStatus(),
)

@Serializable
data class CloudPreferences(
    val revision: Long = 0L,
    val quality: Int = 0,
    val names: List<String> = listOf("Default", "Folder 2", "Folder 3", "Folder 4", "Folder 5"),
)

@Serializable
data class MandatoryUpdateInfo(
    val updateRequired: Boolean = false,
    val currentVersion: String = "",
    val latestVersion: String = "",
    val releaseNotes: String = "",
    val downloadUrl: String? = null,
    val apkSha256: String? = null,
    val signingCertSha256: String? = null,
    val reason: String = "",
)

@Serializable
data class UpdateCleanupReport(
    val filesRemoved: Int = 0,
    val bytesFreed: Long = 0L,
)

@Serializable
data class AndroidUpdateManifest(
    val version: String = "",
    val notes: String = "",
    @SerialName("pub_date") val pubDate: String = "",
    val url: String = "",
    val apkSha256: String? = null,
    val engineSha256: String? = null,
    val signingCertSha256: String? = null,
    val manifestVersion: Int? = null,
    val manifestSignature: String? = null,
)

@Serializable
data class PendingDownloadSync(
    val keyHash: String = "",
    val count: Int = 0,
)
