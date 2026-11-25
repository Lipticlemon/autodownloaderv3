package com.lipticlemon.clipdownloader.receiver

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import android.provider.Settings
import com.lipticlemon.clipdownloader.ClipDownloaderApp
import com.lipticlemon.clipdownloader.service.FloatingQuickPasteService
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch

/**
 * Handles Android device boot startup when "Start automatically when device boots"
 * is enabled in Settings, mirroring Windows v2 auto-startup behavior.
 */
class BootStartupReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        val action = intent?.action ?: return
        if (action != Intent.ACTION_BOOT_COMPLETED && action != Intent.ACTION_LOCKED_BOOT_COMPLETED) {
            return
        }
        val pending = goAsync()
        CoroutineScope(Dispatchers.IO).launch {
            try {
                val app = context.applicationContext as? ClipDownloaderApp ?: return@launch
                val settings = app.repository.loadSettings()
                if (settings.launchOnStartup && Settings.canDrawOverlays(context)) {
                    val overlayIntent = Intent(context, FloatingQuickPasteService::class.java)
                    runCatching {
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                            context.startForegroundService(overlayIntent)
                        } else {
                            context.startService(overlayIntent)
                        }
                    }
                }
            } finally {
                pending.finish()
            }
        }
    }
}
