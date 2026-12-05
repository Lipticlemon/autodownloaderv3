package com.lipticlemon.clipdownloader

import com.lipticlemon.clipdownloader.audio.SoundEffects
import com.lipticlemon.clipdownloader.engine.AppLogic
import com.lipticlemon.clipdownloader.engine.EngineErrorKind
import com.lipticlemon.clipdownloader.model.LibraryFormatFilter
import com.lipticlemon.clipdownloader.model.LibrarySortMode
import com.lipticlemon.clipdownloader.model.LibraryVideo
import com.lipticlemon.clipdownloader.model.LicenseProof
import com.lipticlemon.clipdownloader.model.ReferralPermit
import com.lipticlemon.clipdownloader.model.RuntimePolicy
import com.lipticlemon.clipdownloader.security.SecurityGuard
import com.lipticlemon.clipdownloader.security.VaultCrypto
import com.lipticlemon.clipdownloader.updater.ApkSignatureInspector
import com.lipticlemon.clipdownloader.updater.SemverUtil
import org.bouncycastle.crypto.generators.Ed25519KeyPairGenerator
import org.bouncycastle.crypto.params.Ed25519KeyGenerationParameters
import org.bouncycastle.crypto.params.Ed25519PrivateKeyParameters
import org.bouncycastle.crypto.params.Ed25519PublicKeyParameters
import org.bouncycastle.crypto.signers.Ed25519Signer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.security.SecureRandom
import java.util.Base64

class AppLogicAndSecurityTest {

    private fun generateEd25519Pair(): Pair<Ed25519PrivateKeyParameters, String> {
        val gen = Ed25519KeyPairGenerator()
        gen.init(Ed25519KeyGenerationParameters(SecureRandom()))
        val kp = gen.generateKeyPair()
        val priv = kp.private as Ed25519PrivateKeyParameters
        val pub = kp.public as Ed25519PublicKeyParameters
        val pubB64 = Base64.getEncoder().encodeToString(pub.encoded)
        return priv to pubB64
    }

    private fun signMessage(priv: Ed25519PrivateKeyParameters, message: String): String {
        val signer = Ed25519Signer()
        signer.init(true, priv)
        val bytes = message.toByteArray(Charsets.UTF_8)
        signer.update(bytes, 0, bytes.size)
        return Base64.getEncoder().encodeToString(signer.generateSignature())
    }

    @Test
    fun extractsAndValidatesUrlsAndBlocksSsrf() {
        val extracted = AppLogic.extractFirstDownloadableUrl("Check this out https://www.youtube.com/watch?v=dQw4w9WgXcQ!")
        assertEquals("https://www.youtube.com/watch?v=dQw4w9WgXcQ", extracted)

        assertTrue(AppLogic.validateUrl("http://127.0.0.1/admin").isFailure)
        assertTrue(AppLogic.validateUrl("http://169.254.169.254/latest/meta-data/").isFailure)
        assertTrue(AppLogic.validateUrl("http://192.168.1.5/video.mp4").isFailure)
        assertTrue(AppLogic.validateUrl("file:///etc/passwd").isFailure)

        val batch = AppLogic.parseBatchUrls(
            """
            https://www.tiktok.com/@creator/video/123456
            not a url
            https://www.instagram.com/reel/ABC123/
            https://www.tiktok.com/@creator/video/123456
            """.trimIndent()
        )
        assertEquals(2, batch.size)
    }

    @Test
    fun normalizesCustomFileNamesAndRejectsReserved() {
        assertEquals("MyClip01", AppLogic.normalizeFileName("  My:Clip*01?  ").getOrThrow())
        assertEquals("My Clip 01", AppLogic.normalizeFileName("  My   Clip 01  ").getOrThrow())
        assertTrue(AppLogic.normalizeFileName("CON").isFailure)
        assertTrue(AppLogic.normalizeFileName("nul.mp4").isFailure)
        assertTrue(AppLogic.normalizeFileName("///:::").isFailure)
    }

    @Test
    fun parsesAndValidatesTrimRanges() {
        assertEquals(15.0, AppLogic.parseTimestampSeconds("15")!!, 0.001)
        assertEquals(95.5, AppLogic.parseTimestampSeconds("1:35.5")!!, 0.001)
        assertEquals(3661.0, AppLogic.parseTimestampSeconds("1:01:01")!!, 0.001)
        assertNull(AppLogic.parseTimestampSeconds("1:99"))

        assertTrue(AppLogic.validateTrimRange("0:10", "0:45").isSuccess)
        assertTrue(AppLogic.validateTrimRange("0:45", "0:10").isFailure)
    }

    @Test
    fun verifiesEd25519LicenseProofPolicyReferralPermitAndManifest() {
        val (priv, pubB64) = generateEd25519Pair()
        val now = 1_750_000_000L
        val nonce = "abc123nonce"
        val deviceId = "device-hash-001"
        val expiresAt = "2027-01-01T00:00:00Z"

        // 1. License proof
        val proofMsg = SecurityGuard.canonicalProofMessage(nonce, deviceId, expiresAt, now)
        val proof = LicenseProof(nonce = nonce, issuedAt = now, signature = signMessage(priv, proofMsg))
        assertTrue(SecurityGuard.verifyLicenseProof(pubB64, nonce, deviceId, expiresAt, proof, now + 10).isSuccess)
        assertTrue(SecurityGuard.verifyLicenseProof(pubB64, "wrong-nonce", deviceId, expiresAt, proof, now + 10).isFailure)
        assertTrue(SecurityGuard.verifyLicenseProof(pubB64, nonce, deviceId, expiresAt, proof, now + 999).isFailure)

        // 2. Runtime policy
        val unsignedPolicy = RuntimePolicy(
            version = 1,
            nonce = nonce,
            mode = "licensed",
            issuedAt = now,
            expiresAt = now + 900,
            engineSha256 = "a".repeat(64),
            maxFragments = 4,
            formatH264 = "bestvideo[vcodec^=avc1]+bestaudio[ext=m4a]/best",
            formatStandard = "bestvideo+bestaudio/best",
            signature = "",
        )
        val policyMsg = SecurityGuard.canonicalRuntimePolicyMessage(nonce, deviceId, unsignedPolicy)
        val signedPolicy = unsignedPolicy.copy(signature = signMessage(priv, policyMsg))
        assertTrue(SecurityGuard.verifyRuntimePolicy(pubB64, nonce, deviceId, "licensed", signedPolicy, now + 20).isSuccess)
        assertTrue(SecurityGuard.verifyRuntimePolicy(pubB64, nonce, deviceId, "referral", signedPolicy, now + 20).isFailure)

        // 3. Referral v3 URL-bound permit
        val urlHash = SecurityGuard.hashDownloadUrl("https://youtube.com/watch?v=test123")
        val permitMsg = SecurityGuard.canonicalReferralPermitV3Message(nonce, deviceId, 4, urlHash, now)
        val permit = ReferralPermit(
            version = 3,
            nonce = nonce,
            issuedAt = now,
            remainingClips = 4,
            urlHash = urlHash,
            signature = signMessage(priv, permitMsg),
        )
        assertTrue(SecurityGuard.verifyReferralPermitV3(pubB64, nonce, deviceId, 4, urlHash, permit, now + 5).isSuccess)
        assertTrue(SecurityGuard.verifyReferralPermitV3(pubB64, nonce, deviceId, 4, "different-hash", permit, now + 5).isFailure)

        // 4. Signed Android update manifest
        val manifestUrl = "https://autodownloader-r2.digital-world-9896a4.workers.dev/android/packages/Clip-Downloader-2.2.0.apk"
        val apkSha = "b".repeat(64)
        val manifestMsg = SecurityGuard.canonicalManifestMessage("2.2.0", manifestUrl, apkSha, "2026-11-25T00:00:00Z")
        val manifestSig = signMessage(priv, manifestMsg)
        assertTrue(
            SecurityGuard.verifyUpdateManifestSignature(pubB64, "2.2.0", manifestUrl, apkSha, "2026-11-25T00:00:00Z", manifestSig).isSuccess
        )
        assertTrue(
            SecurityGuard.verifyUpdateManifestSignature(pubB64, "2.2.0", "https://evil.invalid/a.apk", apkSha, "2026-11-25T00:00:00Z", manifestSig).isFailure
        )
    }

    @Test
    fun enforcesSecurityUrlAllowlistAndSanitizesEngineOutput() {
        assertTrue(SecurityGuard.assertAllowedSecurityUrl("https://autodownloader-license.digital-world-9896a4.workers.dev/api/validate").isSuccess)
        assertTrue(SecurityGuard.assertAllowedSecurityUrl("https://autodownloader-r2.digital-world-9896a4.workers.dev/android/latest.json").isSuccess)
        assertTrue(SecurityGuard.assertAllowedSecurityUrl("http://autodownloader-license.digital-world-9896a4.workers.dev/api/validate").isFailure)
        assertTrue(SecurityGuard.assertAllowedSecurityUrl("https://evil.example.com/api/validate").isFailure)

        val sanitized = SecurityGuard.sanitizeEngineText("ERROR: yt-dlp failed; see https://github.com/yt-dlp/yt-dlp#readme via ffmpeg.exe")
        assertFalse(sanitized.contains("yt-dlp", ignoreCase = true))
        assertFalse(sanitized.contains("ffmpeg", ignoreCase = true))
        assertTrue(sanitized.contains("Media Core"))
    }

    @Test
    fun evaluatesSemverUpdatesAndFiltersLibraryProperly() {
        val outdated = SemverUtil.evaluateManifestVersion(
            currentVersion = "2.1.0",
            latestVersion = "2.2.0",
            releaseNotes = "Security patch",
            downloadUrl = "https://autodownloader-r2.digital-world-9896a4.workers.dev/android/packages/app.apk",
            apkSha256 = "c".repeat(64),
        )
        assertTrue(outdated.updateRequired)

        val current = SemverUtil.evaluateManifestVersion("2.2.0", "2.2.0", "", null, null)
        assertFalse(current.updateRequired)

        val items = listOf(
            LibraryVideo("1", "b.mp4", "Bravo Clip", "/b.mp4", "/f", "Default", 0, "MP4", "1080p HD", 5000, 100, durationSeconds = 40),
            LibraryVideo("2", "a.mp3", "Alpha Audio", "/a.mp3", "/f", "Work", 1, "MP3", "MP3 Audio", 2000, 200, durationSeconds = 120),
        )
        val mp3Only = AppLogic.filterAndSortLibrary(items, "", null, LibraryFormatFilter.MP3, LibrarySortMode.NEWEST)
        assertEquals(1, mp3Only.size)
        assertEquals("Alpha Audio", mp3Only.first().title)

        val byLongest = AppLogic.filterAndSortLibrary(items, "", null, LibraryFormatFilter.ALL, LibrarySortMode.LONGEST)
        assertEquals("Alpha Audio", byLongest.first().title)

        val pcm = SoundEffects.synthesizeChimePcm()
        assertTrue(pcm.isNotEmpty())
    }

    @Test
    fun resolvesPublicMediaFoldersAndNudgesTrimBoundsSafely() {
        assertEquals("Movies/ClipDownloader/Default", AppLogic.publicRelativeFolderFor("MP4", "Default"))
        assertEquals("Music/ClipDownloader/Podcasts", AppLogic.publicRelativeFolderFor("MP3", "Podcasts"))
        assertEquals("Movies/ClipDownloader/Default", AppLogic.publicRelativeFolderFor("mp4", "///"))

        val (s1, e1) = AppLogic.nudgeTrimRange(10f, 20f, edgeStart = true, deltaSec = 0.5f, totalSec = 60f)
        assertEquals(10.5f, s1, 0.001f)
        assertEquals(20f, e1, 0.001f)

        val (s2, e2) = AppLogic.nudgeTrimRange(19.6f, 20f, edgeStart = true, deltaSec = 5f, totalSec = 60f)
        assertEquals(19.75f, s2, 0.001f)
        assertEquals(20f, e2, 0.001f)

        val (s3, e3) = AppLogic.nudgeTrimRange(10f, 10.4f, edgeStart = false, deltaSec = -5f, totalSec = 60f)
        assertEquals(10f, s3, 0.001f)
        assertEquals(10.25f, e3, 0.001f)
    }

    @Test
    fun resolvesSignedRuntimePolicyFormatSelectorsWithoutUnreplacedPlaceholders() {
        val policy = RuntimePolicy(
            version = 1,
            nonce = "n1",
            mode = "referral",
            issuedAt = 100L,
            expiresAt = 200L,
            formatH264 = "bv*[vcodec^=avc1]{filter}+ba[ext=m4a]/b[ext=mp4]{filter}/b{filter}",
            formatStandard = "bv*{filter}+ba/b{filter}",
            signature = "sig",
        )
        val bestH264 = AppLogic.buildVideoFormatSelector(quality = 0, h264Compat = true, policy = policy, hasFfmpeg = true)
        assertFalse(bestH264.contains("{filter}"))
        assertEquals("bv*[vcodec^=avc1]+ba[ext=m4a]/b[ext=mp4]/b", bestH264)

        val hd1080 = AppLogic.buildVideoFormatSelector(quality = 1, h264Compat = true, policy = policy, hasFfmpeg = true)
        assertFalse(hd1080.contains("{filter}"))
        assertTrue(hd1080.contains("[height<=1080]"))

        val hd720Std = AppLogic.buildVideoFormatSelector(quality = 2, h264Compat = false, policy = policy, hasFfmpeg = true)
        assertEquals("bv*[height<=720]+ba/b[height<=720]", hd720Std)

        val noFfmpeg = AppLogic.buildVideoFormatSelector(quality = 1, h264Compat = true, policy = policy, hasFfmpeg = false)
        assertEquals("best[height<=1080][ext=mp4]/best[height<=1080]/best", noFfmpeg)

        val pcm = SoundEffects.synthesizeChimePcm()
        val peak = pcm.maxOf { kotlin.math.abs(it.toInt()) }
        assertTrue("Expected clearly audible completion chime PCM peak", peak > 12_000)
    }

    @Test
    fun encryptsAndProtectsVaultRecordsWithAesGcm() {
        val keyA = VaultCrypto.deriveHardwareKey("com.lipticlemon.clipdownloader|device-seed-A|vivo|V2250|qcom")
        val keyB = VaultCrypto.deriveHardwareKey("com.lipticlemon.clipdownloader|device-seed-B|vivo|V2250|qcom")
        val plaintext = """{"licenseKey":"CLIP-XXXX-YYYY-ZZZZ","deviceId":"${"a".repeat(64)}"}""".toByteArray(Charsets.UTF_8)

        val blob1 = VaultCrypto.encrypt(plaintext, keyA)
        val blob2 = VaultCrypto.encrypt(plaintext, keyA)
        assertFalse("Each encryption must use a fresh random IV", blob1.contentEquals(blob2))

        val decrypted = VaultCrypto.decrypt(blob1, keyA)
        assertEquals(plaintext.toString(Charsets.UTF_8), decrypted.toString(Charsets.UTF_8))

        // Tampered ciphertext/GCM tag must fail authentication
        val tampered = blob1.copyOf()
        tampered[tampered.lastIndex] = (tampered[tampered.lastIndex].toInt() xor 0xFF).toByte()
        assertTrue(runCatching { VaultCrypto.decrypt(tampered, keyA) }.isFailure)

        // Different hardware-derived key must fail decryption
        assertTrue(runCatching { VaultCrypto.decrypt(blob1, keyB) }.isFailure)

        // Corrupted/truncated blob must fail safely
        assertTrue(runCatching { VaultCrypto.decrypt(ByteArray(4), keyA) }.isFailure)
    }

    @Test
    fun normalizesSocialUrlsRewritesTikTokPhotosAndFormatsEngineErrorsCleanly() {
        // Exact TikTok photo link from mobile report
        val tiktokPhotoRaw = "https://www.tiktok.com/@frealyy11/photo/7711573561923620116?_r=1&_t=ZS-9BhantPnhSs"
        val normalizedTikTok = AppLogic.normalizeDownloadUrl(tiktokPhotoRaw)
        assertEquals("https://www.tiktok.com/@frealyy11/photo/7711573561923620116", normalizedTikTok)
        assertTrue(AppLogic.isTikTokPhotoUrl(normalizedTikTok))
        assertEquals(
            "https://www.tiktok.com/@frealyy11/video/7711573561923620116",
            AppLogic.extractTikTokPhotoToVideoUrl(normalizedTikTok),
        )

        // Preserves YouTube video ID & timestamp while stripping tracking noise
        val ytRaw = "https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s&si=track123&feature=shared"
        assertEquals("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s", AppLogic.normalizeDownloadUrl(ytRaw))

        // Rewrites embed wrapper domains & mobile TikTok links
        assertEquals("https://x.com/user/status/12345", AppLogic.normalizeDownloadUrl("https://vxtwitter.com/user/status/12345?s=20&t=abc"))
        assertEquals("https://www.instagram.com/reel/ABC/", AppLogic.normalizeDownloadUrl("https://ddinstagram.com/reel/ABC/?igsh=xyz"))
        assertEquals("https://www.tiktok.com/@_/video/987654321", AppLogic.normalizeDownloadUrl("https://m.tiktok.com/v/987654321.html"))

        // Short redirect detection
        assertTrue(AppLogic.isShortRedirectUrl("https://vt.tiktok.com/ZS9BhantPnh/"))
        assertTrue(AppLogic.isShortRedirectUrl("https://www.tiktok.com/t/ZP8test/"))
        assertTrue(AppLogic.isShortRedirectUrl("https://fb.watch/abc123/"))
        assertFalse(AppLogic.isShortRedirectUrl("https://www.youtube.com/watch?v=dQw4w9WgXcQ"))

        // Exact multi-line stderr dump from screenshot must be parsed cleanly with zero warning spam
        val rawDump = """
            WARNING: Your yt-dlp version (2025.11.12) is older than 90 days!
             It is strongly recommended to always use the latest version.
             Run "yt-dlp --update" or "yt-dlp -U" to update.
             To suppress this warning, add --no-update to your command/config.
            WARNING: [generic] Falling back on generic information extractor
            ERROR: Unsupported URL: https://www.tiktok.com/@frealyy11/photo/7711573561923620116?_r=1&_t=ZS-9BhantPnhSs
        """.trimIndent()

        assertEquals(EngineErrorKind.STALE_OR_EXTRACTOR, AppLogic.classifyEngineError(rawDump))
        val formatted = AppLogic.formatUserFacingEngineError(rawDump, normalizedTikTok)
        assertFalse(formatted.contains("WARNING", ignoreCase = true))
        assertFalse(formatted.contains("90 days", ignoreCase = true))
        assertFalse(formatted.contains("--update", ignoreCase = true))
        assertFalse(formatted.contains("\n"))
        assertTrue(formatted.length <= 140)
        assertTrue(formatted.contains("photo slideshow", ignoreCase = true))

        // Public folder routing for slideshow images
        assertEquals("Pictures/ClipDownloader/Default", AppLogic.publicRelativeFolderFor("jpg", "Default"))
    }

    @Test
    fun extractsV2SigningCertificateSha256FromApkSigningBlock() {
        val sampleCert = "CLIP-DOWNLOADER-SAMPLE-X509-DER-CERT-BYTES".toByteArray(Charsets.UTF_8)
        val expectedSha = SecurityGuard.sha256Hex(sampleCert)

        // Build minimal valid APK Signature Scheme v2 Signing Block
        fun lenPrefixed(payload: ByteArray): ByteArray {
            val out = ByteBuffer.allocate(4 + payload.size).order(ByteOrder.LITTLE_ENDIAN)
            out.putInt(payload.size)
            out.put(payload)
            return out.array()
        }

        val digestsSeq = lenPrefixed(ByteArray(0))
        val certsSeq = lenPrefixed(lenPrefixed(sampleCert))
        val signedData = lenPrefixed(digestsSeq + certsSeq)
        val signer = lenPrefixed(signedData)
        val signers = lenPrefixed(signer)

        val pairLen = 4L + signers.size.toLong()
        val blockSize = 8L + pairLen + 8L + 16L
        val blockBuf = ByteBuffer.allocate(8 + blockSize.toInt()).order(ByteOrder.LITTLE_ENDIAN)
        blockBuf.putLong(blockSize)
        blockBuf.putLong(pairLen)
        blockBuf.putInt(0x7109871a) // APK Signature Scheme v2 ID
        blockBuf.put(signers)
        blockBuf.putLong(blockSize)
        blockBuf.put("APK Sig Block 42".toByteArray(Charsets.US_ASCII))

        val tmpApk = File.createTempFile("clip-sig-test-", ".apk")
        try {
            tmpApk.writeBytes(ByteArray(64) + blockBuf.array() + ByteArray(32))
            val digests = ApkSignatureInspector.extractCertSha256Digests(tmpApk)
            assertEquals(setOf(expectedSha), digests)
        } finally {
            tmpApk.delete()
        }

        val colonFormatted = expectedSha.uppercase().chunked(2).joinToString(":")
        assertEquals(expectedSha, ApkSignatureInspector.normalizeCertSha256(colonFormatted))
        assertNull(ApkSignatureInspector.normalizeCertSha256("not-a-valid-sha"))

        val evaluated = SemverUtil.evaluateManifestVersion(
            currentVersion = "2.2.1",
            latestVersion = "2.2.2",
            releaseNotes = "Update",
            downloadUrl = "https://autodownloader-r2.digital-world-9896a4.workers.dev/android/packages/Clip-Downloader-2.2.2-android.apk",
            apkSha256 = "d".repeat(64),
            signingCertSha256 = colonFormatted,
        )
        assertTrue(evaluated.updateRequired)
        assertEquals(expectedSha, evaluated.signingCertSha256)
    }
}
