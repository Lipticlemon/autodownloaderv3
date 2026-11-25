package com.lipticlemon.clipdownloader.service

import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import com.lipticlemon.clipdownloader.ClipDownloaderApp
import com.lipticlemon.clipdownloader.MainActivity
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.launch

class DownloadForegroundService : Service() {
    private val serviceScope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private var observerJob: Job? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        val initial = buildNotification("Preparing download...", 0, true)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIF_ID, initial, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
        } else {
            startForeground(NOTIF_ID, initial)
        }

        observerJob = serviceScope.launch {
            val nm = getSystemService(NotificationManager::class.java)
            DownloadCoordinator.state.collectLatest { st ->
                val p = st.progress
                val text = if (p.isActive) {
                    "${p.stage} (${p.percent.toInt()}%) · ${p.detail}"
                } else {
                    p.detail.ifBlank { "Idle" }
                }
                nm?.notify(NOTIF_ID, buildNotification(text, p.percent.toInt(), p.isActive))
            }
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_CANCEL) {
            DownloadCoordinator.cancelActiveDownload()
        }
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        observerJob?.cancel()
        serviceScope.cancel()
        super.onDestroy()
    }

    private fun buildNotification(detail: String, percent: Int, active: Boolean): Notification {
        val openIntent = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_NEW_TASK
            },
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val cancelIntent = PendingIntent.getService(
            this,
            1,
            Intent(this, DownloadForegroundService::class.java).apply { action = ACTION_CANCEL },
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )

        return NotificationCompat.Builder(this, ClipDownloaderApp.CHANNEL_DOWNLOADS)
            .setSmallIcon(android.R.drawable.stat_sys_download)
            .setContentTitle("Clip Downloader")
            .setContentText(detail)
            .setOngoing(active)
            .setOnlyAlertOnce(true)
            .setContentIntent(openIntent)
            .setProgress(100, percent.coerceIn(0, 100), active && percent <= 0)
            .apply {
                if (active) {
                    addAction(android.R.drawable.ic_menu_close_clear_cancel, "Cancel", cancelIntent)
                }
            }
            .build()
    }

    companion object {
        private const val NOTIF_ID = 4101
        const val ACTION_CANCEL = "com.lipticlemon.clipdownloader.ACTION_CANCEL_DOWNLOAD"
    }
}
