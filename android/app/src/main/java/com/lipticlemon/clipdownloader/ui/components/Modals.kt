package com.lipticlemon.clipdownloader.ui.components

import androidx.compose.foundation.background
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
import androidx.compose.material.icons.rounded.CardGiftcard
import androidx.compose.material.icons.rounded.ContentCopy
import androidx.compose.material.icons.rounded.Security
import androidx.compose.material.icons.rounded.SystemUpdate
import androidx.compose.material.icons.rounded.VerifiedUser
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.lipticlemon.clipdownloader.model.LicenseDetails
import com.lipticlemon.clipdownloader.model.LicenseStatus
import com.lipticlemon.clipdownloader.model.MandatoryUpdateInfo
import com.lipticlemon.clipdownloader.model.ReferralStatus
import com.lipticlemon.clipdownloader.ui.theme.AccentAmber
import com.lipticlemon.clipdownloader.ui.theme.AccentEmerald

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun LicenseDetailsSheet(
    licenseStatus: LicenseStatus?,
    licenseDetails: LicenseDetails?,
    isLicensed: Boolean,
    resetBusy: Boolean,
    resetMessage: String?,
    onDismiss: () -> Unit,
    onSubmitReset: (String) -> Unit,
    onAckReset: (String) -> Unit,
    onSwitchOrActivate: () -> Unit,
) {
    var resetReason by remember { mutableStateOf("") }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        containerColor = MaterialTheme.colorScheme.surface,
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 20.dp, vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Icon(Icons.Rounded.VerifiedUser, contentDescription = null, tint = MaterialTheme.colorScheme.primary)
                Text("License & Device Status", style = MaterialTheme.typography.titleLarge)
            }

            if (!isLicensed) {
                Text(
                    text = "You are currently in Free Clip Mode. Activate a license key anytime for unlimited batch queues, playlists, and cloud preference sync.",
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                Button(
                    onClick = onSwitchOrActivate,
                    modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
                    shape = RoundedCornerShape(12.dp),
                    contentPadding = PaddingValues(horizontal = 16.dp, vertical = 12.dp),
                ) {
                    Text("Enter License Key", maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            } else {
                val expires = licenseDetails?.expiresAt ?: licenseStatus?.expiresAt ?: "Active"
                val maxDev = licenseDetails?.maxDevices ?: licenseStatus?.maxDevices ?: 1
                val activeDev = licenseDetails?.activeDevices ?: licenseStatus?.activeDevices ?: 1
                val days = licenseDetails?.days ?: licenseStatus?.days ?: 0

                SpecRow("Status", if (licenseDetails?.active != false) "Active" else licenseDetails?.status ?: "Inactive")
                SpecRow("Plan Duration", if (days > 0) "$days days" else "Standard")
                SpecRow("Expires", expires.take(19).replace('T', ' '))
                SpecRow("Bound Devices", "$activeDev / $maxDev")

                val existingReset = licenseDetails?.resetRequest ?: licenseStatus?.resetRequest
                if (existingReset != null) {
                    HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                    Text(
                        text = "Latest Device Reset Request · ${existingReset.status.uppercase()}",
                        style = MaterialTheme.typography.labelLarge,
                        color = if (existingReset.status == "approved") AccentEmerald else AccentAmber,
                    )
                    Text(
                        text = existingReset.reason,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    if (existingReset.adminNote.isNotBlank()) {
                        Text(
                            text = "Note: ${existingReset.adminNote}",
                            style = MaterialTheme.typography.bodySmall,
                        )
                    }
                    if (!existingReset.notified && existingReset.status != "pending") {
                        TextButton(onClick = { onAckReset(existingReset.id) }) {
                            Text("Mark notification as read")
                        }
                    }
                }

                HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                Text("Request Device Reset", style = MaterialTheme.typography.titleMedium)
                Text(
                    text = "Switched phones or reinstalled? Send a short reason (5–500 characters) to request a device slot reset.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                OutlinedTextField(
                    value = resetReason,
                    onValueChange = { resetReason = it },
                    label = { Text("Reason for reset") },
                    minLines = 2,
                    maxLines = 4,
                    modifier = Modifier.fillMaxWidth(),
                )
                if (!resetMessage.isNullOrBlank()) {
                    Text(
                        text = resetMessage,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.primary,
                    )
                }
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.fillMaxWidth()) {
                    Button(
                        onClick = {
                            onSubmitReset(resetReason)
                            resetReason = ""
                        },
                        enabled = !resetBusy && resetReason.trim().length >= 5,
                        modifier = Modifier.weight(1f).heightIn(min = 48.dp),
                        shape = RoundedCornerShape(12.dp),
                        contentPadding = PaddingValues(horizontal = 12.dp, vertical = 10.dp),
                    ) {
                        Text(
                            text = if (resetBusy) "Sending..." else "Submit Reset",
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                    OutlinedButton(
                        onClick = onSwitchOrActivate,
                        modifier = Modifier.heightIn(min = 48.dp),
                        shape = RoundedCornerShape(12.dp),
                        contentPadding = PaddingValues(horizontal = 14.dp, vertical = 10.dp),
                    ) {
                        Text("Switch Key", maxLines = 1, softWrap = false)
                    }
                }
            }
            Spacer(Modifier.height(16.dp))
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ReferralSheet(
    referralStatus: ReferralStatus?,
    busy: Boolean,
    message: String?,
    onDismiss: () -> Unit,
    onRedeemCode: (String) -> Unit,
) {
    val clipboard = LocalClipboardManager.current
    var friendCode by remember { mutableStateOf("") }
    var copied by remember { mutableStateOf(false) }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        containerColor = MaterialTheme.colorScheme.surface,
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 20.dp, vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Icon(Icons.Rounded.CardGiftcard, contentDescription = null, tint = MaterialTheme.colorScheme.primary)
                Text("Refer & Earn Free Clips", style = MaterialTheme.typography.titleLarge)
            }

            if (referralStatus != null) {
                Card(
                    colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant),
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text("Your Referral Code", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(10.dp),
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Text(
                                text = referralStatus.code.ifBlank { "Generating..." },
                                style = MaterialTheme.typography.titleLarge,
                                fontFamily = FontFamily.Monospace,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                                modifier = Modifier.weight(1f),
                            )
                            OutlinedButton(
                                onClick = {
                                    clipboard.setText(AnnotatedString(referralStatus.code))
                                    copied = true
                                },
                                shape = RoundedCornerShape(10.dp),
                                contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp),
                            ) {
                                Icon(Icons.Rounded.ContentCopy, contentDescription = null, modifier = Modifier.size(16.dp))
                                Spacer(Modifier.size(6.dp))
                                Text(if (copied) "Copied" else "Copy", maxLines = 1, softWrap = false)
                            }
                        }
                        Text(
                            text = "${referralStatus.remainingClips} remaining · ${referralStatus.bonusCredits} bonus · ${referralStatus.referralsCount}/${referralStatus.maxReferralsPerAccount} referrals",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }

                Text(
                    text = "Share your code with friends. When they redeem it, you earn +${referralStatus.referrerRewardClips} clips and they earn +${referralStatus.refereeRewardClips} clips.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }

            if (referralStatus?.referredBy.isNullOrBlank()) {
                HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                Text("Redeem a Friend's Code", style = MaterialTheme.typography.titleMedium)
                OutlinedTextField(
                    value = friendCode,
                    onValueChange = { friendCode = it.uppercase() },
                    label = { Text("Referral code") },
                    placeholder = { Text("REF-ABC123") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                )
                Button(
                    onClick = {
                        onRedeemCode(friendCode)
                        friendCode = ""
                    },
                    enabled = !busy && friendCode.isNotBlank(),
                    modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
                    shape = RoundedCornerShape(12.dp),
                    contentPadding = PaddingValues(horizontal = 16.dp, vertical = 12.dp),
                ) {
                    Text(if (busy) "Redeeming..." else "Redeem Code", maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            } else {
                Text(
                    text = "Already redeemed code: ${referralStatus?.referredBy}",
                    style = MaterialTheme.typography.bodySmall,
                    color = AccentEmerald,
                )
            }

            if (!message.isNullOrBlank()) {
                Text(
                    text = message,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.primary,
                )
            }
            Spacer(Modifier.height(16.dp))
        }
    }
}

@Composable
fun MandatoryUpdateLockoutOverlay(
    info: MandatoryUpdateInfo,
    progress: Float?,
    statusMessage: String?,
    requiresCleanReinstall: Boolean = false,
    exportedDownloadsPath: String? = null,
    savedLicenseKey: String? = null,
    onDownloadAndInstall: () -> Unit,
    onUninstallOldVersion: () -> Unit = {},
) {
    val clipboard = LocalClipboardManager.current
    var copiedKey by remember { mutableStateOf(false) }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background.copy(alpha = 0.98f))
            .padding(24.dp),
        contentAlignment = Alignment.Center,
    ) {
        Card(
            colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
            shape = RoundedCornerShape(20.dp),
            modifier = Modifier.fillMaxWidth(),
        ) {
            Column(
                modifier = Modifier
                    .verticalScroll(rememberScrollState())
                    .padding(22.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp),
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    Icon(Icons.Rounded.Security, contentDescription = null, tint = AccentAmber, modifier = Modifier.size(28.dp))
                    Column {
                        Text(
                            text = if (requiresCleanReinstall) "One-Time Certificate Migration" else "Security Update Required",
                            style = MaterialTheme.typography.titleLarge,
                        )
                        Text(
                            text = "v${info.currentVersion} → v${info.latestVersion}",
                            style = MaterialTheme.typography.labelMedium,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }

                Text(
                    text = info.reason,
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurface,
                )

                if (info.releaseNotes.isNotBlank()) {
                    Text(
                        text = info.releaseNotes,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }

                if (progress != null) {
                    LinearProgressIndicator(
                        progress = { progress.coerceIn(0f, 1f) },
                        modifier = Modifier.fillMaxWidth().height(8.dp),
                    )
                }

                if (!statusMessage.isNullOrBlank()) {
                    Text(
                        text = statusMessage,
                        style = MaterialTheme.typography.bodySmall,
                        color = if (requiresCleanReinstall) AccentAmber else MaterialTheme.colorScheme.primary,
                    )
                }

                if (requiresCleanReinstall) {
                    if (!exportedDownloadsPath.isNullOrBlank()) {
                        Text(
                            text = "Installer saved to: $exportedDownloadsPath",
                            style = MaterialTheme.typography.labelMedium,
                            color = AccentEmerald,
                        )
                    }
                    if (!savedLicenseKey.isNullOrBlank()) {
                        OutlinedButton(
                            onClick = {
                                clipboard.setText(AnnotatedString(savedLicenseKey))
                                copiedKey = true
                            },
                            modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
                            shape = RoundedCornerShape(12.dp),
                            contentPadding = PaddingValues(horizontal = 16.dp, vertical = 10.dp),
                        ) {
                            Icon(Icons.Rounded.ContentCopy, contentDescription = null, modifier = Modifier.size(16.dp))
                            Spacer(Modifier.size(8.dp))
                            Text(
                                text = if (copiedKey) "License Key Copied" else "Copy License Key Before Reinstall",
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                    }
                    Button(
                        onClick = onUninstallOldVersion,
                        colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.primary),
                        modifier = Modifier.fillMaxWidth().heightIn(min = 50.dp),
                        shape = RoundedCornerShape(12.dp),
                        contentPadding = PaddingValues(horizontal = 16.dp, vertical = 12.dp),
                    ) {
                        Text("Uninstall Old Version", maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                } else {
                    Button(
                        onClick = onDownloadAndInstall,
                        enabled = progress == null && !info.downloadUrl.isNullOrBlank(),
                        colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.primary),
                        modifier = Modifier.fillMaxWidth().heightIn(min = 50.dp),
                        shape = RoundedCornerShape(12.dp),
                        contentPadding = PaddingValues(horizontal = 16.dp, vertical = 12.dp),
                    ) {
                        Icon(Icons.Rounded.SystemUpdate, contentDescription = null, modifier = Modifier.size(18.dp))
                        Spacer(Modifier.size(8.dp))
                        Text("Download & Install Update", maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                }
            }
        }
    }
}

@Composable
private fun SpecRow(label: String, value: String) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
    ) {
        Text(label, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Text(value, style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold)
    }
}
