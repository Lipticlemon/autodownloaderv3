package com.lipticlemon.clipdownloader.ui.screens

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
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
import androidx.compose.material.icons.rounded.AutoDelete
import androidx.compose.material.icons.rounded.CardGiftcard
import androidx.compose.material.icons.rounded.DarkMode
import androidx.compose.material.icons.rounded.ExpandLess
import androidx.compose.material.icons.rounded.ExpandMore
import androidx.compose.material.icons.rounded.LightMode
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.SystemUpdate
import androidx.compose.material.icons.rounded.VerifiedUser
import androidx.compose.material.icons.rounded.VolumeUp
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.lipticlemon.clipdownloader.BuildConfig
import com.lipticlemon.clipdownloader.engine.AppLogic
import com.lipticlemon.clipdownloader.model.UiPreferences
import com.lipticlemon.clipdownloader.service.CoordinatorState
import com.lipticlemon.clipdownloader.ui.UiState
import com.lipticlemon.clipdownloader.ui.theme.AccentEmerald

@Composable
fun SettingsScreen(
    ui: UiState,
    coord: CoordinatorState,
    onUpdateUiPref: ((UiPreferences) -> UiPreferences) -> Unit,
    onSetTheme: (String) -> Unit,
    onSetLaunchOnStartup: (Boolean) -> Unit,
    onSelectActiveSlot: (Int) -> Unit,
    onRenameSlot: (Int, String) -> Unit,
    onTestSound: () -> Unit,
    onCheckUpdates: () -> Unit,
    onRefreshMediaCore: () -> Unit,
    onOpenLicense: () -> Unit,
    onOpenReferral: () -> Unit,
) {
    val settings = coord.settings
    val prefs = settings.ui
    var showVisibilityToggles by rememberSaveable { mutableStateOf(false) }
    var showFolderSlots by rememberSaveable { mutableStateOf(false) }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 16.dp, vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        // Appearance & Sound
        SettingsCard("Appearance & Sound") {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                FilterChip(
                    selected = settings.theme == "dark",
                    onClick = { onSetTheme("dark") },
                    leadingIcon = { Icon(Icons.Rounded.DarkMode, contentDescription = null, modifier = Modifier.size(16.dp)) },
                    label = { Text("Dark", maxLines = 1, softWrap = false) },
                    modifier = Modifier.weight(1f),
                )
                FilterChip(
                    selected = settings.theme == "light",
                    onClick = { onSetTheme("light") },
                    leadingIcon = { Icon(Icons.Rounded.LightMode, contentDescription = null, modifier = Modifier.size(16.dp)) },
                    label = { Text("Light", maxLines = 1, softWrap = false) },
                    modifier = Modifier.weight(1f),
                )
            }

            SettingSwitchRow(
                title = "Download complete sound (SFX)",
                subtitle = "Play a warm chime whenever a clip finishes saving.",
                checked = prefs.downloadCompleteSound,
                onCheckedChange = { v -> onUpdateUiPref { it.copy(downloadCompleteSound = v) } },
            )
            OutlinedButton(
                onClick = onTestSound,
                shape = RoundedCornerShape(12.dp),
                contentPadding = PaddingValues(horizontal = 14.dp, vertical = 10.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(min = 46.dp),
            ) {
                Icon(Icons.Rounded.VolumeUp, contentDescription = null, modifier = Modifier.size(18.dp))
                Spacer(Modifier.size(8.dp))
                Text("Test Completion Sound", maxLines = 1, softWrap = false)
            }

            HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)

            SettingSwitchRow(
                title = "Auto-download on paste (Downloader)",
                subtitle = "Start immediately when pasting or sharing a link.",
                checked = prefs.downloaderAutoDownload,
                onCheckedChange = { v -> onUpdateUiPref { it.copy(downloaderAutoDownload = v) } },
            )
            SettingSwitchRow(
                title = "Auto-download on paste (Floating Bar)",
                subtitle = "Start immediately on Paste & Go inside the overlay.",
                checked = prefs.floatingAutoDownload,
                onCheckedChange = { v -> onUpdateUiPref { it.copy(floatingAutoDownload = v) } },
            )
            SettingSwitchRow(
                title = "Confirm before deleting clips",
                subtitle = "Ask before removing files from device storage.",
                checked = prefs.confirmBeforeDelete,
                onCheckedChange = { v -> onUpdateUiPref { it.copy(confirmBeforeDelete = v) } },
            )
            SettingSwitchRow(
                title = "Auto-start Floating Bar on boot",
                subtitle = "Re-open Floating Quick-Paste after your phone restarts.",
                checked = settings.launchOnStartup,
                onCheckedChange = onSetLaunchOnStartup,
            )
            SettingSwitchRow(
                title = "Compact card spacing",
                subtitle = "Fit more controls on smaller phone screens.",
                checked = prefs.compactLayout,
                onCheckedChange = { v -> onUpdateUiPref { it.copy(compactLayout = v) } },
            )
        }

        // Updates, Automatic Cleanup & Account
        SettingsCard("Updates & Account") {
            Text(
                text = "Clip Downloader Android v${BuildConfig.APP_VERSION_NAME}",
                style = MaterialTheme.typography.titleMedium,
            )

            // Automatic old-version file cleanup indicator (no manual button needed!)
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(12.dp))
                    .background(MaterialTheme.colorScheme.surfaceVariant)
                    .padding(12.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Icon(
                    imageVector = Icons.Rounded.AutoDelete,
                    contentDescription = null,
                    tint = AccentEmerald,
                    modifier = Modifier.size(20.dp),
                )
                Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(
                        text = "Auto-Cleanup Enabled",
                        style = MaterialTheme.typography.labelLarge,
                        color = AccentEmerald,
                    )
                    val cleanupNote = ui.lastCleanupReport?.takeIf { it.filesRemoved > 0 }?.let { rep ->
                        "Removed ${rep.filesRemoved} old file${if (rep.filesRemoved == 1) "" else "s"} (${AppLogic.formatBytes(rep.bytesFreed)} freed) automatically."
                    } ?: "Old installers & temp files are automatically removed during every update or install."
                    Text(
                        text = cleanupNote,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }

            if (!ui.updateStatusMessage.isNullOrBlank()) {
                Text(
                    text = ui.updateStatusMessage,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.primary,
                )
            }

            Button(
                onClick = onCheckUpdates,
                shape = RoundedCornerShape(12.dp),
                contentPadding = PaddingValues(horizontal = 16.dp, vertical = 12.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(min = 48.dp),
            ) {
                Icon(Icons.Rounded.SystemUpdate, contentDescription = null, modifier = Modifier.size(18.dp))
                Spacer(Modifier.size(8.dp))
                Text("Check for App Updates", maxLines = 1, softWrap = false)
            }

            OutlinedButton(
                onClick = onRefreshMediaCore,
                enabled = !ui.engineUpdateBusy,
                shape = RoundedCornerShape(12.dp),
                contentPadding = PaddingValues(horizontal = 16.dp, vertical = 12.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(min = 46.dp),
            ) {
                Icon(Icons.Rounded.Refresh, contentDescription = null, modifier = Modifier.size(18.dp))
                Spacer(Modifier.size(8.dp))
                val coreLabel = when {
                    ui.engineUpdateBusy -> "Updating Media Core..."
                    ui.engineVersion.isNotBlank() -> "Refresh Media Core (${ui.engineVersion})"
                    else -> "Refresh Media Core Engine"
                }
                Text(coreLabel, maxLines = 1, softWrap = false, overflow = TextOverflow.Ellipsis)
            }

            if (!ui.engineUpdateMessage.isNullOrBlank()) {
                Text(
                    text = ui.engineUpdateMessage,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }

            HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                OutlinedButton(
                    onClick = onOpenLicense,
                    shape = RoundedCornerShape(12.dp),
                    contentPadding = PaddingValues(horizontal = 10.dp, vertical = 10.dp),
                    modifier = Modifier
                        .weight(1f)
                        .heightIn(min = 46.dp),
                ) {
                    Icon(Icons.Rounded.VerifiedUser, contentDescription = null, modifier = Modifier.size(16.dp))
                    Spacer(Modifier.size(6.dp))
                    Text("License", maxLines = 1, softWrap = false, overflow = TextOverflow.Ellipsis)
                }
                OutlinedButton(
                    onClick = onOpenReferral,
                    shape = RoundedCornerShape(12.dp),
                    contentPadding = PaddingValues(horizontal = 10.dp, vertical = 10.dp),
                    modifier = Modifier
                        .weight(1f)
                        .heightIn(min = 46.dp),
                ) {
                    Icon(Icons.Rounded.CardGiftcard, contentDescription = null, modifier = Modifier.size(16.dp))
                    Spacer(Modifier.size(6.dp))
                    Text("Refer & Earn", maxLines = 1, softWrap = false, overflow = TextOverflow.Ellipsis)
                }
            }
        }

        // Expandable 5 Folder Slots (mobile-clean vertical card layout per slot)
        Card(
            colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
            shape = RoundedCornerShape(18.dp),
            modifier = Modifier.fillMaxWidth(),
        ) {
            Column(modifier = Modifier.fillMaxWidth()) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clickable { showFolderSlots = !showFolderSlots }
                        .padding(16.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text("5 Folder Slots (Cloud Synced)", style = MaterialTheme.typography.titleMedium)
                        Text(
                            text = "Active: ${settings.folderNames.getOrElse(settings.activeSlot) { "Default" }}",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    Icon(
                        imageVector = if (showFolderSlots) Icons.Rounded.ExpandLess else Icons.Rounded.ExpandMore,
                        contentDescription = if (showFolderSlots) "Collapse folder slots" else "Expand folder slots",
                    )
                }

                AnimatedVisibility(visible = showFolderSlots) {
                    Column(
                        modifier = Modifier.padding(start = 16.dp, end = 16.dp, bottom = 16.dp),
                        verticalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        if (!ui.cloudSyncStatus.isNullOrBlank()) {
                            Text(
                                text = ui.cloudSyncStatus,
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.primary,
                            )
                        }
                        settings.folderNames.forEachIndexed { idx, slotName ->
                            var draftName by remember(slotName) { mutableStateOf(slotName) }
                            val isActive = settings.activeSlot == idx
                            Column(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clip(RoundedCornerShape(12.dp))
                                    .background(MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.6f))
                                    .padding(12.dp),
                                verticalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                OutlinedTextField(
                                    value = draftName,
                                    onValueChange = { draftName = it },
                                    label = { Text("Slot ${idx + 1} name") },
                                    singleLine = true,
                                    shape = RoundedCornerShape(10.dp),
                                    modifier = Modifier.fillMaxWidth(),
                                )
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                                ) {
                                    OutlinedButton(
                                        onClick = { onRenameSlot(idx, draftName) },
                                        shape = RoundedCornerShape(10.dp),
                                        contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp),
                                        modifier = Modifier
                                            .weight(1f)
                                            .heightIn(min = 42.dp),
                                    ) {
                                        Text("Save Name", maxLines = 1, softWrap = false)
                                    }
                                    if (isActive) {
                                        Button(
                                            onClick = {},
                                            enabled = false,
                                            shape = RoundedCornerShape(10.dp),
                                            contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp),
                                            modifier = Modifier
                                                .weight(1f)
                                                .heightIn(min = 42.dp),
                                        ) {
                                            Text("Active Slot", maxLines = 1, softWrap = false)
                                        }
                                    } else {
                                        OutlinedButton(
                                            onClick = { onSelectActiveSlot(idx) },
                                            shape = RoundedCornerShape(10.dp),
                                            contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp),
                                            modifier = Modifier
                                                .weight(1f)
                                                .heightIn(min = 42.dp),
                                        ) {
                                            Text("Use Slot", maxLines = 1, softWrap = false)
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }

        // Expandable Workspace Visibility Toggles
        Card(
            colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
            shape = RoundedCornerShape(18.dp),
            modifier = Modifier.fillMaxWidth(),
        ) {
            Column(modifier = Modifier.fillMaxWidth()) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clickable { showVisibilityToggles = !showVisibilityToggles }
                        .padding(16.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text("Customize Workspace", style = MaterialTheme.typography.titleMedium)
                        Text(
                            text = "Show or hide platform chips, trim bar, thumbnails, and logs.",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    Icon(
                        imageVector = if (showVisibilityToggles) Icons.Rounded.ExpandLess else Icons.Rounded.ExpandMore,
                        contentDescription = if (showVisibilityToggles) "Collapse workspace toggles" else "Expand workspace toggles",
                    )
                }

                AnimatedVisibility(visible = showVisibilityToggles) {
                    Column(
                        modifier = Modifier.padding(start = 16.dp, end = 16.dp, bottom = 16.dp),
                        verticalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                        SettingSwitchRow("Platform tabs", "All, Instagram, YouTube, TikTok chips.", prefs.showPlatformTabs) { v ->
                            onUpdateUiPref { it.copy(showPlatformTabs = v) }
                        }
                        SettingSwitchRow("Custom name & pre-trim", "Filename & start/end inputs in Download Options.", prefs.showTrimControls) { v ->
                            onUpdateUiPref { it.copy(showTrimControls = v) }
                        }
                        SettingSwitchRow("5 Folder slots bar", "Folder picker in Download Options.", prefs.showFolderSlots) { v ->
                            onUpdateUiPref { it.copy(showFolderSlots = v) }
                        }
                        SettingSwitchRow("History tab", "Recent downloads list in Downloader.", prefs.showHistoryTab) { v ->
                            onUpdateUiPref { it.copy(showHistoryTab = v) }
                        }
                        SettingSwitchRow("Video thumbnails", "16:9 previews in Media Library.", prefs.showThumbnails) { v ->
                            onUpdateUiPref { it.copy(showThumbnails = v) }
                        }
                        SettingSwitchRow("Refer & Earn shortcut", "Free clips button in the top bar.", prefs.showReferralActions) { v ->
                            onUpdateUiPref { it.copy(showReferralActions = v) }
                        }
                        SettingSwitchRow("Engine logs tab", "Sanitized Media Core output in Downloader.", prefs.showEngineLogs) { v ->
                            onUpdateUiPref { it.copy(showEngineLogs = v) }
                        }
                        SettingSwitchRow("Floating Window tip", "Quick-Paste tip card in Downloader.", prefs.showFloatingGuide) { v ->
                            onUpdateUiPref { it.copy(showFloatingGuide = v) }
                        }
                    }
                }
            }
        }

        Spacer(Modifier.height(20.dp))
    }
}

@Composable
private fun SettingsCard(
    title: String,
    content: @Composable () -> Unit,
) {
    Card(
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        shape = RoundedCornerShape(18.dp),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(
            modifier = Modifier.padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Text(title, style = MaterialTheme.typography.titleMedium)
            content()
        }
    }
}

@Composable
private fun SettingSwitchRow(
    title: String,
    subtitle: String,
    checked: Boolean,
    onCheckedChange: (Boolean) -> Unit,
) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween,
    ) {
        Column(modifier = Modifier.weight(1f).padding(end = 12.dp)) {
            Text(title, style = MaterialTheme.typography.bodyMedium)
            Text(
                text = subtitle,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        Switch(checked = checked, onCheckedChange = onCheckedChange)
    }
}
