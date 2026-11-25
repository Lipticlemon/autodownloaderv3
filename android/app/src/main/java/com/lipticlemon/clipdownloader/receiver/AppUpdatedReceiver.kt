package com.lipticlemon.clipdownloader.receiver

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.lipticlemon.clipdownloader.ClipDownloaderApp
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch

/**
 * Triggered automatically by Android immediately when Clip Downloader finishes installing
 * or updating to a new version (`ACTION_MY_PACKAGE_REPLACED`). Purges old cached update APKs
 * and orphaned temporary files without any manual user action.
 */
class AppUpdatedReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        if (intent?.action != Intent.ACTION_MY_PACKAGE_REPLACED) return
        val pending = goAsync()
        CoroutineScope(Dispatchers.IO).launch {
            try {
                val app = context.applicationContext as? ClipDownloaderApp ?: return@launch
                app.repository.cleanupOldUpdateFiles()
            } finally {
                pending.finish()
            }
        }
    }
}
