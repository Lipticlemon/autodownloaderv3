package com.lipticlemon.clipdownloader.ui.screens

import android.net.Uri
import android.view.ViewGroup
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.ContentCut
import androidx.compose.material.icons.rounded.FolderOpen
import androidx.compose.material.icons.rounded.Forward5
import androidx.compose.material.icons.rounded.MusicNote
import androidx.compose.material.icons.rounded.Pause
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.PlayCircle
import androidx.compose.material.icons.rounded.Repeat
import androidx.compose.material.icons.rounded.Replay5
import androidx.compose.material.icons.rounded.Share
import androidx.compose.material.icons.rounded.SkipNext
import androidx.compose.material.icons.rounded.SkipPrevious
import androidx.compose.material.icons.rounded.Speed
import androidx.compose.material.icons.rounded.VolumeOff
import androidx.compose.material.icons.rounded.VolumeUp
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.RangeSlider
import androidx.compose.material3.Slider
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.media3.common.MediaItem
import androidx.media3.common.Player
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.ui.PlayerView
import com.lipticlemon.clipdownloader.engine.AppLogic
import com.lipticlemon.clipdownloader.model.LibraryVideo
import kotlinx.coroutines.delay
import java.io.File

@Composable
fun EmptyMediaPlayerView(onGoDownloader: () -> Unit) {
    Box(
        modifier = Modifier
            .fillMaxSize()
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
                    .fillMaxWidth()
                    .padding(24.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Icon(
                    imageVector = Icons.Rounded.PlayCircle,
                    contentDescription = null,
                    tint = MaterialTheme.colorScheme.primary,
                    modifier = Modifier.size(54.dp),
                )
                Text(
                    text = "Built-in Media Player & Trimmer",
                    style = MaterialTheme.typography.titleMedium,
                    textAlign = TextAlign.Center,
                )
                Text(
                    text = "Download a clip to play, scrub, adjust speed, and trim it right here without leaving Clip Downloader.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    textAlign = TextAlign.Center,
                )
                Button(
                    onClick = onGoDownloader,
                    shape = RoundedCornerShape(12.dp),
                    contentPadding = PaddingValues(horizontal = 20.dp, vertical = 12.dp),
                    modifier = Modifier.heightIn(min = 48.dp),
                ) {
                    Text("Go to Downloader", maxLines = 1, softWrap = false)
                }
            }
        }
    }
}

/**
 * Mobile-first Built-in Media Player & Clip Trimmer powered by Jetpack Media3 ExoPlayer + Transformer.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun MediaPlayerScreen(
    video: LibraryVideo,
    playlist: List<LibraryVideo>,
    isTrimming: Boolean,
    onSelectVideo: (String) -> Unit,
    onShowInFolder: (LibraryVideo) -> Unit,
    onShareFile: (LibraryVideo) -> Unit,
    onTrimVideo: (LibraryVideo, Double, Double, Boolean) -> Unit,
    onClose: (() -> Unit)? = null,
) {
    val context = LocalContext.current
    val exoPlayer = remember(context) {
        ExoPlayer.Builder(context).build().apply {
            playWhenReady = true
        }
    }

    var isPlaying by remember { mutableStateOf(true) }
    var durationMs by remember(video.id) { mutableLongStateOf((video.durationSeconds ?: 1L) * 1000L) }
    var positionMs by remember(video.id) { mutableLongStateOf(0L) }
    var isMuted by remember { mutableStateOf(false) }
    var isLooping by remember { mutableStateOf(false) }
    var speedIndex by remember { mutableStateOf(2) }
    val speeds = listOf(0.5f, 0.75f, 1.0f, 1.25f, 1.5f, 2.0f)

    var trimRange by remember(video.id, video.modifiedAt) {
        mutableStateOf(0f..((video.durationSeconds ?: 10L).coerceAtLeast(1L).toFloat()))
    }
    var previewTrimLoop by remember(video.id) { mutableStateOf(false) }

    LaunchedEffect(video.filePath, video.modifiedAt) {
        val file = File(video.filePath)
        if (file.exists()) {
            exoPlayer.setMediaItem(MediaItem.fromUri(Uri.fromFile(file)))
            exoPlayer.prepare()
            exoPlayer.playWhenReady = true
        }
    }

    DisposableEffect(exoPlayer) {
        val listener = object : Player.Listener {
            override fun onIsPlayingChanged(playing: Boolean) {
                isPlaying = playing
            }

            override fun onPlaybackStateChanged(state: Int) {
                val dur = exoPlayer.duration
                if (dur > 0L) {
                    durationMs = dur
                    val maxSec = (dur / 1000f).coerceAtLeast(1f)
                    if (trimRange.endInclusive > maxSec || (trimRange.start == 0f && trimRange.endInclusive <= 1f)) {
                        trimRange = 0f..maxSec
                    }
                }
            }
        }
        exoPlayer.addListener(listener)
        onDispose {
            exoPlayer.removeListener(listener)
            exoPlayer.release()
        }
    }

    LaunchedEffect(exoPlayer, previewTrimLoop, trimRange) {
        while (true) {
            val pos = exoPlayer.currentPosition.coerceAtLeast(0L)
            val dur = exoPlayer.duration
            positionMs = pos
            if (dur > 0L && dur != durationMs) {
                durationMs = dur
                val maxSec = (dur / 1000f).coerceAtLeast(1f)
                if (trimRange.endInclusive > maxSec) {
                    trimRange = trimRange.start.coerceAtMost((maxSec - 0.25f).coerceAtLeast(0f))..maxSec
                }
            }
            if (previewTrimLoop && exoPlayer.isPlaying) {
                val endMs = (trimRange.endInclusive * 1000f).toLong()
                val startMs = (trimRange.start * 1000f).toLong()
                if (pos >= endMs) {
                    exoPlayer.seekTo(startMs)
                }
            }
            delay(150L)
        }
    }

    val currentIndex = playlist.indexOfFirst { it.id == video.id }
    val prevVideo = if (currentIndex > 0) playlist[currentIndex - 1] else null
    val nextVideo = if (currentIndex in 0 until playlist.lastIndex) playlist[currentIndex + 1] else null
    val totalSecFloat = (durationMs / 1000f).coerceAtLeast(1f)

    Surface(
        modifier = Modifier.fillMaxSize(),
        color = MaterialTheme.colorScheme.background,
    ) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 16.dp, vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            // Clean Title Header
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(
                        text = video.title,
                        style = MaterialTheme.typography.titleMedium,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                    )
                    Text(
                        text = "${video.slotName} · ${video.format} · ${video.quality} · ${AppLogic.formatBytes(video.fileSize)}",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                if (onClose != null) {
                    IconButton(onClick = onClose) {
                        Icon(Icons.Rounded.Close, contentDescription = "Close player")
                    }
                }
            }

            // Video / Audio Stage
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .aspectRatio(16f / 9f)
                    .clip(RoundedCornerShape(16.dp))
                    .background(Color.Black),
                contentAlignment = Alignment.Center,
            ) {
                if (video.format.equals("MP3", ignoreCase = true)) {
                    Column(
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Icon(
                            Icons.Rounded.MusicNote,
                            contentDescription = null,
                            tint = MaterialTheme.colorScheme.primary,
                            modifier = Modifier.size(54.dp),
                        )
                        Text(
                            text = "MP3 Audio Playback",
                            style = MaterialTheme.typography.labelLarge,
                            color = Color.White,
                        )
                    }
                } else {
                    AndroidView(
                        factory = { ctx ->
                            PlayerView(ctx).apply {
                                player = exoPlayer
                                useController = false
                                layoutParams = ViewGroup.LayoutParams(
                                    ViewGroup.LayoutParams.MATCH_PARENT,
                                    ViewGroup.LayoutParams.MATCH_PARENT,
                                )
                            }
                        },
                        update = { view -> view.player = exoPlayer },
                        modifier = Modifier.fillMaxSize(),
                    )
                }
            }

            // Scrubber & Transport Card
            Card(
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                shape = RoundedCornerShape(18.dp),
                modifier = Modifier.fillMaxWidth(),
            ) {
                Column(
                    modifier = Modifier.padding(14.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Slider(
                        value = (positionMs / 1000f).coerceIn(0f, totalSecFloat),
                        onValueChange = { sec ->
                            val target = (sec * 1000f).toLong()
                            positionMs = target
                            exoPlayer.seekTo(target)
                        },
                        valueRange = 0f..totalSecFloat,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        Text(
                            text = AppLogic.formatClockWithTenths(positionMs / 1000.0),
                            style = MaterialTheme.typography.labelSmall,
                        )
                        Text(
                            text = AppLogic.formatClockWithTenths(durationMs / 1000.0),
                            style = MaterialTheme.typography.labelSmall,
                        )
                    }

                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceEvenly,
                    ) {
                        IconButton(
                            onClick = { prevVideo?.let { onSelectVideo(it.id) } },
                            enabled = prevVideo != null,
                        ) {
                            Icon(Icons.Rounded.SkipPrevious, contentDescription = "Previous clip")
                        }
                        IconButton(
                            onClick = {
                                val target = (exoPlayer.currentPosition - 5_000L).coerceAtLeast(0L)
                                positionMs = target
                                exoPlayer.seekTo(target)
                            }
                        ) {
                            Icon(Icons.Rounded.Replay5, contentDescription = "Back 5 seconds")
                        }
                        Button(
                            onClick = {
                                if (exoPlayer.isPlaying) exoPlayer.pause() else exoPlayer.play()
                            },
                            shape = RoundedCornerShape(28.dp),
                            modifier = Modifier.size(56.dp),
                            contentPadding = PaddingValues(0.dp),
                        ) {
                            Icon(
                                if (isPlaying) Icons.Rounded.Pause else Icons.Rounded.PlayArrow,
                                contentDescription = "Play or pause",
                                modifier = Modifier.size(28.dp),
                            )
                        }
                        IconButton(
                            onClick = {
                                val target = (exoPlayer.currentPosition + 5_000L).coerceAtMost(durationMs)
                                positionMs = target
                                exoPlayer.seekTo(target)
                            }
                        ) {
                            Icon(Icons.Rounded.Forward5, contentDescription = "Forward 5 seconds")
                        }
                        IconButton(
                            onClick = { nextVideo?.let { onSelectVideo(it.id) } },
                            enabled = nextVideo != null,
                        ) {
                            Icon(Icons.Rounded.SkipNext, contentDescription = "Next clip")
                        }
                    }

                    // Horizontally scrollable quick-action chips (zero crowding or clipping)
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        FilterChip(
                            selected = isMuted,
                            onClick = {
                                isMuted = !isMuted
                                exoPlayer.volume = if (isMuted) 0f else 1f
                            },
                            leadingIcon = {
                                Icon(
                                    if (isMuted) Icons.Rounded.VolumeOff else Icons.Rounded.VolumeUp,
                                    contentDescription = null,
                                    modifier = Modifier.size(16.dp),
                                )
                            },
                            label = { Text(if (isMuted) "Muted" else "Sound", maxLines = 1, softWrap = false) },
                        )
                        FilterChip(
                            selected = isLooping,
                            onClick = {
                                isLooping = !isLooping
                                exoPlayer.repeatMode = if (isLooping) Player.REPEAT_MODE_ONE else Player.REPEAT_MODE_OFF
                            },
                            leadingIcon = {
                                Icon(Icons.Rounded.Repeat, contentDescription = null, modifier = Modifier.size(16.dp))
                            },
                            label = { Text(if (isLooping) "Loop On" else "Loop", maxLines = 1, softWrap = false) },
                        )
                        FilterChip(
                            selected = speedIndex != 2,
                            onClick = {
                                speedIndex = (speedIndex + 1) % speeds.size
                                exoPlayer.setPlaybackSpeed(speeds[speedIndex])
                            },
                            leadingIcon = {
                                Icon(Icons.Rounded.Speed, contentDescription = null, modifier = Modifier.size(16.dp))
                            },
                            label = { Text("${speeds[speedIndex]}x", maxLines = 1, softWrap = false) },
                        )
                        FilterChip(
                            selected = false,
                            onClick = { onShowInFolder(video) },
                            leadingIcon = {
                                Icon(Icons.Rounded.FolderOpen, contentDescription = null, modifier = Modifier.size(16.dp))
                            },
                            label = { Text("Folder", maxLines = 1, softWrap = false) },
                        )
                        FilterChip(
                            selected = false,
                            onClick = { onShareFile(video) },
                            leadingIcon = {
                                Icon(Icons.Rounded.Share, contentDescription = null, modifier = Modifier.size(16.dp))
                            },
                            label = { Text("Share", maxLines = 1, softWrap = false) },
                        )
                    }
                }
            }

            // Mobile-First Clip Trimmer Card (Always Open, Clean 2-Row Thumb Controls, Zero Clipping)
            Card(
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                shape = RoundedCornerShape(18.dp),
                modifier = Modifier.fillMaxWidth(),
            ) {
                Column(
                    modifier = Modifier.padding(16.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            Icon(Icons.Rounded.ContentCut, contentDescription = null, tint = MaterialTheme.colorScheme.primary)
                            Text("Clip Trimmer", style = MaterialTheme.typography.titleMedium)
                        }
                        TextButton(
                            onClick = {
                                previewTrimLoop = false
                                trimRange = 0f..totalSecFloat
                                exoPlayer.seekTo(0L)
                            },
                            enabled = !isTrimming,
                            contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                        ) {
                            Text("Reset", maxLines = 1, softWrap = false)
                        }
                    }

                    // 3 clean metric pills: Start | Keep | End
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        TrimStatPill(
                            label = "Start",
                            value = AppLogic.formatClockWithTenths(trimRange.start.toDouble()),
                            highlight = false,
                            modifier = Modifier.weight(1f),
                        )
                        TrimStatPill(
                            label = "Keep",
                            value = AppLogic.formatClockWithTenths((trimRange.endInclusive - trimRange.start).toDouble()),
                            highlight = true,
                            modifier = Modifier.weight(1f),
                        )
                        TrimStatPill(
                            label = "End",
                            value = AppLogic.formatClockWithTenths(trimRange.endInclusive.toDouble()),
                            highlight = false,
                            modifier = Modifier.weight(1f),
                        )
                    }

                    RangeSlider(
                        value = trimRange.start.coerceIn(0f, totalSecFloat)..trimRange.endInclusive.coerceIn(0f, totalSecFloat),
                        onValueChange = { range ->
                            if (range.endInclusive - range.start >= 0.25f) {
                                trimRange = range
                            }
                        },
                        valueRange = 0f..totalSecFloat,
                        modifier = Modifier.fillMaxWidth(),
                    )

                    // Row 1: Start trim fine controls
                    TrimEdgeAdjustRow(
                        edgeLabel = "Start",
                        enabled = !isTrimming,
                        onMinus = {
                            val (s, e) = AppLogic.nudgeTrimRange(trimRange.start, trimRange.endInclusive, true, -0.5f, totalSecFloat)
                            trimRange = s..e
                            exoPlayer.seekTo((s * 1000f).toLong())
                        },
                        onSetNow = {
                            val nowSec = (positionMs / 1000f).coerceIn(0f, (trimRange.endInclusive - 0.3f).coerceAtLeast(0f))
                            trimRange = nowSec..trimRange.endInclusive
                        },
                        onPlus = {
                            val (s, e) = AppLogic.nudgeTrimRange(trimRange.start, trimRange.endInclusive, true, 0.5f, totalSecFloat)
                            trimRange = s..e
                            exoPlayer.seekTo((s * 1000f).toLong())
                        },
                    )

                    // Row 2: End trim fine controls
                    TrimEdgeAdjustRow(
                        edgeLabel = "End",
                        enabled = !isTrimming,
                        onMinus = {
                            val (s, e) = AppLogic.nudgeTrimRange(trimRange.start, trimRange.endInclusive, false, -0.5f, totalSecFloat)
                            trimRange = s..e
                            exoPlayer.seekTo((e * 1000f).toLong())
                        },
                        onSetNow = {
                            val nowSec = (positionMs / 1000f).coerceIn((trimRange.start + 0.3f).coerceAtMost(totalSecFloat), totalSecFloat)
                            trimRange = trimRange.start..nowSec
                        },
                        onPlus = {
                            val (s, e) = AppLogic.nudgeTrimRange(trimRange.start, trimRange.endInclusive, false, 0.5f, totalSecFloat)
                            trimRange = s..e
                            exoPlayer.seekTo((e * 1000f).toLong())
                        },
                    )

                    OutlinedButton(
                        onClick = {
                            previewTrimLoop = !previewTrimLoop
                            if (previewTrimLoop) {
                                exoPlayer.seekTo((trimRange.start * 1000f).toLong())
                                exoPlayer.play()
                            }
                        },
                        shape = RoundedCornerShape(12.dp),
                        contentPadding = PaddingValues(horizontal = 14.dp, vertical = 10.dp),
                        modifier = Modifier
                            .fillMaxWidth()
                            .heightIn(min = 46.dp),
                    ) {
                        Text(
                            text = if (previewTrimLoop) "Stop Trim Preview" else "Preview Trimmed Selection",
                            maxLines = 1,
                            softWrap = false,
                        )
                    }

                    // Full-width stacked export actions so labels NEVER clip on any mobile phone!
                    Button(
                        onClick = {
                            exoPlayer.pause()
                            onTrimVideo(video, trimRange.start.toDouble(), trimRange.endInclusive.toDouble(), false)
                        },
                        enabled = !isTrimming && (trimRange.endInclusive - trimRange.start) >= 0.25f,
                        shape = RoundedCornerShape(12.dp),
                        contentPadding = PaddingValues(horizontal = 14.dp, vertical = 12.dp),
                        modifier = Modifier
                            .fillMaxWidth()
                            .heightIn(min = 48.dp),
                    ) {
                        if (isTrimming) {
                            CircularProgressIndicator(modifier = Modifier.size(18.dp), strokeWidth = 2.dp, color = Color.White)
                            Spacer(Modifier.size(8.dp))
                            Text("Trimming clip...", maxLines = 1, softWrap = false)
                        } else {
                            Text("Save as New Trimmed Clip", maxLines = 1, softWrap = false)
                        }
                    }

                    OutlinedButton(
                        onClick = {
                            exoPlayer.pause()
                            onTrimVideo(video, trimRange.start.toDouble(), trimRange.endInclusive.toDouble(), true)
                        },
                        enabled = !isTrimming && (trimRange.endInclusive - trimRange.start) >= 0.25f,
                        shape = RoundedCornerShape(12.dp),
                        contentPadding = PaddingValues(horizontal = 14.dp, vertical = 12.dp),
                        modifier = Modifier
                            .fillMaxWidth()
                            .heightIn(min = 46.dp),
                    ) {
                        Text("Replace Original File", maxLines = 1, softWrap = false)
                    }
                }
            }

            // Quick Library Clips Switcher
            if (playlist.size > 1) {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(
                        text = "Library Clips (${playlist.size})",
                        style = MaterialTheme.typography.labelLarge,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        items(playlist, key = { it.id }) { clip ->
                            FilterChip(
                                selected = clip.id == video.id,
                                onClick = { if (!isTrimming) onSelectVideo(clip.id) },
                                label = {
                                    Text(
                                        text = clip.title.take(26),
                                        maxLines = 1,
                                        softWrap = false,
                                        overflow = TextOverflow.Ellipsis,
                                    )
                                },
                            )
                        }
                    }
                }
            }

            Spacer(Modifier.height(16.dp))
        }
    }
}

@Composable
private fun TrimStatPill(
    label: String,
    value: String,
    highlight: Boolean,
    modifier: Modifier = Modifier,
) {
    Column(
        modifier = modifier
            .clip(RoundedCornerShape(10.dp))
            .background(
                if (highlight) MaterialTheme.colorScheme.primaryContainer.copy(alpha = 0.65f)
                else MaterialTheme.colorScheme.surfaceVariant
            )
            .padding(horizontal = 8.dp, vertical = 8.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text(
            text = label,
            style = MaterialTheme.typography.labelMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            maxLines = 1,
            softWrap = false,
        )
        Text(
            text = value,
            style = MaterialTheme.typography.labelSmall,
            fontWeight = FontWeight.Bold,
            color = if (highlight) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurface,
            maxLines = 1,
            softWrap = false,
        )
    }
}

@Composable
private fun TrimEdgeAdjustRow(
    edgeLabel: String,
    enabled: Boolean,
    onMinus: () -> Unit,
    onSetNow: () -> Unit,
    onPlus: () -> Unit,
) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Text(
            text = edgeLabel,
            style = MaterialTheme.typography.labelLarge,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            maxLines = 1,
            softWrap = false,
            modifier = Modifier.widthIn(min = 42.dp),
        )
        OutlinedButton(
            onClick = onMinus,
            enabled = enabled,
            shape = RoundedCornerShape(10.dp),
            contentPadding = PaddingValues(horizontal = 8.dp, vertical = 8.dp),
            modifier = Modifier
                .weight(1f)
                .heightIn(min = 42.dp),
        ) {
            Text("−0.5s", style = MaterialTheme.typography.labelMedium, maxLines = 1, softWrap = false)
        }
        OutlinedButton(
            onClick = onSetNow,
            enabled = enabled,
            shape = RoundedCornerShape(10.dp),
            contentPadding = PaddingValues(horizontal = 8.dp, vertical = 8.dp),
            modifier = Modifier
                .weight(1.25f)
                .heightIn(min = 42.dp),
        ) {
            Text("Set Now", style = MaterialTheme.typography.labelMedium, maxLines = 1, softWrap = false)
        }
        OutlinedButton(
            onClick = onPlus,
            enabled = enabled,
            shape = RoundedCornerShape(10.dp),
            contentPadding = PaddingValues(horizontal = 8.dp, vertical = 8.dp),
            modifier = Modifier
                .weight(1f)
                .heightIn(min = 42.dp),
        ) {
            Text("+0.5s", style = MaterialTheme.typography.labelMedium, maxLines = 1, softWrap = false)
        }
    }
}
