package com.lipticlemon.clipdownloader.service

import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.SystemClock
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
    private var lastNotifyMs = 0L
    private var lastNotifiedKey = ""
    private var foregroundEntered = false

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        ensureForegroundSafe("Preparing download...", 0, true)

        observerJob = serviceScope.launch {
            val nm = getSystemService(NotificationManager::class.java)
            DownloadCoordinator.state.collectLatest { st ->
                val p = st.progress
                val pct = p.percent.toInt().coerceIn(0, 100)
                val key = "${p.isActive}|${p.stage}|$pct"
                val now = SystemClock.elapsedRealtime()
                if (key == lastNotifiedKey && (now - lastNotifyMs) < 1000L) return@collectLatest
                if (p.isActive && (now - lastNotifyMs) < 350L && pct in 1..99) return@collectLatest
                lastNotifiedKey = key
                lastNotifyMs = now

                val text = if (p.isActive) {
                    "${p.stage} ($pct%) · ${p.detail}"
                } else {
                    p.detail.ifBlank { "Idle" }
                }
                runCatching {
                    nm?.notify(NOTIF_ID, buildNotification(text, pct, p.isActive))
                }
            }
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (!foregroundEntered) {
            ensureForegroundSafe("Preparing download...", 0, true)
        }
        when (intent?.action) {
            ACTION_CANCEL -> {
                DownloadCoordinator.cancelActiveDownload()
                stopSelfCleanly()
            }
            ACTION_STOP -> {
                stopSelfCleanly()
            }
        }
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        observerJob?.cancel()
        serviceScope.cancel()
        super.onDestroy()
    }

    private fun ensureForegroundSafe(detail: String, percent: Int, active: Boolean) {
        val notif = buildNotification(detail, percent, active)
        val ok = runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(NOTIF_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
            } else {
                startForeground(NOTIF_ID, notif)
            }
            true
        }.getOrDefault(false)
        foregroundEntered = ok
        if (!ok) {
            // Never crash the process if Android 14/15 or OEM policy blocks foreground elevation
            runCatching { stopSelf() }
        }
    }

    private fun stopSelfCleanly() {
        runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                stopForeground(STOP_FOREGROUND_REMOVE)
            } else {
                @Suppress("DEPRECATION")
                stopForeground(true)
            }
        }
        stopSelf()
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
        const val ACTION_STOP = "com.lipticlemon.clipdownloader.ACTION_STOP_DOWNLOAD_SERVICE"
    }
}
