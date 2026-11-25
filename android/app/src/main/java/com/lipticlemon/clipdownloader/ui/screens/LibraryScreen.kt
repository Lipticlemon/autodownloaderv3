package com.lipticlemon.clipdownloader.ui.screens

import android.graphics.BitmapFactory
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.ContentCut
import androidx.compose.material.icons.rounded.DeleteOutline
import androidx.compose.material.icons.rounded.MusicNote
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material.icons.rounded.Share
import androidx.compose.material.icons.rounded.Videocam
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.lipticlemon.clipdownloader.engine.AppLogic
import com.lipticlemon.clipdownloader.model.LibraryFormatFilter
import com.lipticlemon.clipdownloader.model.LibrarySortMode
import com.lipticlemon.clipdownloader.model.LibraryVideo
import com.lipticlemon.clipdownloader.service.CoordinatorState
import com.lipticlemon.clipdownloader.ui.UiState
import com.lipticlemon.clipdownloader.ui.theme.AccentEmerald
import com.lipticlemon.clipdownloader.ui.theme.AccentRose
import java.io.File

@Composable
fun LibraryScreen(
    ui: UiState,
    coord: CoordinatorState,
    onSearchChange: (String) -> Unit,
    onSlotFilterChange: (Int?) -> Unit,
    onFormatFilterChange: (LibraryFormatFilter) -> Unit,
    onSortModeChange: (LibrarySortMode) -> Unit,
    onSyncNow: () -> Unit,
    onOpenPlayer: (LibraryVideo) -> Unit,
    onShareFile: (LibraryVideo) -> Unit,
    onDeleteVideo: (LibraryVideo) -> Unit,
) {
    val settings = coord.settings
    val filtered = remember(
        coord.library,
        ui.librarySearch,
        ui.librarySlotFilter,
        ui.libraryFormatFilter,
        ui.librarySortMode,
    ) {
        AppLogic.filterAndSortLibrary(
            items = coord.library,
            query = ui.librarySearch,
            slotFilter = ui.librarySlotFilter,
            formatFilter = ui.libraryFormatFilter,
            sortMode = ui.librarySortMode,
        )
    }

    val totalBytes = remember(coord.library) { coord.library.sumOf { it.fileSize } }
    val totalSecs = remember(coord.library) { coord.library.sumOf { it.durationSeconds ?: 0L } }

    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .padding(horizontal = 16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        item {
            Spacer(Modifier.height(8.dp))
            // Overview Metrics Card (2x2 clean grid, zero overlap on narrow screens)
            Card(
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                shape = RoundedCornerShape(18.dp),
                modifier = Modifier.fillMaxWidth(),
            ) {
                Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Column {
                            Text("Media Library", style = MaterialTheme.typography.titleLarge)
                            Text(
                                text = "Automatic Storage Sync · Active",
                                style = MaterialTheme.typography.labelMedium,
                                color = AccentEmerald,
                            )
                        }
                        IconButton(onClick = onSyncNow) {
                            Icon(Icons.Rounded.Refresh, contentDescription = "Sync storage")
                        }
                    }

                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        MetricTile("Saved Media", "${coord.library.size}", Modifier.weight(1f))
                        MetricTile("Total Storage", AppLogic.formatBytes(totalBytes), Modifier.weight(1f))
                        MetricTile("Total Runtime", AppLogic.formatDuration(totalSecs), Modifier.weight(1f))
                    }
                }
            }
        }

        // Search & Filter Controls
        item {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(
                    value = ui.librarySearch,
                    onValueChange = onSearchChange,
                    placeholder = { Text("Search clips by title, slot, or quality...") },
                    leadingIcon = { Icon(Icons.Rounded.Search, contentDescription = null) },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                )

                // Slot filter strip
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    FilterChip(
                        selected = ui.librarySlotFilter == null,
                        onClick = { onSlotFilterChange(null) },
                        label = { Text("All Slots") },
                    )
                    settings.folderNames.forEachIndexed { idx, name ->
                        FilterChip(
                            selected = ui.librarySlotFilter == idx,
                            onClick = { onSlotFilterChange(idx) },
                            label = { Text(name) },
                        )
                    }
                }

                // Format + Sort strip
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    LibraryFormatFilter.entries.forEach { fmt ->
                        FilterChip(
                            selected = ui.libraryFormatFilter == fmt,
                            onClick = { onFormatFilterChange(fmt) },
                            label = { Text(fmt.label) },
                        )
                    }
                    LibrarySortMode.entries.forEach { sort ->
                        FilterChip(
                            selected = ui.librarySortMode == sort,
                            onClick = { onSortModeChange(sort) },
                            label = { Text("Sort: ${sort.label}") },
                        )
                    }
                }
            }
        }

        if (filtered.isEmpty()) {
            item {
                Card(
                    colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                    shape = RoundedCornerShape(16.dp),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Column(
                        modifier = Modifier.padding(24.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        Icon(
                            Icons.Rounded.Videocam,
                            contentDescription = null,
                            tint = MaterialTheme.colorScheme.onSurfaceVariant,
                            modifier = Modifier.size(34.dp),
                        )
                        Text("No media clips found", style = MaterialTheme.typography.titleMedium)
                        Text(
                            text = "Downloaded videos and MP3s automatically appear here and stay synced with device storage.",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }
            }
        } else {
            items(filtered, key = { it.id }) { video ->
                LibraryMediaCard(
                    video = video,
                    showThumbnails = settings.ui.showThumbnails,
                    confirmBeforeDelete = settings.ui.confirmBeforeDelete,
                    onPlay = { onOpenPlayer(video) },
                    onShare = { onShareFile(video) },
                    onDelete = { onDeleteVideo(video) },
                )
            }
        }

        item { Spacer(Modifier.height(20.dp)) }
    }
}

@Composable
private fun MetricTile(label: String, value: String, modifier: Modifier = Modifier) {
    Column(
        modifier = modifier
            .clip(RoundedCornerShape(12.dp))
            .background(MaterialTheme.colorScheme.surfaceVariant)
            .padding(horizontal = 10.dp, vertical = 8.dp),
    ) {
        Text(
            text = label,
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
        Text(
            text = value,
            style = MaterialTheme.typography.titleMedium,
            fontWeight = FontWeight.Bold,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

@Composable
private fun LibraryMediaCard(
    video: LibraryVideo,
    showThumbnails: Boolean,
    confirmBeforeDelete: Boolean,
    onPlay: () -> Unit,
    onShare: () -> Unit,
    onDelete: () -> Unit,
) {
    var confirmingDelete by remember(video.id) { mutableStateOf(false) }

    Card(
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        shape = RoundedCornerShape(18.dp),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(modifier = Modifier.fillMaxWidth()) {
            // 16:9 Thumbnail / Audio Stage with clean non-overlapping duration badge
            if (showThumbnails) {
                val bitmap = remember(video.thumbnailPath) {
                    video.thumbnailPath?.takeIf { File(it).exists() }?.let { path ->
                        runCatching { BitmapFactory.decodeFile(path)?.asImageBitmap() }.getOrNull()
                    }
                }
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .aspectRatio(16f / 9f)
                        .background(MaterialTheme.colorScheme.surfaceVariant)
                        .clickable { onPlay() },
                    contentAlignment = Alignment.Center,
                ) {
                    if (bitmap != null) {
                        Image(
                            bitmap = bitmap,
                            contentDescription = video.title,
                            contentScale = ContentScale.Crop,
                            modifier = Modifier.fillMaxSize(),
                        )
                    } else {
                        Icon(
                            imageVector = if (video.format == "MP3") Icons.Rounded.MusicNote else Icons.Rounded.Videocam,
                            contentDescription = null,
                            tint = MaterialTheme.colorScheme.primary,
                            modifier = Modifier.size(44.dp),
                        )
                    }

                    // Center play overlay button
                    Box(
                        modifier = Modifier
                            .size(48.dp)
                            .clip(RoundedCornerShape(24.dp))
                            .background(Color.Black.copy(alpha = 0.56f)),
                        contentAlignment = Alignment.Center,
                    ) {
                        Icon(
                            Icons.Rounded.PlayArrow,
                            contentDescription = "Play clip",
                            tint = Color.White,
                            modifier = Modifier.size(30.dp),
                        )
                    }

                    // Bottom-right duration badge (never overlaps title or format)
                    val durationLabel = AppLogic.formatDuration(video.durationSeconds)
                    if (durationLabel != "—") {
                        Text(
                            text = durationLabel,
                            style = MaterialTheme.typography.labelSmall,
                            color = Color.White,
                            modifier = Modifier
                                .align(Alignment.BottomEnd)
                                .padding(10.dp)
                                .clip(RoundedCornerShape(6.dp))
                                .background(Color.Black.copy(alpha = 0.78f))
                                .padding(horizontal = 7.dp, vertical = 3.dp),
                        )
                    }
                }
            }

            Column(
                modifier = Modifier.padding(14.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text(
                    text = video.title,
                    style = MaterialTheme.typography.titleMedium,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )

                // Clean unboxed metadata row separated by middots (zero overlap at any width)
                val resolutionText = if (video.width != null && video.height != null && video.width > 0 && video.height > 0) {
                    "${video.width}×${video.height}"
                } else {
                    if (video.format == "MP3") "Audio" else "—"
                }
                Text(
                    text = "${video.slotName} · ${video.format} · ${video.quality} · $resolutionText",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )

                // Compact specs bar (Length, Size, Codec/Bitrate)
                val codecText = buildString {
                    append(video.videoCodec ?: video.audioCodec ?: video.format)
                    if (video.bitrateKbps != null && video.bitrateKbps > 0) {
                        append(" · ${video.bitrateKbps} kbps")
                    }
                }
                Text(
                    text = "Length ${AppLogic.formatDuration(video.durationSeconds)} · Size ${AppLogic.formatBytes(video.fileSize)} · $codecText",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )

                // Action Row
                if (confirmingDelete) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            text = "Delete from device?",
                            style = MaterialTheme.typography.bodySmall,
                            color = AccentRose,
                            modifier = Modifier.weight(1f),
                        )
                        TextButton(onClick = { confirmingDelete = false }) { Text("Cancel") }
                        Button(
                            onClick = {
                                confirmingDelete = false
                                onDelete()
                            },
                            colors = ButtonDefaults.buttonColors(containerColor = AccentRose),
                            shape = RoundedCornerShape(10.dp),
                        ) {
                            Text("Delete")
                        }
                    }
                } else {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Button(
                            onClick = onPlay,
                            modifier = Modifier.weight(1.2f).height(42.dp),
                            shape = RoundedCornerShape(10.dp),
                        ) {
                            Icon(Icons.Rounded.ContentCut, contentDescription = null, modifier = Modifier.size(16.dp))
                            Spacer(Modifier.size(6.dp))
                            Text("Play & Trim")
                        }
                        OutlinedButton(
                            onClick = onShare,
                            modifier = Modifier.weight(0.9f).height(42.dp),
                            shape = RoundedCornerShape(10.dp),
                        ) {
                            Icon(Icons.Rounded.Share, contentDescription = null, modifier = Modifier.size(16.dp))
                            Spacer(Modifier.size(4.dp))
                            Text("Share")
                        }
                        IconButton(
                            onClick = {
                                if (confirmBeforeDelete) confirmingDelete = true else onDelete()
                            }
                        ) {
                            Icon(Icons.Rounded.DeleteOutline, contentDescription = "Delete", tint = AccentRose)
                        }
                    }
                }
            }
        }
    }
}
