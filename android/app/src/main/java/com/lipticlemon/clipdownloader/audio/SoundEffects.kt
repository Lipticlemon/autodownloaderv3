package com.lipticlemon.clipdownloader.audio

import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioTrack
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlin.math.PI
import kotlin.math.exp
import kotlin.math.sin

/**
 * Synthesizes Clip Downloader's signature two-note warm harmonic completion chime
 * (E5 -> B5) in memory using PCM AudioTrack, matching the Windows v2 audio cue
 * without shipping external sound files.
 */
object SoundEffects {
    private const val SAMPLE_RATE = 44_100
    private const val DURATION_SECS = 0.62

    suspend fun playDownloadCompleteChime(enabled: Boolean = true) {
        if (!enabled) return
        withContext(Dispatchers.Default) {
            runCatching {
                val pcm = synthesizeChimePcm()
                val minBuf = AudioTrack.getMinBufferSize(
                    SAMPLE_RATE,
                    AudioFormat.CHANNEL_OUT_MONO,
                    AudioFormat.ENCODING_PCM_16BIT,
                ).coerceAtLeast(pcm.size * 2)

                val track = AudioTrack.Builder()
                    .setAudioAttributes(
                        AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_NOTIFICATION_EVENT)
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
                    .setTransferMode(AudioTrack.MODE_STATIC)
                    .setBufferSizeInBytes(maxOf(minBuf, pcm.size * 2))
                    .build()

                try {
                    track.write(pcm, 0, pcm.size)
                    track.play()
                    Thread.sleep((DURATION_SECS * 1000).toLong() + 40L)
                } finally {
                    runCatching { track.stop() }
                    track.release()
                }
            }
        }
    }

    internal fun synthesizeChimePcm(): ShortArray {
        val totalSamples = (SAMPLE_RATE * DURATION_SECS).toInt()
        val samples = ShortArray(totalSamples)
        for (i in 0 until totalSamples) {
            val t = i.toDouble() / SAMPLE_RATE.toDouble()
            var value = 0.0

            // Note 1: E5 (659.25 Hz) + soft octave overtone (1318.5 Hz)
            if (t >= 0.0 && t < 0.36) {
                val env1 = attackDecayEnvelope(t, attack = 0.012, decay = 8.5)
                val body = sin(2.0 * PI * 659.25 * t) * 0.65
                val shimmer = sin(2.0 * PI * 1318.5 * t) * 0.16
                value += (body + shimmer) * env1
            }

            // Note 2: B5 (987.77 Hz) + soft harmonic (1975.53 Hz) starting at 0.11s
            if (t >= 0.11) {
                val nt = t - 0.11
                val env2 = attackDecayEnvelope(nt, attack = 0.014, decay = 6.2)
                val body = sin(2.0 * PI * 987.77 * nt) * 0.72
                val shimmer = sin(2.0 * PI * 1975.53 * nt) * 0.14
                value += (body + shimmer) * env2
            }

            val clamped = (value * 0.34).coerceIn(-0.98, 0.98)
            samples[i] = (clamped * Short.MAX_VALUE).toInt().toShort()
        }
        return samples
    }

    private fun attackDecayEnvelope(t: Double, attack: Double, decay: Double): Double {
        val a = if (t < attack) t / attack else 1.0
        return a * exp(-decay * (t - attack).coerceAtLeast(0.0))
    }
}
