package com.lipticlemon.clipdownloader.security

import android.content.Context
import android.media.MediaDrm
import android.os.Build
import android.os.Debug
import android.os.SystemClock
import android.provider.Settings
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import com.lipticlemon.clipdownloader.BuildConfig
import com.lipticlemon.clipdownloader.model.LicenseProof
import com.lipticlemon.clipdownloader.model.MandatoryUpdateInfo
import com.lipticlemon.clipdownloader.model.ReferralPermit
import com.lipticlemon.clipdownloader.model.RuntimePolicy
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import org.bouncycastle.crypto.params.Ed25519PublicKeyParameters
import org.bouncycastle.crypto.signers.Ed25519Signer
import java.io.File
import java.io.FileInputStream
import java.net.URI
import java.security.KeyStore
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Base64
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec
import kotlin.math.abs

object SecurityGuard {
    const val MAX_PROOF_SKEW_SECS = 300L
    const val MAX_REFERRAL_PERMIT_AGE_SECS = 90L
    const val LICENSE_SESSION_LEASE_MS = 25L * 60L * 1000L // 25 min monotonic lease

    private val allowedHosts = setOf(
        "autodownloader-license.digital-world-9896a4.workers.dev",
        "autodownloader-r2.digital-world-9896a4.workers.dev",
    )

    private val tamperDetected = AtomicBoolean(false)
    private val lockoutActive = AtomicBoolean(false)
    @Volatile
    private var lockoutInfo: MandatoryUpdateInfo? = null

    private data class SessionState(
        val salt: ByteArray,
        val proofHex: String,
        val key: String,
        val deviceId: String,
        val leaseExpiresElapsedMs: Long,
    )

    private data class ReferralSessionPermit(
        val salt: ByteArray,
        val proofHex: String,
        val deviceId: String,
        val urlHash: String,
        val expiresAtSecs: Long,
        val issuedElapsedMs: Long,
    )

    private data class VerifiedPolicy(
        val policy: RuntimePolicy,
        val expiresElapsedMs: Long,
    )

    private val sessionLock = Any()
    private var activeSession: SessionState? = null
    private var activeReferralPermit: ReferralSessionPermit? = null
    private var activePolicy: VerifiedPolicy? = null
    private val usedPermitNonces = ConcurrentHashMap.newKeySet<String>()
    private val secureRandom = SecureRandom()

    fun pinnedPublicKeyB64(): String = BuildConfig.PINNED_PUBKEY_B64.trim()

    fun assertAllowedSecurityUrl(rawUrl: String): Result<Unit> {
        val uri = runCatching { URI(rawUrl.trim()) }.getOrNull()
            ?: return Result.failure(IllegalArgumentException("Invalid security endpoint URL."))
        if (!uri.scheme.equals("https", ignoreCase = true)) {
            return Result.failure(IllegalArgumentException("Security endpoints require HTTPS."))
        }
        val host = (uri.host ?: "").lowercase()
        if (host !in allowedHosts) {
            return Result.failure(IllegalArgumentException("Blocked unexpected security endpoint host."))
        }
        return Result.success(Unit)
    }

    fun sha256Hex(input: ByteArray): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(input)
        return digest.joinToString("") { "%02x".format(it) }
    }

    fun sha256Hex(text: String): String = sha256Hex(text.toByteArray(Charsets.UTF_8))

    fun sha256FileHex(file: File): Result<String> {
        if (!file.exists() || !file.isFile) {
            return Result.failure(IllegalStateException("File missing for integrity verification."))
        }
        return runCatching {
            val md = MessageDigest.getInstance("SHA-256")
            FileInputStream(file).use { fis ->
                val buf = ByteArray(65_536)
                while (true) {
                    val read = fis.read(buf)
                    if (read <= 0) break
                    md.update(buf, 0, read)
                }
            }
            md.digest().joinToString("") { "%02x".format(it) }
        }
    }

    fun hashDownloadUrl(cleanUrl: String): String = sha256Hex("clip-url-v1|${cleanUrl.trim()}")

    fun hashLicenseKey(key: String): String = sha256Hex(key.trim())

    fun canonicalProofMessage(
        nonce: String,
        deviceId: String,
        expiresAt: String?,
        issuedAt: Long,
    ): String {
        val exp = expiresAt ?: ""
        return "clip-license-v2|$nonce|$deviceId|active|$exp|$issuedAt"
    }

    fun canonicalRuntimePolicyMessage(
        nonce: String,
        deviceId: String,
        policy: RuntimePolicy,
    ): String {
        val eng = policy.engineSha256 ?: ""
        return "clip-policy-v1|$nonce|$deviceId|${policy.mode}|${policy.issuedAt}|${policy.expiresAt}|$eng|${policy.maxFragments}|${policy.formatH264}|${policy.formatStandard}"
    }

    fun canonicalReferralPermitV3Message(
        nonce: String,
        deviceId: String,
        remainingClips: Int,
        urlHash: String,
        issuedAt: Long,
    ): String = "clip-referral-v3|$nonce|$deviceId|$remainingClips|$urlHash|$issuedAt"

    fun canonicalManifestMessage(
        version: String,
        downloadUrl: String,
        engineSha256: String = "",
        pubDate: String = "",
    ): String = "clip-manifest-v1|${version.trim()}|${downloadUrl.trim()}|${engineSha256.trim().lowercase()}|${pubDate.trim()}"

    fun verifyEd25519Raw(
        pubKeyB64: String,
        message: String,
        signatureB64: String,
    ): Result<Unit> {
        val pkBytes = runCatching { Base64.getDecoder().decode(pubKeyB64.trim()) }.getOrNull()
            ?: return Result.failure(IllegalArgumentException("Invalid embedded verification key."))
        if (pkBytes.size != 32) {
            return Result.failure(IllegalArgumentException("Invalid embedded verification key length."))
        }
        val sigBytes = runCatching { Base64.getDecoder().decode(signatureB64.trim()) }.getOrNull()
            ?: return Result.failure(IllegalArgumentException("Invalid signature encoding."))
        if (sigBytes.size != 64) {
            return Result.failure(IllegalArgumentException("Invalid signature length."))
        }
        val msgBytes = message.toByteArray(Charsets.UTF_8)
        val ok = runCatching {
            val signer = Ed25519Signer()
            signer.init(false, Ed25519PublicKeyParameters(pkBytes, 0))
            signer.update(msgBytes, 0, msgBytes.size)
            signer.verifySignature(sigBytes)
        }.getOrDefault(false)
        return if (ok) {
            Result.success(Unit)
        } else {
            Result.failure(SecurityException("Cryptographic signature verification failed."))
        }
    }

    fun verifyLicenseProof(
        pubKeyB64: String,
        expectedNonce: String,
        expectedDeviceId: String,
        expiresAt: String?,
        proof: LicenseProof,
        nowSecs: Long = currentUnixSecs(),
    ): Result<Unit> {
        if (proof.nonce != expectedNonce) {
            return Result.failure(SecurityException("License response nonce mismatch."))
        }
        if (abs(nowSecs - proof.issuedAt) > MAX_PROOF_SKEW_SECS) {
            return Result.failure(SecurityException("License response timestamp expired. Check your device clock and try again."))
        }
        val msg = canonicalProofMessage(expectedNonce, expectedDeviceId, expiresAt, proof.issuedAt)
        return verifyEd25519Raw(pubKeyB64, msg, proof.signature)
    }

    fun verifyRuntimePolicy(
        pubKeyB64: String,
        expectedNonce: String,
        expectedDeviceId: String,
        expectedMode: String,
        policy: RuntimePolicy,
        nowSecs: Long = currentUnixSecs(),
    ): Result<Unit> {
        if (policy.version != 1 || policy.nonce != expectedNonce || policy.mode != expectedMode) {
            return Result.failure(SecurityException("Signed runtime policy metadata mismatch."))
        }
        if (abs(nowSecs - policy.issuedAt) > MAX_PROOF_SKEW_SECS || nowSecs > policy.expiresAt) {
            return Result.failure(SecurityException("Signed runtime policy expired. Check your device clock and try again."))
        }
        val msg = canonicalRuntimePolicyMessage(expectedNonce, expectedDeviceId, policy)
        return verifyEd25519Raw(pubKeyB64, msg, policy.signature)
    }

    fun verifyReferralPermitV3(
        pubKeyB64: String,
        expectedNonce: String,
        expectedDeviceId: String,
        expectedRemaining: Int,
        expectedUrlHash: String,
        permit: ReferralPermit,
        nowSecs: Long = currentUnixSecs(),
    ): Result<Unit> {
        if (permit.nonce != expectedNonce) {
            return Result.failure(SecurityException("Free clip permit nonce mismatch."))
        }
        if (permit.remainingClips != expectedRemaining) {
            return Result.failure(SecurityException("Free clip permit balance mismatch."))
        }
        if (permit.urlHash != expectedUrlHash) {
            return Result.failure(SecurityException("Free clip permit does not match the requested link."))
        }
        if (abs(nowSecs - permit.issuedAt) > MAX_REFERRAL_PERMIT_AGE_SECS) {
            return Result.failure(SecurityException("Free clip permit expired. Check your device clock and try again."))
        }
        val msg = canonicalReferralPermitV3Message(
            expectedNonce,
            expectedDeviceId,
            expectedRemaining,
            expectedUrlHash,
            permit.issuedAt,
        )
        return verifyEd25519Raw(pubKeyB64, msg, permit.signature)
    }

    fun verifyUpdateManifestSignature(
        pubKeyB64: String,
        version: String,
        downloadUrl: String,
        engineSha256: String,
        pubDate: String,
        signatureB64: String,
    ): Result<Unit> {
        val msg = canonicalManifestMessage(version, downloadUrl, engineSha256, pubDate)
        return verifyEd25519Raw(pubKeyB64, msg, signatureB64)
    }

    fun validateReferralCode(raw: String): Result<String> {
        val cleaned = raw.trim().uppercase()
        if (!cleaned.startsWith("REF-")) {
            return Result.failure(IllegalArgumentException("Enter a valid referral code (example: REF-ABC123)."))
        }
        val suffix = cleaned.removePrefix("REF-")
        if (suffix.length !in 6..10 || !suffix.all { it in 'A'..'Z' || it in '0'..'9' }) {
            return Result.failure(IllegalArgumentException("Enter a valid referral code (example: REF-ABC123)."))
        }
        return Result.success(cleaned)
    }

    fun validateResetReason(raw: String): Result<String> {
        val trimmed = raw.trim()
        if (trimmed.length !in 5..500) {
            return Result.failure(IllegalArgumentException("Please enter a reason between 5 and 500 characters."))
        }
        if (trimmed.any { (it.code < 0x20 && it != '\n' && it != '\r' && it != '\t') || it.code == 0x7f }) {
            return Result.failure(IllegalArgumentException("Your reason contains unsupported control characters."))
        }
        return Result.success(trimmed)
    }

    fun recordUsedPermitNonce(nonce: String): Result<Unit> {
        if (usedPermitNonces.size > 2048) {
            usedPermitNonces.clear()
        }
        if (!usedPermitNonces.add(nonce)) {
            return Result.failure(SecurityException("Free clip permit has already been used."))
        }
        return Result.success(Unit)
    }

    fun markSessionVerified(key: String, deviceId: String) {
        val salt = ByteArray(16).also { secureRandom.nextBytes(it) }
        val proofHex = sha256Hex(salt + "${key.trim()}|${deviceId.trim()}".toByteArray(Charsets.UTF_8))
        synchronized(sessionLock) {
            activeSession = SessionState(
                salt = salt,
                proofHex = proofHex,
                key = key.trim(),
                deviceId = deviceId.trim(),
                leaseExpiresElapsedMs = monotonicNowMs() + LICENSE_SESSION_LEASE_MS,
            )
        }
    }

    fun storeVerifiedPolicy(policy: RuntimePolicy) {
        val ttlMs = ((policy.expiresAt - policy.issuedAt).coerceIn(60L, 3600L)) * 1000L
        synchronized(sessionLock) {
            activePolicy = VerifiedPolicy(policy, monotonicNowMs() + ttlMs)
        }
    }

    fun activeRuntimePolicy(): RuntimePolicy? {
        if (tamperDetected.get() || lockoutActive.get()) return null
        return synchronized(sessionLock) {
            activePolicy?.takeIf { monotonicNowMs() <= it.expiresElapsedMs }?.policy
        }
    }

    fun isSessionVerified(): Boolean {
        if (tamperDetected.get() || lockoutActive.get()) return false
        return synchronized(sessionLock) {
            val s = activeSession ?: return false
            if (monotonicNowMs() > s.leaseExpiresElapsedMs) return false
            val expected = sha256Hex(s.salt + "${s.key}|${s.deviceId}".toByteArray(Charsets.UTF_8))
            s.proofHex.length == 64 && expected == s.proofHex
        }
    }

    fun currentCredentials(): Pair<String, String>? {
        if (tamperDetected.get() || lockoutActive.get()) return null
        return synchronized(sessionLock) {
            activeSession?.let { it.key to it.deviceId }
        }
    }

    fun grantReferralPermit(deviceId: String, urlHash: String, nowSecs: Long = currentUnixSecs()) {
        val salt = ByteArray(16).also { secureRandom.nextBytes(it) }
        val expiresAt = nowSecs + MAX_REFERRAL_PERMIT_AGE_SECS
        val proofHex = sha256Hex(
            salt + "ref|${deviceId.trim()}|${urlHash.trim()}|$expiresAt".toByteArray(Charsets.UTF_8)
        )
        synchronized(sessionLock) {
            activeReferralPermit = ReferralSessionPermit(
                salt = salt,
                proofHex = proofHex,
                deviceId = deviceId.trim(),
                urlHash = urlHash.trim(),
                expiresAtSecs = expiresAt,
                issuedElapsedMs = monotonicNowMs(),
            )
        }
    }

    fun takeReferralPermit(cleanUrl: String, nowSecs: Long = currentUnixSecs()): Result<Unit> {
        val permit = synchronized(sessionLock) {
            val p = activeReferralPermit
            activeReferralPermit = null
            p
        } ?: return Result.failure(
            SecurityException("Activation or a verified free clip credit is required. Activate a license key or earn free clips in Refer & Earn.")
        )
        if ((monotonicNowMs() - permit.issuedElapsedMs) > MAX_REFERRAL_PERMIT_AGE_SECS * 1000L) {
            return Result.failure(SecurityException("Your free clip download permit expired. Please try again."))
        }
        if (nowSecs > permit.expiresAtSecs) {
            return Result.failure(SecurityException("Your free clip download permit expired. Check your device clock."))
        }
        val expectedHash = hashDownloadUrl(cleanUrl)
        if (permit.urlHash != expectedHash) {
            return Result.failure(SecurityException("Free clip permit does not match the requested link."))
        }
        val expectedProof = sha256Hex(
            permit.salt + "ref|${permit.deviceId}|${permit.urlHash}|${permit.expiresAtSecs}".toByteArray(Charsets.UTF_8)
        )
        return if (permit.proofHex.length == 64 && expectedProof == permit.proofHex) {
            Result.success(Unit)
        } else {
            Result.failure(SecurityException("Free clip permit integrity check failed."))
        }
    }

    fun invalidateSession() {
        synchronized(sessionLock) {
            activeSession = null
            activeReferralPermit = null
            activePolicy = null
        }
    }

    fun triggerUpdateLockout(info: MandatoryUpdateInfo) {
        if (!info.updateRequired) return
        lockoutActive.set(true)
        lockoutInfo = info
        invalidateSession()
    }

    fun currentLockout(): MandatoryUpdateInfo? = if (lockoutActive.get()) lockoutInfo else null

    fun verifyRuntimeIntegrity(): Result<Unit> {
        if (tamperDetected.get()) {
            return Result.failure(SecurityException("Application integrity check failed. Reinstall Clip Downloader."))
        }
        if (!BuildConfig.DEBUG && (Debug.isDebuggerConnected() || Debug.waitingForDebugger())) {
            tamperDetected.set(true)
            invalidateSession()
            return Result.failure(SecurityException("Security protection blocked debugger attachment."))
        }
        return Result.success(Unit)
    }

    fun generateNonce(): String = UUID.randomUUID().toString().replace("-", "")

    fun currentUnixSecs(): Long = System.currentTimeMillis() / 1000L

    private fun monotonicNowMs(): Long = runCatching { SystemClock.elapsedRealtime() }
        .getOrElse { System.nanoTime() / 1_000_000L }

    /**
     * Strips any third-party/upstream tool identifiers, CLI usage hints, or binary names
     * so users only ever see clean Clip Downloader engine status messages.
     */
    fun sanitizeEngineText(raw: String): String {
        if (raw.isBlank()) return ""
        var cleaned = raw
        val replacements = listOf(
            Regex("""https?://github\.com/yt-dlp/[^\s)]+""", RegexOption.IGNORE_CASE) to "Clip Downloader Support",
            Regex("""\byt[-_]?dlp(?:\.exe)?\b""", RegexOption.IGNORE_CASE) to "Media Core",
            Regex("""\byoutube[-_]?dl(?:\.exe)?\b""", RegexOption.IGNORE_CASE) to "Media Core",
            Regex("""\bclip-engine(?:\.exe)?\b""", RegexOption.IGNORE_CASE) to "Media Core",
            Regex("""\byausername\b""", RegexOption.IGNORE_CASE) to "core",
            Regex("""\bffmpeg(?:\.exe)?\b""", RegexOption.IGNORE_CASE) to "AV Processor",
            Regex("""\bffprobe(?:\.exe)?\b""", RegexOption.IGNORE_CASE) to "AV Inspector",
        )
        for ((pattern, replacement) in replacements) {
            cleaned = pattern.replace(cleaned, replacement)
        }
        return cleaned.trim()
    }
}

/**
 * Pure JVM AES-256-GCM framing helper for encrypted local vault persistence.
 * Format: [1 byte version=1][1 byte ivLen][iv bytes][ciphertext + 16-byte GCM tag].
 */
object VaultCrypto {
    private const val VERSION: Byte = 1
    private const val GCM_TAG_BITS = 128

    fun encrypt(plaintext: ByteArray, key: SecretKey): ByteArray {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key)
        val iv = cipher.iv
        val ciphertext = cipher.doFinal(plaintext)
        val out = ByteArray(2 + iv.size + ciphertext.size)
        out[0] = VERSION
        out[1] = iv.size.toByte()
        System.arraycopy(iv, 0, out, 2, iv.size)
        System.arraycopy(ciphertext, 0, out, 2 + iv.size, ciphertext.size)
        return out
    }

    fun decrypt(blob: ByteArray, key: SecretKey): ByteArray {
        if (blob.size < 2 + 12 + 16 || blob[0] != VERSION) {
            throw SecurityException("Corrupted encrypted vault blob.")
        }
        val ivLen = blob[1].toInt() and 0xFF
        if (ivLen !in 12..16 || blob.size <= 2 + ivLen + 16) {
            throw SecurityException("Invalid encrypted vault IV.")
        }
        val iv = blob.copyOfRange(2, 2 + ivLen)
        val ciphertext = blob.copyOfRange(2 + ivLen, blob.size)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(GCM_TAG_BITS, iv))
        return cipher.doFinal(ciphertext)
    }

    fun deriveHardwareKey(seedMaterial: String): SecretKey {
        val digest = MessageDigest.getInstance("SHA-256")
            .digest("ClipDownloader-VaultKey-v2|$seedMaterial".toByteArray(Charsets.UTF_8))
        return SecretKeySpec(digest, "AES")
    }
}

@Serializable
internal data class PersistedVaultRecord(
    val licenseKey: String? = null,
    val deviceId: String? = null,
    val fallbackSeed: String? = null,
)

/**
 * Resilient dual-layer encrypted local vault:
 * 1. Primary: Native Android Keystore AES-256-GCM encrypted atomic file (`vault_ks.bin`).
 * 2. Mirror: Device-bound AES-256-GCM encrypted atomic file (`vault_hw.bin`) so OEM
 *    Keystore glitches after OS/app updates NEVER wipe the user's license key or device ID.
 * 3. Legacy migration: Automatically reads & migrates any existing key saved in older
 *    `EncryptedSharedPreferences` (`clip_secure_vault` / `clip_secure_vault_fallback`).
 */
class EncryptedVault(context: Context) {
    private val appContext = context.applicationContext
    private val lock = Any()
    private val json = Json {
        ignoreUnknownKeys = true
        encodeDefaults = true
    }

    private val vaultDir: File = File(appContext.filesDir, "clip_data").apply { mkdirs() }
    private val keystoreVaultFile: File = File(vaultDir, "vault_ks.bin")
    private val hardwareVaultFile: File = File(vaultDir, "vault_hw.bin")

    @Volatile
    private var cachedRecord: PersistedVaultRecord? = null

    fun saveLicenseKey(key: String) {
        val clean = key.trim()
        if (clean.isEmpty()) return
        synchronized(lock) {
            val current = readRecordLocked()
            val updated = current.copy(licenseKey = clean)
            persistRecordLocked(updated)
        }
    }

    fun loadLicenseKey(): String? {
        synchronized(lock) {
            val current = readRecordLocked()
            val key = current.licenseKey?.trim()?.takeIf { it.isNotEmpty() }
            if (key != null) return key

            // One-time transparent migration from legacy SharedPreferences stores
            val migrated = readLegacyLicenseKey()
            if (migrated != null) {
                persistRecordLocked(current.copy(licenseKey = migrated))
            }
            return migrated
        }
    }

    fun clearLicenseKey() {
        synchronized(lock) {
            val current = readRecordLocked()
            persistRecordLocked(current.copy(licenseKey = null))
            clearLegacyLicenseKey()
        }
    }

    /**
     * Returns a permanent, update-safe device ID.
     * - If already persisted in the local vault, returns the exact same ID across all app updates.
     * - On fresh install / reinstall with the same release signing certificate, derives the
     *   exact same ID from ANDROID_ID (or Widevine hardware ID fallback) and pins it in the vault.
     */
    fun getOrCreateDeviceId(): String {
        synchronized(lock) {
            val current = readRecordLocked()
            val savedId = current.deviceId?.trim()?.takeIf { it.length == 64 }
            if (savedId != null) return savedId

            val stableSeed = resolveStableHardwareSeed()
                ?: current.fallbackSeed?.takeIf { it.isNotBlank() }
                ?: readLegacyFallbackSeed()
                ?: UUID.randomUUID().toString()

            val computed = SecurityGuard.sha256Hex("ClipDownloader-Device-v1|$stableSeed")
            val nextRecord = current.copy(
                deviceId = computed,
                fallbackSeed = current.fallbackSeed ?: stableSeed,
            )
            persistRecordLocked(nextRecord)
            return computed
        }
    }

    fun hardwareFingerprint(): String {
        val stableSeed = resolveStableHardwareSeed().orEmpty()
        val signals = listOf(
            stableSeed,
            Build.MANUFACTURER.orEmpty(),
            Build.BRAND.orEmpty(),
            Build.MODEL.orEmpty(),
            Build.BOARD.orEmpty(),
            Build.HARDWARE.orEmpty(),
            Build.DEVICE.orEmpty(),
        ).joinToString("|")
        return SecurityGuard.sha256Hex("ClipDownloader-HW-v2|$signals")
    }

    private fun resolveStableHardwareSeed(): String? {
        val androidId = runCatching {
            Settings.Secure.getString(appContext.contentResolver, Settings.Secure.ANDROID_ID)
        }.getOrNull()?.trim()?.takeIf { it.isNotBlank() && it != "9774d56d682e549c" }
        if (androidId != null) return androidId

        // Hardware-backed Widevine DRM device ID fallback (survives updates & reinstalls)
        return runCatching {
            val widevineUuid = UUID(-0x121074568629b532L, -0x5c37d8232ae2de13L)
            val drm = MediaDrm(widevineUuid)
            try {
                val idBytes = drm.getPropertyByteArray(MediaDrm.PROPERTY_DEVICE_UNIQUE_ID)
                if (idBytes.isNotEmpty()) SecurityGuard.sha256Hex(idBytes) else null
            } finally {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                    drm.close()
                } else {
                    @Suppress("DEPRECATION")
                    drm.release()
                }
            }
        }.getOrNull()
    }

    private fun readRecordLocked(): PersistedVaultRecord {
        cachedRecord?.let { return it }

        // 1. Try primary Android Keystore encrypted vault file
        val fromKeystore = if (keystoreVaultFile.exists()) {
            runCatching {
                val ksKey = getOrCreateAndroidKeystoreKey()
                val raw = VaultCrypto.decrypt(keystoreVaultFile.readBytes(), ksKey)
                json.decodeFromString(PersistedVaultRecord.serializer(), raw.toString(Charsets.UTF_8))
            }.getOrNull()
        } else null

        if (fromKeystore != null) {
            cachedRecord = fromKeystore
            // Ensure hardware mirror stays in sync
            if (!hardwareVaultFile.exists()) {
                runCatching { writeHardwareMirror(fromKeystore) }
            }
            return fromKeystore
        }

        // 2. Recover seamlessly from device-bound AES-256-GCM mirror if Keystore hiccupped
        val fromHardware = if (hardwareVaultFile.exists()) {
            runCatching {
                val hwKey = deriveDeviceMirrorKey()
                val raw = VaultCrypto.decrypt(hardwareVaultFile.readBytes(), hwKey)
                json.decodeFromString(PersistedVaultRecord.serializer(), raw.toString(Charsets.UTF_8))
            }.getOrNull()
        } else null

        if (fromHardware != null) {
            cachedRecord = fromHardware
            // Self-heal primary Android Keystore copy
            runCatching { writeKeystoreFile(fromHardware) }
            return fromHardware
        }

        return PersistedVaultRecord().also { cachedRecord = it }
    }

    private fun persistRecordLocked(record: PersistedVaultRecord) {
        cachedRecord = record
        runCatching { writeKeystoreFile(record) }
        runCatching { writeHardwareMirror(record) }
    }

    private fun writeKeystoreFile(record: PersistedVaultRecord) {
        val ksKey = getOrCreateAndroidKeystoreKey()
        val payload = json.encodeToString(PersistedVaultRecord.serializer(), record).toByteArray(Charsets.UTF_8)
        val encrypted = VaultCrypto.encrypt(payload, ksKey)
        writeAtomicBytes(keystoreVaultFile, encrypted)
    }

    private fun writeHardwareMirror(record: PersistedVaultRecord) {
        val hwKey = deriveDeviceMirrorKey()
        val payload = json.encodeToString(PersistedVaultRecord.serializer(), record).toByteArray(Charsets.UTF_8)
        val encrypted = VaultCrypto.encrypt(payload, hwKey)
        writeAtomicBytes(hardwareVaultFile, encrypted)
    }

    private fun deriveDeviceMirrorKey(): SecretKey {
        val seed = listOf(
            appContext.packageName,
            resolveStableHardwareSeed().orEmpty(),
            Build.MANUFACTURER.orEmpty(),
            Build.MODEL.orEmpty(),
            Build.HARDWARE.orEmpty(),
        ).joinToString("|")
        return VaultCrypto.deriveHardwareKey(seed)
    }

    private fun getOrCreateAndroidKeystoreKey(): SecretKey {
        val ks = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }
        val existing = ks.getKey(KEYSTORE_ALIAS, null) as? SecretKey
        if (existing != null) return existing

        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEYSTORE)
        val spec = KeyGenParameterSpec.Builder(
            KEYSTORE_ALIAS,
            KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
        )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .build()
        generator.init(spec)
        return generator.generateKey()
    }

    private fun writeAtomicBytes(target: File, bytes: ByteArray) {
        target.parentFile?.mkdirs()
        val tmp = File(target.parentFile, "${target.name}.${UUID.randomUUID()}.tmp")
        tmp.writeBytes(bytes)
        if (!tmp.renameTo(target)) {
            target.writeBytes(bytes)
            tmp.delete()
        }
    }

    private fun readLegacyLicenseKey(): String? {
        val fromEncrypted = runCatching {
            val masterKey = MasterKey.Builder(appContext)
                .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
                .build()
            EncryptedSharedPreferences.create(
                appContext,
                LEGACY_PREFS_ENCRYPTED,
                masterKey,
                EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
                EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM,
            ).getString(KEY_LICENSE, null)?.trim()?.takeIf { it.isNotEmpty() }
        }.getOrNull()
        if (fromEncrypted != null) return fromEncrypted

        return runCatching {
            appContext.getSharedPreferences(LEGACY_PREFS_FALLBACK, Context.MODE_PRIVATE)
                .getString(KEY_LICENSE, null)?.trim()?.takeIf { it.isNotEmpty() }
        }.getOrNull()
    }

    private fun readLegacyFallbackSeed(): String? {
        return runCatching {
            appContext.getSharedPreferences(LEGACY_PREFS_FALLBACK, Context.MODE_PRIVATE)
                .getString(KEY_FALLBACK_ID, null)?.trim()?.takeIf { it.isNotEmpty() }
        }.getOrNull()
    }

    private fun clearLegacyLicenseKey() {
        runCatching {
            val masterKey = MasterKey.Builder(appContext)
                .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
                .build()
            EncryptedSharedPreferences.create(
                appContext,
                LEGACY_PREFS_ENCRYPTED,
                masterKey,
                EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
                EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM,
            ).edit().remove(KEY_LICENSE).commit()
        }
        runCatching {
            appContext.getSharedPreferences(LEGACY_PREFS_FALLBACK, Context.MODE_PRIVATE)
                .edit().remove(KEY_LICENSE).commit()
        }
    }

    companion object {
        private const val ANDROID_KEYSTORE = "AndroidKeyStore"
        private const val KEYSTORE_ALIAS = "clip_downloader_vault_aes256_v2"
        private const val LEGACY_PREFS_ENCRYPTED = "clip_secure_vault"
        private const val LEGACY_PREFS_FALLBACK = "clip_secure_vault_fallback"
        private const val KEY_LICENSE = "license_key"
        private const val KEY_FALLBACK_ID = "fallback_device_seed"
    }
}
