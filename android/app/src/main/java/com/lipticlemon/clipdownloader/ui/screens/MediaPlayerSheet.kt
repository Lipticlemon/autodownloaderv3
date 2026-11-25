package com.lipticlemon.clipdownloader.ui.screens

import android.net.Uri
import android.view.ViewGroup
import androidx.compose.foundation.background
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
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.ContentCut
import androidx.compose.material.icons.rounded.MusicNote
import androidx.compose.material.icons.rounded.Pause
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.Repeat
import androidx.compose.material.icons.rounded.SkipNext
import androidx.compose.material.icons.rounded.SkipPrevious
import androidx.compose.material.icons.rounded.VolumeOff
import androidx.compose.material.icons.rounded.VolumeUp
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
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

/**
 * Built-in Library Media Player & Instant Video Trimmer powered by Jetpack Media3 ExoPlayer + Transformer.
 * Supports MP4 video & MP3 audio playback, speed (0.5x-2x), loop, mute, prev/next clip navigation,
 * visual trim range slider, preview trim loop, and instant Replace Original / Save as Copy.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun MediaPlayerScreen(
    video: LibraryVideo,
    playlist: List<LibraryVideo>,
    isTrimming: Boolean,
    onClose: () -> Unit,
    onSelectVideo: (String) -> Unit,
    onTrimVideo: (LibraryVideo, Double, Double, Boolean) -> Unit,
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
    var speedIndex by remember { mutableStateOf(2) } // 1.0x
    val speeds = listOf(0.5f, 0.75f, 1.0f, 1.25f, 1.5f, 2.0f)

    var trimRange by remember(video.id, video.modifiedAt) {
        mutableStateOf(0f..((video.durationSeconds ?: 10L).coerceAtLeast(1L).toFloat()))
    }
    var previewTrimLoop by remember(video.id) { mutableStateOf(false) }

    // Load clip whenever video path or modified timestamp changes (e.g. instant update after trim!)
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

    // Smooth playback ticker + trim preview loop
    LaunchedEffect(exoPlayer, previewTrimLoop, trimRange) {
        while (true) {
            val pos = exoPlayer.currentPosition.coerceAtLeast(0L)
            val dur = exoPlayer.duration
            positionMs = pos
            if (dur > 0L && dur != durationMs) {
                durationMs = dur
                val maxSec = (dur / 1000f).coerceAtLeast(1f)
                if (trimRange.endInclusive > maxSec) {
                    trimRange = trimRange.start.coerceAtMost(maxSec - 0.2f).coerceAtLeast(0f)..maxSec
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
                .padding(horizontal = 16.dp, vertical = 14.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            // Header
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = video.title,
                        style = MaterialTheme.typography.titleMedium,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    Text(
                        text = "${video.slotName} · ${video.format} · ${video.quality} · ${AppLogic.formatBytes(video.fileSize)}",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                IconButton(onClick = onClose) {
                    Icon(Icons.Rounded.Close, contentDescription = "Close player")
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
                            modifier = Modifier.size(56.dp),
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

            // Timeline Scrubber
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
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
            }

            // Transport Controls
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
                        isMuted = !isMuted
                        exoPlayer.volume = if (isMuted) 0f else 1f
                    }
                ) {
                    Icon(
                        if (isMuted) Icons.Rounded.VolumeOff else Icons.Rounded.VolumeUp,
                        contentDescription = "Mute",
                    )
                }

                Button(
                    onClick = {
                        if (exoPlayer.isPlaying) exoPlayer.pause() else exoPlayer.play()
                    },
                    shape = RoundedCornerShape(24.dp),
                    modifier = Modifier.size(56.dp),
                ) {
                    Icon(
                        if (isPlaying) Icons.Rounded.Pause else Icons.Rounded.PlayArrow,
                        contentDescription = "Play or pause",
                    )
                }

                IconButton(
                    onClick = {
                        isLooping = !isLooping
                        exoPlayer.repeatMode = if (isLooping) Player.REPEAT_MODE_ONE else Player.REPEAT_MODE_OFF
                    }
                ) {
                    Icon(
                        Icons.Rounded.Repeat,
                        contentDescription = "Loop",
                        tint = if (isLooping) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }

                IconButton(
                    onClick = { nextVideo?.let { onSelectVideo(it.id) } },
                    enabled = nextVideo != null,
                ) {
                    Icon(Icons.Rounded.SkipNext, contentDescription = "Next clip")
                }

                TextButton(
                    onClick = {
                        speedIndex = (speedIndex + 1) % speeds.size
                        exoPlayer.setPlaybackSpeed(speeds[speedIndex])
                    }
                ) {
                    Text("${speeds[speedIndex]}x", style = MaterialTheme.typography.labelLarge)
                }
            }

            HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)

            // Built-in Instant Video Trimmer Card
            Card(
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                shape = RoundedCornerShape(18.dp),
                modifier = Modifier.fillMaxWidth(),
            ) {
                Column(
                    modifier = Modifier.padding(16.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Icon(Icons.Rounded.ContentCut, contentDescription = null, tint = MaterialTheme.colorScheme.primary)
                        Text("Trim Clip & Update Instantly", style = MaterialTheme.typography.titleMedium)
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

                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        Text(
                            text = "Start: ${AppLogic.formatClockWithTenths(trimRange.start.toDouble())}",
                            style = MaterialTheme.typography.labelSmall,
                        )
                        Text(
                            text = "Selection: ${AppLogic.formatClockWithTenths((trimRange.endInclusive - trimRange.start).toDouble())}",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.primary,
                        )
                        Text(
                            text = "End: ${AppLogic.formatClockWithTenths(trimRange.endInclusive.toDouble())}",
                            style = MaterialTheme.typography.labelSmall,
                        )
                    }

                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        OutlinedButton(
                            onClick = {
                                val nowSec = (positionMs / 1000f).coerceIn(0f, (trimRange.endInclusive - 0.3f).coerceAtLeast(0f))
                                trimRange = nowSec..trimRange.endInclusive
                            },
                            modifier = Modifier.weight(1f),
                            shape = RoundedCornerShape(10.dp),
                        ) {
                            Text("Set Start = Now", style = MaterialTheme.typography.labelMedium)
                        }
                        OutlinedButton(
                            onClick = {
                                val nowSec = (positionMs / 1000f).coerceIn((trimRange.start + 0.3f).coerceAtMost(totalSecFloat), totalSecFloat)
                                trimRange = trimRange.start..nowSec
                            },
                            modifier = Modifier.weight(1f),
                            shape = RoundedCornerShape(10.dp),
                        ) {
                            Text("Set End = Now", style = MaterialTheme.typography.labelMedium)
                        }
                    }

                    OutlinedButton(
                        onClick = {
                            previewTrimLoop = !previewTrimLoop
                            if (previewTrimLoop) {
                                exoPlayer.seekTo((trimRange.start * 1000f).toLong())
                                exoPlayer.play()
                            }
                        },
                        modifier = Modifier.fillMaxWidth().height(42.dp),
                        shape = RoundedCornerShape(10.dp),
                    ) {
                        Text(if (previewTrimLoop) "Stop Trim Preview" else "Preview Trimmed Selection")
                    }

                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        Button(
                            onClick = {
                                exoPlayer.pause()
                                onTrimVideo(video, trimRange.start.toDouble(), trimRange.endInclusive.toDouble(), true)
                            },
                            enabled = !isTrimming && (trimRange.endInclusive - trimRange.start) >= 0.25f,
                            modifier = Modifier.weight(1f).height(46.dp),
                            shape = RoundedCornerShape(12.dp),
                        ) {
                            if (isTrimming) {
                                CircularProgressIndicator(modifier = Modifier.size(18.dp), strokeWidth = 2.dp, color = Color.White)
                            } else {
                                Text("Replace Original")
                            }
                        }
                        OutlinedButton(
                            onClick = {
                                exoPlayer.pause()
                                onTrimVideo(video, trimRange.start.toDouble(), trimRange.endInclusive.toDouble(), false)
                            },
                            enabled = !isTrimming && (trimRange.endInclusive - trimRange.start) >= 0.25f,
                            modifier = Modifier.weight(1f).height(46.dp),
                            shape = RoundedCornerShape(12.dp),
                        ) {
                            Text("Save as Copy")
                        }
                    }
                }
            }
            Spacer(Modifier.height(16.dp))
        }
    }
}
