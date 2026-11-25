package com.lipticlemon.clipdownloader.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.ContentPaste
import androidx.compose.material.icons.rounded.DeleteOutline
import androidx.compose.material.icons.rounded.Download
import androidx.compose.material.icons.rounded.Folder
import androidx.compose.material.icons.rounded.PictureInPictureAlt
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.Stop
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.lipticlemon.clipdownloader.engine.AppLogic
import com.lipticlemon.clipdownloader.model.DownloaderTab
import com.lipticlemon.clipdownloader.model.HistoryEntry
import com.lipticlemon.clipdownloader.model.PlatformFilter
import com.lipticlemon.clipdownloader.service.CoordinatorState
import com.lipticlemon.clipdownloader.ui.UiState
import com.lipticlemon.clipdownloader.ui.theme.AccentEmerald
import com.lipticlemon.clipdownloader.ui.theme.AccentRose

@Composable
fun DownloaderScreen(
    ui: UiState,
    coord: CoordinatorState,
    onSelectPlatform: (PlatformFilter) -> Unit,
    onUpdateDraft: (String) -> Unit,
    onPasteFromClipboard: (String) -> Unit,
    onUpdateCustomName: (String) -> Unit,
    onUpdateTrimStart: (String) -> Unit,
    onUpdateTrimEnd: (String) -> Unit,
    onSetQuality: (Int) -> Unit,
    onToggleAudioOnly: (Boolean) -> Unit,
    onTogglePlaylist: (Boolean) -> Unit,
    onToggleH264: (Boolean) -> Unit,
    onToggleAutoDownloadOnPaste: (Boolean) -> Unit,
    onSelectSlot: (Int) -> Unit,
    onStartDownload: (Boolean) -> Unit,
    onCancelDownload: () -> Unit,
    onSelectTab: (DownloaderTab) -> Unit,
    onRemoveQueueItem: (String) -> Unit,
    onClearCompletedQueue: () -> Unit,
    onClearLogs: () -> Unit,
    onLaunchFloating: () -> Unit,
    onDismissFloatingGuide: () -> Unit,
    onPlayHistoryFile: (HistoryEntry) -> Unit,
) {
    val settings = coord.settings
    val uiPrefs = settings.ui
    val clipboard = LocalClipboardManager.current
    val draft = ui.platformDrafts[ui.activePlatform].orEmpty()
    val cardPad = if (uiPrefs.compactLayout) 12.dp else 16.dp

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 16.dp, vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(if (uiPrefs.compactLayout) 10.dp else 14.dp),
    ) {
        // Floating Quick-Paste Window Explainer Callout
        if (uiPrefs.showFloatingGuide) {
            Card(
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.primaryContainer.copy(alpha = 0.55f)),
                shape = RoundedCornerShape(16.dp),
                modifier = Modifier.fillMaxWidth(),
            ) {
                Row(
                    modifier = Modifier.padding(cardPad),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    Icon(
                        imageVector = Icons.Rounded.PictureInPictureAlt,
                        contentDescription = null,
                        tint = MaterialTheme.colorScheme.primary,
                        modifier = Modifier.size(28.dp),
                    )
                    Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text("Floating Quick-Paste Window", style = MaterialTheme.typography.titleMedium)
                        Text(
                            text = "Float a draggable paste bar over YouTube, TikTok, Instagram, or X to grab clips without switching apps.",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                        Spacer(Modifier.height(4.dp))
                        Button(
                            onClick = onLaunchFloating,
                            shape = RoundedCornerShape(10.dp),
                            modifier = Modifier.height(38.dp),
                        ) {
                            Text(if (coord.isFloatingRunning) "Close Floating Window" else "Open Floating Window")
                        }
                    }
                    IconButton(onClick = onDismissFloatingGuide) {
                        Icon(Icons.Rounded.Close, contentDescription = "Dismiss guide", modifier = Modifier.size(18.dp))
                    }
                }
            }
        }

        // Platform Filter Tabs (with independent drafts)
        if (uiPrefs.showPlatformTabs) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                PlatformFilter.entries.forEach { platform ->
                    FilterChip(
                        selected = ui.activePlatform == platform,
                        onClick = { onSelectPlatform(platform) },
                        label = { Text(platform.label) },
                    )
                }
            }
        }

        // Main Download Input Card
        Card(
            colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
            shape = RoundedCornerShape(18.dp),
            modifier = Modifier.fillMaxWidth(),
        ) {
            Column(
                modifier = Modifier.padding(cardPad),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        text = if (ui.activePlatform == PlatformFilter.ALL) "Paste Video Link(s)" else "${ui.activePlatform.label} Link(s)",
                        style = MaterialTheme.typography.titleMedium,
                    )
                    TextButton(
                        onClick = {
                            val text = clipboard.getText()?.text.orEmpty()
                            onPasteFromClipboard(text)
                        }
                    ) {
                        Icon(Icons.Rounded.ContentPaste, contentDescription = null, modifier = Modifier.size(16.dp))
                        Spacer(Modifier.size(6.dp))
                        Text("Paste")
                    }
                }

                OutlinedTextField(
                    value = draft,
                    onValueChange = onUpdateDraft,
                    placeholder = { Text("Paste one link or multiple links (one per line)...") },
                    minLines = 2,
                    maxLines = 4,
                    modifier = Modifier.fillMaxWidth(),
                )

                // Auto-download on paste toggle right in Downloader section
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text("Auto-download when pasted", style = MaterialTheme.typography.bodyMedium)
                        Text(
                            text = "Start downloading immediately when you tap Paste or share a link.",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    Switch(
                        checked = uiPrefs.downloaderAutoDownload,
                        onCheckedChange = onToggleAutoDownloadOnPaste,
                    )
                }

                HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)

                // Quality & Format Controls
                Text("Quality & Output", style = MaterialTheme.typography.labelLarge)
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    listOf(0 to "Best", 1 to "1080p", 2 to "720p").forEach { (idx, label) ->
                        val selected = !settings.audioOnly && settings.quality == idx
                        FilterChip(
                            selected = selected,
                            onClick = {
                                if (settings.audioOnly) onToggleAudioOnly(false)
                                onSetQuality(idx)
                            },
                            label = { Text(label) },
                            modifier = Modifier.weight(1f),
                        )
                    }
                    FilterChip(
                        selected = settings.audioOnly,
                        onClick = { onToggleAudioOnly(!settings.audioOnly) },
                        label = { Text("MP3") },
                        modifier = Modifier.weight(1f),
                    )
                }

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    Row(
                        modifier = Modifier.weight(1f),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        Text("Editor-Ready H.264", style = MaterialTheme.typography.bodySmall)
                        Switch(
                            checked = settings.h264Compat,
                            onCheckedChange = onToggleH264,
                            enabled = !settings.audioOnly,
                        )
                    }
                    Row(
                        modifier = Modifier.weight(1f),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        Text("Playlist", style = MaterialTheme.typography.bodySmall)
                        Switch(
                            checked = settings.playlist,
                            onCheckedChange = onTogglePlaylist,
                        )
                    }
                }

                // Custom File Name + Pre-download Trim Start/End
                if (uiPrefs.showTrimControls) {
                    OutlinedTextField(
                        value = ui.customFileName,
                        onValueChange = onUpdateCustomName,
                        label = { Text("Custom file name (optional)") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        OutlinedTextField(
                            value = ui.trimStart,
                            onValueChange = onUpdateTrimStart,
                            label = { Text("Trim start") },
                            placeholder = { Text("0:10") },
                            singleLine = true,
                            modifier = Modifier.weight(1f),
                        )
                        OutlinedTextField(
                            value = ui.trimEnd,
                            onValueChange = onUpdateTrimEnd,
                            label = { Text("Trim end") },
                            placeholder = { Text("0:45") },
                            singleLine = true,
                            modifier = Modifier.weight(1f),
                        )
                    }
                }

                // 5 Folder Slots Switcher
                if (uiPrefs.showFolderSlots) {
                    Text("Save to Folder Slot", style = MaterialTheme.typography.labelLarge)
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        settings.folderNames.forEachIndexed { idx, name ->
                            FilterChip(
                                selected = settings.activeSlot == idx,
                                onClick = { onSelectSlot(idx) },
                                leadingIcon = {
                                    Icon(Icons.Rounded.Folder, contentDescription = null, modifier = Modifier.size(16.dp))
                                },
                                label = { Text(name, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                            )
                        }
                    }
                }

                // Primary Actions
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    Button(
                        onClick = { onStartDownload(true) },
                        enabled = draft.isNotBlank(),
                        modifier = Modifier
                            .weight(1.3f)
                            .height(48.dp),
                        shape = RoundedCornerShape(12.dp),
                    ) {
                        Icon(Icons.Rounded.Download, contentDescription = null, modifier = Modifier.size(18.dp))
                        Spacer(Modifier.size(8.dp))
                        Text("Download")
                    }
                    OutlinedButton(
                        onClick = { onStartDownload(false) },
                        enabled = draft.isNotBlank(),
                        modifier = Modifier
                            .weight(0.9f)
                            .height(48.dp),
                        shape = RoundedCornerShape(12.dp),
                    ) {
                        Icon(Icons.Rounded.Add, contentDescription = null, modifier = Modifier.size(18.dp))
                        Spacer(Modifier.size(4.dp))
                        Text("Queue")
                    }
                    if (coord.progress.isActive) {
                        Button(
                            onClick = onCancelDownload,
                            colors = ButtonDefaults.buttonColors(containerColor = AccentRose),
                            modifier = Modifier.height(48.dp),
                            shape = RoundedCornerShape(12.dp),
                        ) {
                            Icon(Icons.Rounded.Stop, contentDescription = "Cancel")
                        }
                    }
                }
            }
        }

        // Live Progress Card
        if (coord.progress.isActive || coord.progress.stage != "Idle") {
            Card(
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                shape = RoundedCornerShape(16.dp),
                modifier = Modifier.fillMaxWidth(),
            ) {
                Column(
                    modifier = Modifier.padding(cardPad),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        Text(coord.progress.stage, style = MaterialTheme.typography.titleMedium)
                        Text(
                            text = "${coord.progress.percent.toInt()}%",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.primary,
                        )
                    }
                    LinearProgressIndicator(
                        progress = { (coord.progress.percent / 100f).coerceIn(0f, 1f) },
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(7.dp)
                            .clip(RoundedCornerShape(4.dp)),
                    )
                    if (coord.progress.detail.isNotBlank()) {
                        Text(
                            text = coord.progress.detail,
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                }
            }
        }

        // Queue / History / Engine Details Tabs
        val visibleTabs = buildList {
            add(DownloaderTab.QUEUE)
            if (uiPrefs.showHistoryTab) add(DownloaderTab.HISTORY)
            if (uiPrefs.showEngineLogs) add(DownloaderTab.LOGS)
        }
        val effectiveTab = if (ui.activeDownloaderTab in visibleTabs) ui.activeDownloaderTab else DownloaderTab.QUEUE

        Card(
            colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
            shape = RoundedCornerShape(18.dp),
            modifier = Modifier.fillMaxWidth(),
        ) {
            Column(modifier = Modifier.padding(cardPad), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    visibleTabs.forEach { tab ->
                        val label = when (tab) {
                            DownloaderTab.QUEUE -> "Queue (${coord.queue.size})"
                            DownloaderTab.HISTORY -> "History (${coord.history.size})"
                            DownloaderTab.LOGS -> "Engine Details"
                        }
                        FilterChip(
                            selected = effectiveTab == tab,
                            onClick = { onSelectTab(tab) },
                            label = { Text(label) },
                        )
                    }
                }

                when (effectiveTab) {
                    DownloaderTab.QUEUE -> {
                        if (coord.queue.isEmpty()) {
                            Text(
                                text = "Queue is empty. Paste links above or share videos from YouTube, TikTok, or Instagram.",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        } else {
                            if (coord.queue.any { it.status == "done" || it.status == "failed" || it.status == "cancelled" }) {
                                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                                    TextButton(onClick = onClearCompletedQueue) { Text("Clear finished") }
                                }
                            }
                            coord.queue.forEach { item ->
                                Row(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .border(1.dp, MaterialTheme.colorScheme.outlineVariant, RoundedCornerShape(12.dp))
                                        .padding(10.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                                ) {
                                    Column(modifier = Modifier.weight(1f)) {
                                        Text(
                                            text = item.request.customName.ifBlank { item.request.url },
                                            style = MaterialTheme.typography.bodyMedium,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis,
                                        )
                                        Text(
                                            text = "${item.status.uppercase()} · ${item.request.slotName} · ${if (item.request.audioOnly) "MP3" else "MP4"}",
                                            style = MaterialTheme.typography.labelSmall,
                                            color = when (item.status) {
                                                "done" -> AccentEmerald
                                                "failed", "cancelled" -> AccentRose
                                                "running" -> MaterialTheme.colorScheme.primary
                                                else -> MaterialTheme.colorScheme.onSurfaceVariant
                                            },
                                        )
                                        if (item.error.isNotBlank()) {
                                            Text(
                                                text = item.error,
                                                style = MaterialTheme.typography.bodySmall,
                                                color = AccentRose,
                                            )
                                        }
                                    }
                                    if (item.status != "running") {
                                        IconButton(onClick = { onRemoveQueueItem(item.id) }) {
                                            Icon(Icons.Rounded.DeleteOutline, contentDescription = "Remove")
                                        }
                                    }
                                }
                            }
                        }
                    }

                    DownloaderTab.HISTORY -> {
                        if (coord.history.isEmpty()) {
                            Text(
                                text = "No completed downloads yet.",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        } else {
                            coord.history.take(20).forEach { entry ->
                                Row(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .clip(RoundedCornerShape(12.dp))
                                        .clickable { onPlayHistoryFile(entry) }
                                        .border(1.dp, MaterialTheme.colorScheme.outlineVariant, RoundedCornerShape(12.dp))
                                        .padding(10.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                                ) {
                                    Icon(
                                        Icons.Rounded.PlayArrow,
                                        contentDescription = null,
                                        tint = MaterialTheme.colorScheme.primary,
                                    )
                                    Column(modifier = Modifier.weight(1f)) {
                                        Text(
                                            text = entry.title,
                                            style = MaterialTheme.typography.bodyMedium,
                                            fontWeight = FontWeight.Medium,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis,
                                        )
                                        Text(
                                            text = "${entry.format} · ${entry.quality} · ${AppLogic.formatDuration(entry.durationSeconds)} · ${AppLogic.formatBytes(entry.fileSize)} · ${entry.slotName}",
                                            style = MaterialTheme.typography.bodySmall,
                                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis,
                                        )
                                    }
                                }
                            }
                        }
                    }

                    DownloaderTab.LOGS -> {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Text("Media Core Output", style = MaterialTheme.typography.labelMedium)
                            TextButton(onClick = onClearLogs) { Text("Clear") }
                        }
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(10.dp))
                                .background(MaterialTheme.colorScheme.surfaceVariant)
                                .padding(10.dp),
                        ) {
                            Text(
                                text = if (coord.logs.isEmpty()) {
                                    "Media Core ready. Output details will appear here during downloads."
                                } else {
                                    coord.logs.takeLast(40).joinToString("\n")
                                },
                                style = MaterialTheme.typography.labelSmall,
                                fontFamily = FontFamily.Monospace,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                    }
                }
            }
        }

        Spacer(Modifier.height(16.dp))
    }
}
