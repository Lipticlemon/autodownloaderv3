package com.lipticlemon.clipdownloader.network

import com.lipticlemon.clipdownloader.BuildConfig
import com.lipticlemon.clipdownloader.model.AndroidUpdateManifest
import com.lipticlemon.clipdownloader.model.CloudPreferences
import com.lipticlemon.clipdownloader.model.LicenseDetails
import com.lipticlemon.clipdownloader.model.LicenseProof
import com.lipticlemon.clipdownloader.model.LicenseStatus
import com.lipticlemon.clipdownloader.model.MandatoryUpdateInfo
import com.lipticlemon.clipdownloader.model.ReferralPermit
import com.lipticlemon.clipdownloader.model.ReferralRedeemResponse
import com.lipticlemon.clipdownloader.model.ReferralStatus
import com.lipticlemon.clipdownloader.model.ResetRequestInfo
import com.lipticlemon.clipdownloader.model.RuntimePolicy
import com.lipticlemon.clipdownloader.security.SecurityGuard
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put
import okhttp3.ConnectionSpec
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.util.concurrent.TimeUnit

class LicensingApiClient {
    private val json = Json {
        ignoreUnknownKeys = true
        isLenient = true
        coerceInputValues = true
    }

    private val jsonMediaType = "application/json; charset=utf-8".toMediaType()

    private val client: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(20, TimeUnit.SECONDS)
        .writeTimeout(15, TimeUnit.SECONDS)
        .followRedirects(false)
        .followSslRedirects(false)
        .connectionSpecs(listOf(ConnectionSpec.MODERN_TLS))
        .build()

    private val licenseBase = BuildConfig.LICENSE_BASE_URL.trimEnd('/')
    private val updatesBase = BuildConfig.UPDATES_BASE_URL.trimEnd('/')

    private suspend fun postJson(endpoint: String, payload: JsonObject): Result<Pair<Int, JsonObject>> =
        withContext(Dispatchers.IO) {
            SecurityGuard.assertAllowedSecurityUrl(endpoint).getOrElse {
                return@withContext Result.failure(it)
            }
            val body = payload.toString().toRequestBody(jsonMediaType)
            val request = Request.Builder()
                .url(endpoint)
                .post(body)
                .header("Accept", "application/json")
                .header("User-Agent", "ClipDownloader-Android/${BuildConfig.APP_VERSION_NAME}")
                .build()
            runCatching {
                client.newCall(request).execute().use { resp ->
                    val raw = resp.body?.string().orEmpty()
                    val parsed = if (raw.isBlank()) {
                        buildJsonObject {}
                    } else {
                        json.parseToJsonElement(raw).jsonObject
                    }
                    resp.code to parsed
                }
            }
        }

    suspend fun validateLicense(key: String, deviceId: String): Result<LicenseStatus> {
        val trimmed = key.trim()
        if (trimmed.isEmpty()) {
            return Result.failure(IllegalArgumentException("Enter your license key to continue."))
        }
        val nonce = SecurityGuard.generateNonce()
        val payload = buildJsonObject {
            put("key", trimmed)
            put("deviceId", deviceId)
            put("nonce", nonce)
            put("appVersion", BuildConfig.APP_VERSION_NAME)
        }
        val (_, body) = postJson("$licenseBase/api/validate", payload).getOrElse {
            return Result.failure(IllegalStateException("Could not verify your license. Check your internet connection and try again."))
        }

        val status = body["status"]?.jsonPrimitive?.contentOrNull ?: "invalid"
        val message = body["message"]?.jsonPrimitive?.contentOrNull ?: ""
        val minVersion = body["minVersion"]?.jsonPrimitive?.contentOrNull
        val expiresAt = body["expiresAt"]?.jsonPrimitive?.contentOrNull

        if (status == "update_required") {
            val info = MandatoryUpdateInfo(
                updateRequired = true,
                currentVersion = BuildConfig.APP_VERSION_NAME,
                latestVersion = minVersion ?: "latest",
                reason = message.ifBlank {
                    "This version of Clip Downloader is outdated and disabled for security. Please update to continue."
                },
            )
            SecurityGuard.triggerUpdateLockout(info)
        }

        val active = status == "active"
        if (active) {
            val pubKey = SecurityGuard.pinnedPublicKeyB64()
            val nowSecs = SecurityGuard.currentUnixSecs()
            if (pubKey.isNotEmpty()) {
                val proofEl = body["proof"]
                    ?: return Result.failure(SecurityException("License server response is missing cryptographic proof."))
                val proof = runCatching { json.decodeFromJsonElement<LicenseProof>(proofEl) }
                    .getOrElse { return Result.failure(SecurityException("Malformed license verification proof.")) }
                SecurityGuard.verifyLicenseProof(pubKey, nonce, deviceId, expiresAt, proof, nowSecs)
                    .getOrElse { return Result.failure(it) }

                body["runtimePolicy"]?.let { policyEl ->
                    val policy = runCatching { json.decodeFromJsonElement<RuntimePolicy>(policyEl) }
                        .getOrElse { return Result.failure(SecurityException("Malformed signed runtime policy.")) }
                    SecurityGuard.verifyRuntimePolicy(pubKey, nonce, deviceId, "licensed", policy, nowSecs)
                        .getOrElse { return Result.failure(it) }
                    SecurityGuard.storeVerifiedPolicy(policy)
                }
            }
            SecurityGuard.markSessionVerified(trimmed, deviceId)
        }

        val resetRequest = body["resetRequest"]?.takeIf { it !is JsonPrimitive }?.let {
            runCatching { json.decodeFromJsonElement<ResetRequestInfo>(it) }.getOrNull()
        }

        return Result.success(
            LicenseStatus(
                active = active,
                status = status,
                message = message,
                expiresAt = expiresAt,
                days = body["days"]?.jsonPrimitive?.intOrNull,
                maxDevices = body["maxDevices"]?.jsonPrimitive?.intOrNull,
                activeDevices = body["activeDevices"]?.jsonPrimitive?.intOrNull,
                activatedAt = body["activatedAt"]?.jsonPrimitive?.contentOrNull,
                resetRequest = resetRequest,
                minVersion = minVersion,
            )
        )
    }

    suspend fun refreshSessionHeartbeat(): Result<Boolean> {
        val (key, deviceId) = SecurityGuard.currentCredentials() ?: return Result.success(false)
        val nonce = SecurityGuard.generateNonce()
        val payload = buildJsonObject {
            put("key", key)
            put("deviceId", deviceId)
            put("nonce", nonce)
            put("appVersion", BuildConfig.APP_VERSION_NAME)
        }
        val (code, body) = postJson("$licenseBase/api/session/heartbeat", payload).getOrElse {
            return Result.failure(IllegalStateException("Heartbeat network check skipped."))
        }
        val status = body["status"]?.jsonPrimitive?.contentOrNull ?: "invalid"
        if (status == "update_required") {
            val minVer = body["minVersion"]?.jsonPrimitive?.contentOrNull ?: "latest"
            val reason = body["message"]?.jsonPrimitive?.contentOrNull
                ?: "This version of Clip Downloader is outdated and disabled for security."
            SecurityGuard.triggerUpdateLockout(
                MandatoryUpdateInfo(
                    updateRequired = true,
                    currentVersion = BuildConfig.APP_VERSION_NAME,
                    latestVersion = minVer,
                    reason = reason,
                )
            )
            return Result.failure(SecurityException("SECURITY_LOCKOUT: $reason"))
        }
        if (code !in 200..299 || status != "active") {
            val msg = body["message"]?.jsonPrimitive?.contentOrNull ?: "Your license session is no longer active."
            SecurityGuard.invalidateSession()
            return Result.failure(SecurityException(msg))
        }
        val expiresAt = body["expiresAt"]?.jsonPrimitive?.contentOrNull
        val pubKey = SecurityGuard.pinnedPublicKeyB64()
        if (pubKey.isNotEmpty()) {
            val nowSecs = SecurityGuard.currentUnixSecs()
            val proofEl = body["proof"]
                ?: return Result.failure(SecurityException("Heartbeat response missing cryptographic proof."))
            val proof = runCatching { json.decodeFromJsonElement<LicenseProof>(proofEl) }
                .getOrElse { return Result.failure(SecurityException("Malformed heartbeat proof.")) }
            SecurityGuard.verifyLicenseProof(pubKey, nonce, deviceId, expiresAt, proof, nowSecs)
                .getOrElse { return Result.failure(it) }
            body["runtimePolicy"]?.let { policyEl ->
                val policy = runCatching { json.decodeFromJsonElement<RuntimePolicy>(policyEl) }
                    .getOrElse { return Result.failure(SecurityException("Malformed heartbeat runtime policy.")) }
                SecurityGuard.verifyRuntimePolicy(pubKey, nonce, deviceId, "licensed", policy, nowSecs)
                    .getOrElse { return Result.failure(it) }
                SecurityGuard.storeVerifiedPolicy(policy)
            }
        }
        SecurityGuard.markSessionVerified(key, deviceId)
        return Result.success(true)
    }

    suspend fun reportLicensedDownload(count: Int): Result<Unit> {
        val (key, deviceId) = SecurityGuard.currentCredentials() ?: return Result.success(Unit)
        val clamped = count.coerceIn(1, 50)
        val payload = buildJsonObject {
            put("key", key)
            put("deviceId", deviceId)
            put("count", clamped)
        }
        val (code, _) = postJson("$licenseBase/api/download-event", payload).getOrElse {
            return Result.failure(it)
        }
        return if (code in 200..299) {
            Result.success(Unit)
        } else {
            Result.failure(IllegalStateException("Download event rejected (HTTP $code)."))
        }
    }

    suspend fun fetchLicenseDetails(ackResetId: String? = null): Result<LicenseDetails> {
        val (key, deviceId) = SecurityGuard.currentCredentials()
            ?: return Result.failure(IllegalStateException("License session is not active."))
        val payload = buildJsonObject {
            put("key", key)
            put("deviceId", deviceId)
            if (!ackResetId.isNullOrBlank()) {
                put("ackResetId", ackResetId.trim())
            }
        }
        val (code, body) = postJson("$licenseBase/api/license-info", payload).getOrElse {
            return Result.failure(IllegalStateException("Could not reach the license server."))
        }
        if (code !in 200..299) {
            val err = body["error"]?.jsonPrimitive?.contentOrNull ?: "Could not load license details."
            return Result.failure(IllegalStateException(err))
        }
        return runCatching {
            val details = json.decodeFromJsonElement<LicenseDetails>(body)
            details.copy(active = details.status == "active")
        }
    }

    suspend fun submitDeviceReset(reason: String): Result<ResetRequestInfo> {
        val clean = SecurityGuard.validateResetReason(reason).getOrElse { return Result.failure(it) }
        val (key, deviceId) = SecurityGuard.currentCredentials()
            ?: return Result.failure(IllegalStateException("License session is not active."))
        val payload = buildJsonObject {
            put("key", key)
            put("deviceId", deviceId)
            put("reason", clean)
        }
        val (code, body) = postJson("$licenseBase/api/reset-request", payload).getOrElse {
            return Result.failure(IllegalStateException("Could not reach the license server."))
        }
        if (code !in 200..299) {
            val err = body["error"]?.jsonPrimitive?.contentOrNull ?: "Could not submit device reset request."
            return Result.failure(IllegalStateException(err))
        }
        val reqEl = body["resetRequest"]
            ?: return Result.failure(IllegalStateException("Incomplete reset response."))
        return runCatching { json.decodeFromJsonElement<ResetRequestInfo>(reqEl) }
    }

    suspend fun syncPreferences(local: CloudPreferences, writeLocal: Boolean): Result<CloudPreferences> {
        val (key, deviceId) = SecurityGuard.currentCredentials()
            ?: return Result.failure(IllegalStateException("License session not verified."))
        val payload = if (writeLocal) {
            buildJsonObject {
                put("key", key)
                put("deviceId", deviceId)
                put("action", "write")
                put("revision", local.revision)
                put("quality", local.quality)
                put("names", JsonArray(local.names.map { JsonPrimitive(it) }))
            }
        } else {
            buildJsonObject {
                put("key", key)
                put("deviceId", deviceId)
                put("action", "read")
            }
        }
        val (code, body) = postJson("$licenseBase/api/preferences", payload).getOrElse {
            return Result.failure(it)
        }
        if (code == 409) {
            val pullPayload = buildJsonObject {
                put("key", key)
                put("deviceId", deviceId)
                put("action", "read")
            }
            val (pullCode, pullBody) = postJson("$licenseBase/api/preferences", pullPayload).getOrElse {
                return Result.failure(it)
            }
            if (pullCode !in 200..299) {
                return Result.failure(IllegalStateException("Cloud sync conflict pull failed (HTTP $pullCode)."))
            }
            return Result.success(parseCloudPreferences(pullBody, local))
        }
        if (code !in 200..299) {
            return Result.failure(IllegalStateException("Cloud sync failed (HTTP $code)."))
        }
        return Result.success(parseCloudPreferences(body, local))
    }

    private fun parseCloudPreferences(raw: JsonObject, fallback: CloudPreferences): CloudPreferences {
        val rev = (raw["revision"]?.jsonPrimitive?.longOrNull ?: 0L).coerceAtLeast(0L)
        val quality = raw["quality"]?.jsonPrimitive?.intOrNull?.takeIf { it in 0..2 } ?: fallback.quality
        val namesEl = raw["names"] as? JsonArray
        val names = namesEl?.mapNotNull { it.jsonPrimitive.contentOrNull }?.takeIf { it.isNotEmpty() }
            ?: fallback.names
        return CloudPreferences(revision = rev, quality = quality, names = names)
    }

    suspend fun fetchReferralStatus(deviceId: String, hardwareId: String): Result<ReferralStatus> {
        val payload = buildJsonObject {
            put("deviceId", deviceId)
            put("hardwareId", hardwareId)
        }
        val (code, body) = postJson("$licenseBase/api/referral/status", payload).getOrElse {
            return Result.failure(IllegalStateException("Could not load referral clip balance."))
        }
        if (code !in 200..299) {
            val err = body["error"]?.jsonPrimitive?.contentOrNull ?: "Could not load referral clip balance."
            return Result.failure(IllegalStateException(err))
        }
        return runCatching { json.decodeFromJsonElement<ReferralStatus>(body) }
    }

    suspend fun redeemReferralCode(deviceId: String, hardwareId: String, code: String): Result<ReferralRedeemResponse> {
        val cleanCode = SecurityGuard.validateReferralCode(code).getOrElse { return Result.failure(it) }
        val payload = buildJsonObject {
            put("deviceId", deviceId)
            put("hardwareId", hardwareId)
            put("code", cleanCode)
        }
        val (httpCode, body) = postJson("$licenseBase/api/referral/redeem", payload).getOrElse {
            return Result.failure(IllegalStateException("Could not redeem referral code."))
        }
        if (httpCode !in 200..299) {
            val err = body["error"]?.jsonPrimitive?.contentOrNull ?: "Could not redeem referral code."
            return Result.failure(IllegalStateException(err))
        }
        return runCatching { json.decodeFromJsonElement<ReferralRedeemResponse>(body) }
    }

    suspend fun consumeReferralCredit(
        deviceId: String,
        hardwareId: String,
        cleanUrl: String,
    ): Result<ReferralStatus> {
        val nonce = SecurityGuard.generateNonce()
        val urlHash = SecurityGuard.hashDownloadUrl(cleanUrl)
        val pubKey = SecurityGuard.pinnedPublicKeyB64()
        if (pubKey.isEmpty()) {
            return Result.failure(SecurityException("Security verification key missing from build."))
        }
        val payload = buildJsonObject {
            put("deviceId", deviceId)
            put("hardwareId", hardwareId)
            put("nonce", nonce)
            put("urlHash", urlHash)
            put("appVersion", BuildConfig.APP_VERSION_NAME)
        }
        val (code, body) = postJson("$licenseBase/api/referral/consume", payload).getOrElse {
            return Result.failure(IllegalStateException("Could not authorize free clip download."))
        }

        if (body["status"]?.jsonPrimitive?.contentOrNull == "update_required") {
            val minVer = body["minVersion"]?.jsonPrimitive?.contentOrNull ?: "latest"
            val reason = body["error"]?.jsonPrimitive?.contentOrNull
                ?: body["message"]?.jsonPrimitive?.contentOrNull
                ?: "This version of Clip Downloader is outdated and disabled for security."
            SecurityGuard.triggerUpdateLockout(
                MandatoryUpdateInfo(
                    updateRequired = true,
                    currentVersion = BuildConfig.APP_VERSION_NAME,
                    latestVersion = minVer,
                    reason = reason,
                )
            )
            return Result.failure(SecurityException("SECURITY_LOCKOUT: $reason"))
        }

        if (code !in 200..299) {
            val err = body["error"]?.jsonPrimitive?.contentOrNull ?: "No referral clip credits remaining."
            return Result.failure(IllegalStateException(err))
        }

        val statusEl = body["status"]
            ?: return Result.failure(IllegalStateException("Incomplete referral balance response."))
        val status = runCatching { json.decodeFromJsonElement<ReferralStatus>(statusEl) }
            .getOrElse { return Result.failure(IllegalStateException("Malformed referral balance response.")) }

        val permitEl = body["permit"]
            ?: return Result.failure(SecurityException("Server response missing cryptographic free clip permit."))
        val permit = runCatching { json.decodeFromJsonElement<ReferralPermit>(permitEl) }
            .getOrElse { return Result.failure(SecurityException("Malformed free clip permit.")) }

        val nowSecs = SecurityGuard.currentUnixSecs()
        SecurityGuard.verifyReferralPermitV3(
            pubKeyB64 = pubKey,
            expectedNonce = nonce,
            expectedDeviceId = deviceId,
            expectedRemaining = status.remainingClips,
            expectedUrlHash = urlHash,
            permit = permit,
            nowSecs = nowSecs,
        ).getOrElse { return Result.failure(it) }

        body["runtimePolicy"]?.let { policyEl ->
            val policy = runCatching { json.decodeFromJsonElement<RuntimePolicy>(policyEl) }
                .getOrElse { return Result.failure(SecurityException("Malformed runtime policy.")) }
            SecurityGuard.verifyRuntimePolicy(pubKey, nonce, deviceId, "referral", policy, nowSecs)
                .getOrElse { return Result.failure(it) }
            SecurityGuard.storeVerifiedPolicy(policy)
        }

        SecurityGuard.recordUsedPermitNonce(nonce).getOrElse { return Result.failure(it) }
        SecurityGuard.grantReferralPermit(deviceId, urlHash, nowSecs)
        return Result.success(status)
    }

    suspend fun fetchAndroidUpdateManifest(): Result<AndroidUpdateManifest> = withContext(Dispatchers.IO) {
        val endpoint = "$updatesBase/android/latest.json"
        SecurityGuard.assertAllowedSecurityUrl(endpoint).getOrElse {
            return@withContext Result.failure(it)
        }
        val request = Request.Builder()
            .url(endpoint)
            .get()
            .header("Accept", "application/json")
            .header("Cache-Control", "no-store")
            .header("User-Agent", "ClipDownloader-Android/${BuildConfig.APP_VERSION_NAME}")
            .build()
        runCatching {
            client.newCall(request).execute().use { resp ->
                if (!resp.isSuccessful) {
                    throw IllegalStateException("Update feed returned HTTP ${resp.code}.")
                }
                val raw = resp.body?.string().orEmpty()
                json.decodeFromString<AndroidUpdateManifest>(raw)
            }
        }
    }

    fun getRawHttpClient(): OkHttpClient = client
}
