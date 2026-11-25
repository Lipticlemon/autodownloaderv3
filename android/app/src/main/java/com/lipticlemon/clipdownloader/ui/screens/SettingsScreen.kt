package com.lipticlemon.clipdownloader.ui.screens

import androidx.compose.foundation.layout.Arrangement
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
import androidx.compose.material.icons.rounded.CardGiftcard
import androidx.compose.material.icons.rounded.CleaningServices
import androidx.compose.material.icons.rounded.DarkMode
import androidx.compose.material.icons.rounded.LightMode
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
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.lipticlemon.clipdownloader.BuildConfig
import com.lipticlemon.clipdownloader.engine.AppLogic
import com.lipticlemon.clipdownloader.model.UiPreferences
import com.lipticlemon.clipdownloader.service.CoordinatorState
import com.lipticlemon.clipdownloader.ui.UiState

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
    onCleanOldFiles: () -> Unit,
    onOpenLicense: () -> Unit,
    onOpenReferral: () -> Unit,
) {
    val settings = coord.settings
    val prefs = settings.ui

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 16.dp, vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        // Behavior & Appearance
        SettingsCard("Behavior & Appearance") {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                FilterChip(
                    selected = settings.theme == "dark",
                    onClick = { onSetTheme("dark") },
                    leadingIcon = { Icon(Icons.Rounded.DarkMode, contentDescription = null, modifier = Modifier.size(16.dp)) },
                    label = { Text("Dark Studio") },
                    modifier = Modifier.weight(1f),
                )
                FilterChip(
                    selected = settings.theme == "light",
                    onClick = { onSetTheme("light") },
                    leadingIcon = { Icon(Icons.Rounded.LightMode, contentDescription = null, modifier = Modifier.size(16.dp)) },
                    label = { Text("Clean Light") },
                    modifier = Modifier.weight(1f),
                )
            }

            SettingSwitchRow(
                title = "Auto-start on device boot",
                subtitle = "Start Floating Quick-Paste automatically after your phone restarts.",
                checked = settings.launchOnStartup,
                onCheckedChange = onSetLaunchOnStartup,
            )
            SettingSwitchRow(
                title = "Auto-download when pasted (Downloader)",
                subtitle = "Start downloading immediately when pasting or sharing a link into Downloader.",
                checked = prefs.downloaderAutoDownload,
                onCheckedChange = { v -> onUpdateUiPref { it.copy(downloaderAutoDownload = v) } },
            )
            SettingSwitchRow(
                title = "Auto-download when pasted (Floating Window)",
                subtitle = "Start downloading immediately on Paste & Go in the Floating Quick-Paste overlay.",
                checked = prefs.floatingAutoDownload,
                onCheckedChange = { v -> onUpdateUiPref { it.copy(floatingAutoDownload = v) } },
            )
            SettingSwitchRow(
                title = "Confirm before deleting files",
                subtitle = "Ask for inline confirmation before removing a clip from storage.",
                checked = prefs.confirmBeforeDelete,
                onCheckedChange = { v -> onUpdateUiPref { it.copy(confirmBeforeDelete = v) } },
            )
            SettingSwitchRow(
                title = "Compact layout",
                subtitle = "Tighter spacing across cards for faster scanning.",
                checked = prefs.compactLayout,
                onCheckedChange = { v -> onUpdateUiPref { it.copy(compactLayout = v) } },
            )

            HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
            SettingSwitchRow(
                title = "Download complete sound effect (SFX)",
                subtitle = "Play a soft chime whenever a clip finishes downloading.",
                checked = prefs.downloadCompleteSound,
                onCheckedChange = { v -> onUpdateUiPref { it.copy(downloadCompleteSound = v) } },
            )
            OutlinedButton(
                onClick = onTestSound,
                shape = RoundedCornerShape(10.dp),
            ) {
                Icon(Icons.Rounded.VolumeUp, contentDescription = null, modifier = Modifier.size(16.dp))
                Spacer(Modifier.size(6.dp))
                Text("Test Completion Sound")
            }
        }

        // Workspace Visibility Toggles (100% Windows v2 parity)
        SettingsCard("Workspace Visibility") {
            SettingSwitchRow("Show platform tabs", "All, Instagram, YouTube, TikTok tabs.", prefs.showPlatformTabs) { v ->
                onUpdateUiPref { it.copy(showPlatformTabs = v) }
            }
            SettingSwitchRow("Show custom name & trim bar", "Pre-download filename and start/end trim controls.", prefs.showTrimControls) { v ->
                onUpdateUiPref { it.copy(showTrimControls = v) }
            }
            SettingSwitchRow("Show 5 folder slots bar", "Quick folder slot selector in Downloader.", prefs.showFolderSlots) { v ->
                onUpdateUiPref { it.copy(showFolderSlots = v) }
            }
            SettingSwitchRow("Show history tab", "Recent completed downloads list in Downloader.", prefs.showHistoryTab) { v ->
                onUpdateUiPref { it.copy(showHistoryTab = v) }
            }
            SettingSwitchRow("Show video thumbnails", "16:9 clip previews in Media Library.", prefs.showThumbnails) { v ->
                onUpdateUiPref { it.copy(showThumbnails = v) }
            }
            SettingSwitchRow("Show Refer & Earn button", "Free clips shortcut in the top bar.", prefs.showReferralActions) { v ->
                onUpdateUiPref { it.copy(showReferralActions = v) }
            }
            SettingSwitchRow("Show engine details tab", "Sanitized Media Core progress log.", prefs.showEngineLogs) { v ->
                onUpdateUiPref { it.copy(showEngineLogs = v) }
            }
            SettingSwitchRow("Show Floating Window guide", "Quick-Paste overlay callout card in Downloader.", prefs.showFloatingGuide) { v ->
                onUpdateUiPref { it.copy(showFloatingGuide = v) }
            }
        }

        // 5 Customizable Folder Slots (Cloud Synced)
        SettingsCard("5 Folder Slots (Cloud Synced)") {
            if (!ui.cloudSyncStatus.isNullOrBlank()) {
                Text(
                    text = ui.cloudSyncStatus,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.primary,
                )
            }
            settings.folderNames.forEachIndexed { idx, slotName ->
                var draftName by remember(slotName) { mutableStateOf(slotName) }
                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        OutlinedTextField(
                            value = draftName,
                            onValueChange = { draftName = it },
                            label = { Text("Slot ${idx + 1}") },
                            singleLine = true,
                            modifier = Modifier.weight(1f),
                        )
                        OutlinedButton(
                            onClick = { onRenameSlot(idx, draftName) },
                            shape = RoundedCornerShape(10.dp),
                        ) {
                            Text("Save")
                        }
                        FilterChip(
                            selected = settings.activeSlot == idx,
                            onClick = { onSelectActiveSlot(idx) },
                            label = { Text(if (settings.activeSlot == idx) "Active" else "Use") },
                        )
                    }
                    Text(
                        text = settings.folderPaths.getOrElse(idx) { "" },
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
        }

        // Security, Signed Updates & Storage Cleanup
        SettingsCard("Security, Updates & Storage") {
            Text(
                text = "Clip Downloader Android v${BuildConfig.APP_VERSION_NAME} · Ed25519 Signed Updates",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )

            if (!ui.updateStatusMessage.isNullOrBlank()) {
                Text(
                    text = ui.updateStatusMessage,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.primary,
                )
            }

            ui.lastCleanupReport?.let { rep ->
                Text(
                    text = "Last cleanup: ${rep.filesRemoved} files removed (${AppLogic.formatBytes(rep.bytesFreed)} freed)",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Button(
                    onClick = onCheckUpdates,
                    modifier = Modifier.weight(1f).height(44.dp),
                    shape = RoundedCornerShape(12.dp),
                ) {
                    Icon(Icons.Rounded.SystemUpdate, contentDescription = null, modifier = Modifier.size(16.dp))
                    Spacer(Modifier.size(6.dp))
                    Text("Check Updates")
                }
                OutlinedButton(
                    onClick = onCleanOldFiles,
                    modifier = Modifier.weight(1f).height(44.dp),
                    shape = RoundedCornerShape(12.dp),
                ) {
                    Icon(Icons.Rounded.CleaningServices, contentDescription = null, modifier = Modifier.size(16.dp))
                    Spacer(Modifier.size(6.dp))
                    Text("Clean Old Files")
                }
            }

            HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                OutlinedButton(
                    onClick = onOpenLicense,
                    modifier = Modifier.weight(1f).height(44.dp),
                    shape = RoundedCornerShape(12.dp),
                ) {
                    Icon(Icons.Rounded.VerifiedUser, contentDescription = null, modifier = Modifier.size(16.dp))
                    Spacer(Modifier.size(6.dp))
                    Text("License Info")
                }
                OutlinedButton(
                    onClick = onOpenReferral,
                    modifier = Modifier.weight(1f).height(44.dp),
                    shape = RoundedCornerShape(12.dp),
                ) {
                    Icon(Icons.Rounded.CardGiftcard, contentDescription = null, modifier = Modifier.size(16.dp))
                    Spacer(Modifier.size(6.dp))
                    Text("Refer & Earn")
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
