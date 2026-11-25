package com.lipticlemon.clipdownloader.ui.screens

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.Clear
import androidx.compose.material.icons.rounded.ContentCut
import androidx.compose.material.icons.rounded.ContentPaste
import androidx.compose.material.icons.rounded.DeleteOutline
import androidx.compose.material.icons.rounded.Download
import androidx.compose.material.icons.rounded.ExpandLess
import androidx.compose.material.icons.rounded.ExpandMore
import androidx.compose.material.icons.rounded.Folder
import androidx.compose.material.icons.rounded.FolderOpen
import androidx.compose.material.icons.rounded.PictureInPictureAlt
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.Stop
import androidx.compose.material.icons.rounded.Tune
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
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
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
import com.lipticlemon.clipdownloader.model.LibraryVideo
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
    onRetryQueueItem: (String) -> Unit,
    onRetryLastFailed: () -> Unit,
    onClearCompletedQueue: () -> Unit,
    onClearLogs: () -> Unit,
    onLaunchFloating: () -> Unit,
    onDismissFloatingGuide: () -> Unit,
    onPlayHistoryFile: (HistoryEntry) -> Unit,
    onOpenCompletedVideo: (String) -> Unit,
    onShowCompletedFolder: (LibraryVideo) -> Unit,
) {
    val settings = coord.settings
    val uiPrefs = settings.ui
    val clipboard = LocalClipboardManager.current
    val draft = ui.platformDrafts[ui.activePlatform].orEmpty()
    val cardPad = if (uiPrefs.compactLayout) 12.dp else 16.dp
    var optionsExpanded by rememberSaveable { mutableStateOf(false) }

    val activeSlotName = settings.folderNames.getOrElse(settings.activeSlot) { "Default" }
    val formatSummary = when {
        settings.audioOnly -> "MP3 Audio"
        settings.quality == 1 -> "1080p MP4"
        settings.quality == 2 -> "720p MP4"
        else -> "Best MP4"
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 16.dp, vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(if (uiPrefs.compactLayout) 10.dp else 14.dp),
    ) {
        // Platform Quick Filter (horizontally scrollable, zero clipping)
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
                        label = {
                            Text(
                                text = platform.label,
                                maxLines = 1,
                                softWrap = false,
                            )
                        },
                    )
                }
            }
        }

        // Primary Mobile-First Download Card
        Card(
            colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
            shape = RoundedCornerShape(20.dp),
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
                        text = if (ui.activePlatform == PlatformFilter.ALL) "Video Link" else "${ui.activePlatform.label} Link",
                        style = MaterialTheme.typography.titleMedium,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f),
                    )
                    OutlinedButton(
                        onClick = {
                            val text = clipboard.getText()?.text.orEmpty()
                            onPasteFromClipboard(text)
                        },
                        shape = RoundedCornerShape(10.dp),
                        contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp),
                        modifier = Modifier.heightIn(min = 36.dp),
                    ) {
                        Icon(Icons.Rounded.ContentPaste, contentDescription = null, modifier = Modifier.size(16.dp))
                        Spacer(Modifier.size(6.dp))
                        Text("Paste", maxLines = 1, softWrap = false)
                    }
                }

                OutlinedTextField(
                    value = draft,
                    onValueChange = onUpdateDraft,
                    placeholder = {
                        Text(
                            text = "Paste a YouTube, TikTok, Instagram, or X link...",
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis,
                        )
                    },
                    trailingIcon = if (draft.isNotEmpty()) {
                        {
                            IconButton(onClick = { onUpdateDraft("") }) {
                                Icon(Icons.Rounded.Clear, contentDescription = "Clear link")
                            }
                        }
                    } else null,
                    minLines = 2,
                    maxLines = 4,
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier.fillMaxWidth(),
                )

                // Mobile Segmented Format & Quality Selector (never clips at 320dp-430dp)
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(
                        text = "Format & Quality",
                        style = MaterialTheme.typography.labelLarge,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    Surface(
                        color = MaterialTheme.colorScheme.surfaceVariant,
                        shape = RoundedCornerShape(12.dp),
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(4.dp),
                            horizontalArrangement = Arrangement.spacedBy(4.dp),
                        ) {
                            val options = listOf(
                                Triple("Best", !settings.audioOnly && settings.quality == 0) {
                                    if (settings.audioOnly) onToggleAudioOnly(false)
                                    onSetQuality(0)
                                },
                                Triple("1080p", !settings.audioOnly && settings.quality == 1) {
                                    if (settings.audioOnly) onToggleAudioOnly(false)
                                    onSetQuality(1)
                                },
                                Triple("720p", !settings.audioOnly && settings.quality == 2) {
                                    if (settings.audioOnly) onToggleAudioOnly(false)
                                    onSetQuality(2)
                                },
                                Triple("MP3", settings.audioOnly) {
                                    onToggleAudioOnly(!settings.audioOnly)
                                },
                            )
                            options.forEach { (label, selected, onClick) ->
                                Surface(
                                    onClick = onClick,
                                    color = if (selected) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.surfaceVariant,
                                    contentColor = if (selected) MaterialTheme.colorScheme.onPrimary else MaterialTheme.colorScheme.onSurfaceVariant,
                                    shape = RoundedCornerShape(9.dp),
                                    modifier = Modifier
                                        .weight(1f)
                                        .heightIn(min = 42.dp),
                                ) {
                                    Box(
                                        contentAlignment = Alignment.Center,
                                        modifier = Modifier.padding(horizontal = 4.dp, vertical = 8.dp),
                                    ) {
                                        Text(
                                            text = label,
                                            style = MaterialTheme.typography.labelLarge,
                                            maxLines = 1,
                                            softWrap = false,
                                        )
                                    }
                                }
                            }
                        }
                    }
                }

                // Primary Mobile CTA: Big thumb-friendly full-width Download button
                Button(
                    onClick = { onStartDownload(true) },
                    enabled = draft.isNotBlank(),
                    shape = RoundedCornerShape(14.dp),
                    contentPadding = PaddingValues(horizontal = 16.dp, vertical = 14.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(min = 52.dp),
                ) {
                    Icon(Icons.Rounded.Download, contentDescription = null, modifier = Modifier.size(20.dp))
                    Spacer(Modifier.size(8.dp))
                    Text(
                        text = if (settings.audioOnly) "Download MP3 Audio" else "Download Video",
                        style = MaterialTheme.typography.titleMedium,
                        maxLines = 1,
                        softWrap = false,
                    )
                }

                // Secondary Actions Row: Queue + Floating Bar (comfortable mobile padding, zero clipping)
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    OutlinedButton(
                        onClick = { onStartDownload(false) },
                        enabled = draft.isNotBlank(),
                        shape = RoundedCornerShape(12.dp),
                        contentPadding = PaddingValues(horizontal = 10.dp, vertical = 10.dp),
                        modifier = Modifier
                            .weight(1f)
                            .heightIn(min = 44.dp),
                    ) {
                        Icon(Icons.Rounded.Add, contentDescription = null, modifier = Modifier.size(17.dp))
                        Spacer(Modifier.size(6.dp))
                        Text("Add to Queue", maxLines = 1, softWrap = false, overflow = TextOverflow.Ellipsis)
                    }
                    OutlinedButton(
                        onClick = onLaunchFloating,
                        shape = RoundedCornerShape(12.dp),
                        contentPadding = PaddingValues(horizontal = 10.dp, vertical = 10.dp),
                        border = if (coord.isFloatingRunning) {
                            BorderStroke(1.dp, MaterialTheme.colorScheme.primary)
                        } else {
                            ButtonDefaults.outlinedButtonBorder(enabled = true)
                        },
                        modifier = Modifier
                            .weight(1f)
                            .heightIn(min = 44.dp),
                    ) {
                        Icon(
                            Icons.Rounded.PictureInPictureAlt,
                            contentDescription = null,
                            modifier = Modifier.size(17.dp),
                            tint = if (coord.isFloatingRunning) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurface,
                        )
                        Spacer(Modifier.size(6.dp))
                        Text(
                            text = if (coord.isFloatingRunning) "Close Float" else "Floating Bar",
                            maxLines = 1,
                            softWrap = false,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                }
            }
        }

        // Live Download Progress / Completion Card
        if (coord.progress.isActive || coord.progress.stage != "Idle") {
            val isFailed = coord.progress.stage.equals("Failed", ignoreCase = true)
            val isCompleted = coord.progress.stage.equals("Completed", ignoreCase = true)
            val completedVideo = coord.lastCompletedVideoId?.let { id ->
                coord.library.firstOrNull { it.id == id }
            }

            Card(
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                shape = RoundedCornerShape(18.dp),
                modifier = Modifier.fillMaxWidth(),
            ) {
                Column(
                    modifier = Modifier.padding(cardPad),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            text = coord.progress.stage,
                            style = MaterialTheme.typography.titleMedium,
                            color = when {
                                isFailed -> AccentRose
                                isCompleted -> AccentEmerald
                                else -> MaterialTheme.colorScheme.onSurface
                            },
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.weight(1f),
                        )
                        Text(
                            text = "${coord.progress.percent.toInt()}%",
                            style = MaterialTheme.typography.labelLarge,
                            color = if (isFailed) AccentRose else MaterialTheme.colorScheme.primary,
                            maxLines = 1,
                            softWrap = false,
                        )
                    }

                    LinearProgressIndicator(
                        progress = { (coord.progress.percent / 100f).coerceIn(0f, 1f) },
                        color = when {
                            isFailed -> AccentRose
                            isCompleted -> AccentEmerald
                            else -> MaterialTheme.colorScheme.primary
                        },
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(8.dp)
                            .clip(RoundedCornerShape(4.dp)),
                    )

                    if (coord.progress.detail.isNotBlank()) {
                        Text(
                            text = coord.progress.detail,
                            style = MaterialTheme.typography.bodySmall,
                            color = if (isFailed) AccentRose else MaterialTheme.colorScheme.onSurfaceVariant,
                            maxLines = 3,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }

                    if (coord.progress.isActive) {
                        Button(
                            onClick = onCancelDownload,
                            colors = ButtonDefaults.buttonColors(containerColor = AccentRose),
                            shape = RoundedCornerShape(12.dp),
                            contentPadding = PaddingValues(horizontal = 14.dp, vertical = 10.dp),
                            modifier = Modifier
                                .fillMaxWidth()
                                .heightIn(min = 44.dp),
                        ) {
                            Icon(Icons.Rounded.Stop, contentDescription = null, modifier = Modifier.size(18.dp))
                            Spacer(Modifier.size(6.dp))
                            Text("Cancel Download", maxLines = 1, softWrap = false)
                        }
                    } else if (isCompleted && completedVideo != null) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(10.dp),
                        ) {
                            Button(
                                onClick = { onOpenCompletedVideo(completedVideo.id) },
                                shape = RoundedCornerShape(12.dp),
                                contentPadding = PaddingValues(horizontal = 12.dp, vertical = 10.dp),
                                modifier = Modifier
                                    .weight(1f)
                                    .heightIn(min = 44.dp),
                            ) {
                                Icon(Icons.Rounded.ContentCut, contentDescription = null, modifier = Modifier.size(16.dp))
                                Spacer(Modifier.size(6.dp))
                                Text("Play & Trim", maxLines = 1, softWrap = false)
                            }
                            OutlinedButton(
                                onClick = { onShowCompletedFolder(completedVideo) },
                                shape = RoundedCornerShape(12.dp),
                                contentPadding = PaddingValues(horizontal = 12.dp, vertical = 10.dp),
                                modifier = Modifier
                                    .weight(1f)
                                    .heightIn(min = 44.dp),
                            ) {
                                Icon(Icons.Rounded.FolderOpen, contentDescription = null, modifier = Modifier.size(16.dp))
                                Spacer(Modifier.size(6.dp))
                                Text("Folder", maxLines = 1, softWrap = false)
                            }
                        }
                    } else if (isFailed && coord.queue.any { it.status == "failed" || it.status == "cancelled" }) {
                        OutlinedButton(
                            onClick = onRetryLastFailed,
                            shape = RoundedCornerShape(12.dp),
                            contentPadding = PaddingValues(horizontal = 14.dp, vertical = 10.dp),
                            modifier = Modifier
                                .fillMaxWidth()
                                .heightIn(min = 44.dp),
                        ) {
                            Icon(Icons.Rounded.Refresh, contentDescription = null, modifier = Modifier.size(17.dp))
                            Spacer(Modifier.size(6.dp))
                            Text("Retry Download", maxLines = 1, softWrap = false)
                        }
                    }
                }
            }
        }

        // Collapsible Download Options Accordion (keeps mobile UI uncluttered!)
        Card(
            colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
            shape = RoundedCornerShape(18.dp),
            modifier = Modifier.fillMaxWidth(),
        ) {
            Column(modifier = Modifier.fillMaxWidth()) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clickable { optionsExpanded = !optionsExpanded }
                        .padding(cardPad),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    Icon(
                        imageVector = Icons.Rounded.Tune,
                        contentDescription = null,
                        tint = MaterialTheme.colorScheme.primary,
                        modifier = Modifier.size(20.dp),
                    )
                    Column(modifier = Modifier.weight(1f)) {
                        Text("Download Options", style = MaterialTheme.typography.titleMedium)
                        Text(
                            text = "$formatSummary · $activeSlotName${if (settings.playlist) " · Playlist" else ""}${if (uiPrefs.downloaderAutoDownload) " · Auto-go" else ""}",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                    Icon(
                        imageVector = if (optionsExpanded) Icons.Rounded.ExpandLess else Icons.Rounded.ExpandMore,
                        contentDescription = if (optionsExpanded) "Collapse options" else "Expand options",
                    )
                }

                AnimatedVisibility(visible = optionsExpanded) {
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(start = cardPad, end = cardPad, bottom = cardPad),
                        verticalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)

                        // Folder Slot Picker
                        if (uiPrefs.showFolderSlots) {
                            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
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
                                            label = {
                                                Text(name, maxLines = 1, softWrap = false, overflow = TextOverflow.Ellipsis)
                                            },
                                        )
                                    }
                                }
                            }
                        }

                        // Custom File Name + Pre-download Trim Start/End
                        if (uiPrefs.showTrimControls) {
                            OutlinedTextField(
                                value = ui.customFileName,
                                onValueChange = onUpdateCustomName,
                                label = { Text("Custom file name (optional)") },
                                singleLine = true,
                                shape = RoundedCornerShape(12.dp),
                                modifier = Modifier.fillMaxWidth(),
                            )
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.spacedBy(10.dp),
                            ) {
                                OutlinedTextField(
                                    value = ui.trimStart,
                                    onValueChange = onUpdateTrimStart,
                                    label = { Text("Start") },
                                    placeholder = { Text("0:10") },
                                    singleLine = true,
                                    shape = RoundedCornerShape(12.dp),
                                    modifier = Modifier.weight(1f),
                                )
                                OutlinedTextField(
                                    value = ui.trimEnd,
                                    onValueChange = onUpdateTrimEnd,
                                    label = { Text("End") },
                                    placeholder = { Text("0:45") },
                                    singleLine = true,
                                    shape = RoundedCornerShape(12.dp),
                                    modifier = Modifier.weight(1f),
                                )
                            }
                        }

                        // Full-width switches (NEVER two switches side-by-side on mobile!)
                        MobileOptionSwitchRow(
                            title = "Auto-download on paste",
                            subtitle = "Start immediately when tapping Paste or sharing a link.",
                            checked = uiPrefs.downloaderAutoDownload,
                            onCheckedChange = onToggleAutoDownloadOnPaste,
                        )
                        MobileOptionSwitchRow(
                            title = "Editor-Ready H.264 MP4",
                            subtitle = "Prefer H.264 streams for instant compatibility in mobile editors.",
                            checked = settings.h264Compat,
                            enabled = !settings.audioOnly,
                            onCheckedChange = onToggleH264,
                        )
                        MobileOptionSwitchRow(
                            title = "Download entire playlist",
                            subtitle = "Grab all videos when pasting a playlist link (licensed).",
                            checked = settings.playlist,
                            onCheckedChange = onTogglePlaylist,
                        )
                    }
                }
            }
        }

        // Compact Dismissible Floating Quick-Paste Tip (clean full-width action, zero squishing)
        if (uiPrefs.showFloatingGuide && !coord.isFloatingRunning) {
            Card(
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.primaryContainer.copy(alpha = 0.48f)),
                shape = RoundedCornerShape(16.dp),
                modifier = Modifier.fillMaxWidth(),
            ) {
                Column(
                    modifier = Modifier.padding(14.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            modifier = Modifier.weight(1f),
                        ) {
                            Icon(
                                imageVector = Icons.Rounded.PictureInPictureAlt,
                                contentDescription = null,
                                tint = MaterialTheme.colorScheme.primary,
                                modifier = Modifier.size(20.dp),
                            )
                            Text(
                                text = "Tip: Floating Quick-Paste",
                                style = MaterialTheme.typography.titleMedium,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                        TextButton(
                            onClick = onDismissFloatingGuide,
                            contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp),
                        ) {
                            Text("Hide", maxLines = 1, softWrap = false)
                        }
                    }
                    Text(
                        text = "Keep a draggable paste bar over YouTube, TikTok, or Instagram so you can grab clips without switching apps.",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
        }

        // Activity Card (Queue / History / Logs) with clean full-width segmented tab bar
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
            Column(modifier = Modifier.padding(cardPad), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Surface(
                    color = MaterialTheme.colorScheme.surfaceVariant,
                    shape = RoundedCornerShape(12.dp),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(4.dp),
                        horizontalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        visibleTabs.forEach { tab ->
                            val label = when (tab) {
                                DownloaderTab.QUEUE -> "Queue (${coord.queue.size})"
                                DownloaderTab.HISTORY -> "History (${coord.history.size})"
                                DownloaderTab.LOGS -> "Logs"
                            }
                            val selected = effectiveTab == tab
                            Surface(
                                onClick = { onSelectTab(tab) },
                                color = if (selected) MaterialTheme.colorScheme.surface else MaterialTheme.colorScheme.surfaceVariant,
                                contentColor = if (selected) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
                                shape = RoundedCornerShape(9.dp),
                                modifier = Modifier
                                    .weight(1f)
                                    .heightIn(min = 40.dp),
                            ) {
                                Box(
                                    contentAlignment = Alignment.Center,
                                    modifier = Modifier.padding(horizontal = 6.dp, vertical = 8.dp),
                                ) {
                                    Text(
                                        text = label,
                                        style = MaterialTheme.typography.labelMedium,
                                        fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Medium,
                                        maxLines = 1,
                                        softWrap = false,
                                        overflow = TextOverflow.Ellipsis,
                                    )
                                }
                            }
                        }
                    }
                }

                when (effectiveTab) {
                    DownloaderTab.QUEUE -> {
                        if (coord.queue.isEmpty()) {
                            Text(
                                text = "Queue is empty. Paste a link above or share a video directly to Clip Downloader.",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        } else {
                            if (coord.queue.any { it.status == "done" || it.status == "failed" || it.status == "cancelled" }) {
                                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                                    TextButton(onClick = onClearCompletedQueue) {
                                        Text("Clear finished", maxLines = 1, softWrap = false)
                                    }
                                }
                            }
                            coord.queue.forEach { item ->
                                Row(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .border(1.dp, MaterialTheme.colorScheme.outlineVariant, RoundedCornerShape(12.dp))
                                        .padding(12.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                                ) {
                                    Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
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
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis,
                                        )
                                        if (item.error.isNotBlank()) {
                                            Text(
                                                text = item.error,
                                                style = MaterialTheme.typography.bodySmall,
                                                color = AccentRose,
                                                maxLines = 3,
                                                overflow = TextOverflow.Ellipsis,
                                            )
                                        }
                                    }
                                    if (item.status == "failed" || item.status == "cancelled") {
                                        IconButton(onClick = { onRetryQueueItem(item.id) }) {
                                            Icon(
                                                Icons.Rounded.Refresh,
                                                contentDescription = "Retry download",
                                                tint = MaterialTheme.colorScheme.primary,
                                            )
                                        }
                                    }
                                    if (item.status != "running") {
                                        IconButton(onClick = { onRemoveQueueItem(item.id) }) {
                                            Icon(Icons.Rounded.DeleteOutline, contentDescription = "Remove from queue")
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
                                        .padding(12.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                                ) {
                                    Box(
                                        modifier = Modifier
                                            .size(36.dp)
                                            .clip(RoundedCornerShape(10.dp))
                                            .background(MaterialTheme.colorScheme.primaryContainer),
                                        contentAlignment = Alignment.Center,
                                    ) {
                                        Icon(
                                            Icons.Rounded.PlayArrow,
                                            contentDescription = "Play clip",
                                            tint = MaterialTheme.colorScheme.primary,
                                            modifier = Modifier.size(20.dp),
                                        )
                                    }
                                    Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                                        Text(
                                            text = entry.title,
                                            style = MaterialTheme.typography.bodyMedium,
                                            fontWeight = FontWeight.Medium,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis,
                                        )
                                        Text(
                                            text = "${entry.format} · ${entry.quality} · ${AppLogic.formatDuration(entry.durationSeconds)} · ${AppLogic.formatBytes(entry.fileSize)}",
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
                            Text("Engine Activity", style = MaterialTheme.typography.labelLarge)
                            TextButton(onClick = onClearLogs) {
                                Text("Clear", maxLines = 1, softWrap = false)
                            }
                        }
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(12.dp))
                                .background(MaterialTheme.colorScheme.surfaceVariant)
                                .padding(12.dp),
                        ) {
                            Text(
                                text = if (coord.logs.isEmpty()) {
                                    "Media Core ready. Download progress details will appear here."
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

@Composable
private fun MobileOptionSwitchRow(
    title: String,
    subtitle: String,
    checked: Boolean,
    enabled: Boolean = true,
    onCheckedChange: (Boolean) -> Unit,
) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween,
    ) {
        Column(modifier = Modifier.weight(1f).padding(end = 12.dp)) {
            Text(
                text = title,
                style = MaterialTheme.typography.bodyMedium,
                color = if (enabled) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.onSurfaceVariant,
            )
            Text(
                text = subtitle,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        Switch(
            checked = checked,
            enabled = enabled,
            onCheckedChange = onCheckedChange,
        )
    }
}
