package com.lipticlemon.clipdownloader

import android.app.Application
import android.app.NotificationChannel
import android.app.NotificationManager
import android.os.Build
import com.lipticlemon.clipdownloader.data.AppRepository
import com.lipticlemon.clipdownloader.engine.MediaCoreEngine
import com.lipticlemon.clipdownloader.network.LicensingApiClient
import com.lipticlemon.clipdownloader.security.EncryptedVault
import com.lipticlemon.clipdownloader.updater.AndroidUpdater
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

class ClipDownloaderApp : Application() {
    val appScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    lateinit var vault: EncryptedVault
        private set
    lateinit var apiClient: LicensingApiClient
        private set
    lateinit var mediaCore: MediaCoreEngine
        private set
    lateinit var repository: AppRepository
        private set
    lateinit var updater: AndroidUpdater
        private set

    override fun onCreate() {
        super.onCreate()
        instance = this
        vault = EncryptedVault(this)
        apiClient = LicensingApiClient()
        mediaCore = MediaCoreEngine(this)
        repository = AppRepository(this, mediaCore, apiClient)
        updater = AndroidUpdater(this, apiClient)

        createNotificationChannels()

        // Warm up embedded media runtime & purge old update installers in background
        appScope.launch {
            mediaCore.ensureInitialized()
            repository.cleanupOldUpdateFiles()
        }
    }

    private fun createNotificationChannels() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = getSystemService(NotificationManager::class.java) ?: return
            val downloadChannel = NotificationChannel(
                CHANNEL_DOWNLOADS,
                "Clip Downloads",
                NotificationManager.IMPORTANCE_LOW,
            ).apply {
                description = "Active download progress and completion status"
                setShowBadge(false)
            }
            val overlayChannel = NotificationChannel(
                CHANNEL_OVERLAY,
                "Floating Quick-Paste Window",
                NotificationManager.IMPORTANCE_MIN,
            ).apply {
                description = "Keeps the Floating Quick-Paste overlay active over other apps"
                setShowBadge(false)
            }
            nm.createNotificationChannel(downloadChannel)
            nm.createNotificationChannel(overlayChannel)
        }
    }

    companion object {
        const val CHANNEL_DOWNLOADS = "clip_downloads_channel"
        const val CHANNEL_OVERLAY = "clip_floating_overlay_channel"

        @Volatile
        lateinit var instance: ClipDownloaderApp
            private set
    }
}
