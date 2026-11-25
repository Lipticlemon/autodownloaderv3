package com.lipticlemon.clipdownloader.audio

import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioTrack
import android.media.ToneGenerator
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlin.math.PI
import kotlin.math.exp
import kotlin.math.sin

/**
 * Synthesizes Clip Downloader's signature two-note warm harmonic completion chime
 * (E5 -> B5) in memory using streaming PCM AudioTrack on USAGE_MEDIA (so it plays
 * reliably on phone speakers & headphones even when Notification stream is muted),
 * with an automatic ToneGenerator fallback if AudioTrack fails to initialize.
 */
object SoundEffects {
    private const val SAMPLE_RATE = 44_100
    private const val LEAD_IN_SECS = 0.025
    private const val CHIME_SECS = 0.65
    private const val TAIL_SECS = 0.14
    private const val TOTAL_SECS = LEAD_IN_SECS + CHIME_SECS + TAIL_SECS

    suspend fun playDownloadCompleteChime(enabled: Boolean = true): Boolean {
        if (!enabled) return false
        return withContext(Dispatchers.Default) {
            val playedTrack = runCatching {
                val pcm = synthesizeChimePcm()
                val minBuf = AudioTrack.getMinBufferSize(
                    SAMPLE_RATE,
                    AudioFormat.CHANNEL_OUT_MONO,
                    AudioFormat.ENCODING_PCM_16BIT,
                )
                if (minBuf <= 0) return@runCatching false

                val bufferBytes = maxOf(minBuf * 2, 8192)
                val track = AudioTrack.Builder()
                    .setAudioAttributes(
                        AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_MEDIA)
                            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                            .build()
                    )
                    .setAudioFormat(
                        AudioFormat.Builder()
                            .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                            .setSampleRate(SAMPLE_RATE)
                            .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                            .build()
                    )
                    .setTransferMode(AudioTrack.MODE_STREAM)
                    .setBufferSizeInBytes(bufferBytes)
                    .build()

                try {
                    if (track.state != AudioTrack.STATE_INITIALIZED) {
                        return@runCatching false
                    }
                    track.setVolume(AudioTrack.getMaxVolume())
                    track.play()

                    var offset = 0
                    val chunkSize = 2048
                    while (offset < pcm.size) {
                        val toWrite = minOf(chunkSize, pcm.size - offset)
                        val written = track.write(pcm, offset, toWrite, AudioTrack.WRITE_BLOCKING)
                        if (written <= 0) break
                        offset += written
                    }

                    // Wait for audio hardware pipeline to finish draining the tail
                    val deadline = System.currentTimeMillis() + 500L
                    while (System.currentTimeMillis() < deadline && track.playbackHeadPosition < pcm.size) {
                        Thread.sleep(20L)
                    }
                    offset > 0
                } finally {
                    runCatching { track.pause() }
                    runCatching { track.flush() }
                    runCatching { track.stop() }
                    runCatching { track.release() }
                }
            }.getOrDefault(false)

            if (playedTrack) return@withContext true

            // Reliable fallback using Android's native ToneGenerator on STREAM_MUSIC
            runCatching {
                val tg = ToneGenerator(AudioManager.STREAM_MUSIC, 88)
                try {
                    tg.startTone(ToneGenerator.TONE_PROP_ACK, 260)
                    Thread.sleep(300L)
                    true
                } finally {
                    runCatching { tg.release() }
                }
            }.getOrDefault(false)
        }
    }

    internal fun synthesizeChimePcm(): ShortArray {
        val totalSamples = (SAMPLE_RATE * TOTAL_SECS).toInt()
        val samples = ShortArray(totalSamples)
        for (i in 0 until totalSamples) {
            val rawT = i.toDouble() / SAMPLE_RATE.toDouble()
            val t = rawT - LEAD_IN_SECS
            if (t < 0.0 || t > CHIME_SECS) {
                samples[i] = 0
                continue
            }

            var value = 0.0

            // Note 1: E5 (659.25 Hz) + crisp octave harmonic (1318.5 Hz)
            if (t < 0.40) {
                val env1 = attackDecayEnvelope(t, attack = 0.008, decay = 6.8)
                val body = sin(2.0 * PI * 659.25 * t) * 0.72
                val shimmer = sin(2.0 * PI * 1318.5 * t) * 0.22
                value += (body + shimmer) * env1
            }

            // Note 2: B5 (987.77 Hz) + airy harmonic (1975.53 Hz) starting at 0.11s
            if (t >= 0.11) {
                val nt = t - 0.11
                val env2 = attackDecayEnvelope(nt, attack = 0.009, decay = 5.2)
                val body = sin(2.0 * PI * 987.77 * nt) * 0.78
                val shimmer = sin(2.0 * PI * 1975.53 * nt) * 0.20
                value += (body + shimmer) * env2
            }

            // Clear, warm, audible volume on mobile speakers without clipping
            val clamped = (value * 0.78).coerceIn(-0.96, 0.96)
            samples[i] = (clamped * Short.MAX_VALUE).toInt().toShort()
        }
        return samples
    }

    private fun attackDecayEnvelope(t: Double, attack: Double, decay: Double): Double {
        val a = if (t < attack) t / attack else 1.0
        return a * exp(-decay * (t - attack).coerceAtLeast(0.0))
    }
}
