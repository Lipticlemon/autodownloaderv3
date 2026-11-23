use base64::Engine;
use ed25519_dalek::{Signature, VerifyingKey};
use obfstr::{obfstr, obfstring};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

const MAX_PROOF_SKEW_SECS: i64 = 300;
const EMBEDDED_PUBKEY_RAW: &str = include_str!("../license-pubkey.txt");

static SESSION: Mutex<Option<SessionState>> = Mutex::new(None);
static REFERRAL_PERMIT: Mutex<Option<ReferralSessionPermit>> = Mutex::new(None);

#[derive(Clone)]
struct SessionState {
    salt: [u8; 16],
    proof: String,
    key: String,
    device_id: String,
}

#[derive(Clone)]
struct ReferralSessionPermit {
    salt: [u8; 16],
    proof: String,
    device_id: String,
    expires_at_secs: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResetRequestInfo {
    pub id: String,
    pub status: String,
    pub reason: String,
    #[serde(default)]
    pub admin_note: String,
    pub created_at: String,
    #[serde(default)]
    pub resolved_at: Option<String>,
    #[serde(default)]
    pub notified: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LicenseDetails {
    #[serde(default)]
    pub active: bool,
    pub status: String,
    #[serde(default)]
    pub days: u32,
    #[serde(default)]
    pub max_devices: u32,
    #[serde(default)]
    pub active_devices: u32,
    #[serde(default)]
    pub activated_at: Option<String>,
    #[serde(default)]
    pub expires_at: Option<String>,
    #[serde(default)]
    pub reset_request: Option<ResetRequestInfo>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LicenseStatus {
    pub active: bool,
    pub status: String,
    pub message: String,
    pub expires_at: Option<String>,
    #[serde(default)]
    pub days: Option<u32>,
    #[serde(default)]
    pub max_devices: Option<u32>,
    #[serde(default)]
    pub active_devices: Option<u32>,
    #[serde(default)]
    pub activated_at: Option<String>,
    #[serde(default)]
    pub reset_request: Option<ResetRequestInfo>,
    #[serde(default)]
    pub min_version: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LicenseProof {
    pub nonce: String,
    pub issued_at: i64,
    pub signature: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReferralStatus {
    pub enabled: bool,
    pub code: String,
    #[serde(default)]
    pub referred_by: Option<String>,
    #[serde(default)]
    pub starter_clips: u32,
    #[serde(default)]
    pub bonus_credits: u32,
    #[serde(default)]
    pub used_credits: u32,
    #[serde(default)]
    pub remaining_clips: u32,
    #[serde(default)]
    pub referrals_count: u32,
    #[serde(default)]
    pub referrer_reward_clips: u32,
    #[serde(default)]
    pub referee_reward_clips: u32,
    #[serde(default)]
    pub max_referrals_per_account: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReferralPermit {
    pub nonce: String,
    pub issued_at: i64,
    pub remaining_clips: u32,
    pub signature: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReferralRedeemResponse {
    pub awarded: u32,
    pub status: ReferralStatus,
}

pub fn license_endpoint() -> String {
    obfstring!("https://autodownloader-license.digital-world-9896a4.workers.dev/api/validate")
}

pub fn license_info_endpoint() -> String {
    obfstring!("https://autodownloader-license.digital-world-9896a4.workers.dev/api/license-info")
}

pub fn reset_request_endpoint() -> String {
    obfstring!("https://autodownloader-license.digital-world-9896a4.workers.dev/api/reset-request")
}

pub fn referral_status_endpoint() -> String {
    obfstring!("https://autodownloader-license.digital-world-9896a4.workers.dev/api/referral/status")
}

pub fn referral_redeem_endpoint() -> String {
    obfstring!("https://autodownloader-license.digital-world-9896a4.workers.dev/api/referral/redeem")
}

pub fn referral_consume_endpoint() -> String {
    obfstring!("https://autodownloader-license.digital-world-9896a4.workers.dev/api/referral/consume")
}

pub fn parse_pinned_pubkey(raw: &str) -> Option<&str> {
    raw.lines()
        .map(str::trim)
        .find(|line| !line.is_empty() && !line.starts_with('#'))
}

pub fn pinned_public_key_b64() -> Option<&'static str> {
    parse_pinned_pubkey(EMBEDDED_PUBKEY_RAW)
}

pub fn canonical_proof_message(
    nonce: &str,
    device_id: &str,
    expires_at: Option<&str>,
    issued_at: i64,
) -> String {
    let domain = obfstring!("clip-license-v2");
    let exp = expires_at.unwrap_or("");
    format!("{domain}|{nonce}|{device_id}|active|{exp}|{issued_at}")
}

pub fn verify_license_proof(
    pubkey_b64: &str,
    expected_nonce: &str,
    expected_device_id: &str,
    expires_at: Option<&str>,
    proof: &LicenseProof,
    now_secs: i64,
) -> Result<(), String> {
    if proof.nonce != expected_nonce {
        return Err("License response nonce mismatch.".into());
    }
    if (now_secs - proof.issued_at).abs() > MAX_PROOF_SKEW_SECS {
        return Err("License response timestamp expired. Check your system clock and try again.".into());
    }
    let pk_bytes = base64::engine::general_purpose::STANDARD
        .decode(pubkey_b64.trim())
        .map_err(|_| "Invalid embedded verification key.".to_string())?;
    let pk_arr: [u8; 32] = pk_bytes
        .try_into()
        .map_err(|_| "Invalid embedded verification key length.".to_string())?;
    let verifying_key = VerifyingKey::from_bytes(&pk_arr)
        .map_err(|_| "Malformed embedded verification key.".to_string())?;

    let sig_bytes = base64::engine::general_purpose::STANDARD
        .decode(proof.signature.trim())
        .map_err(|_| "Invalid license signature encoding.".to_string())?;
    let sig_arr: [u8; 64] = sig_bytes
        .try_into()
        .map_err(|_| "Invalid license signature length.".to_string())?;
    let signature = Signature::from_bytes(&sig_arr);

    let msg = canonical_proof_message(expected_nonce, expected_device_id, expires_at, proof.issued_at);
    verifying_key
        .verify_strict(msg.as_bytes(), &signature)
        .map_err(|_| "License verification signature failed.".to_string())
}

pub fn canonical_referral_permit_message(
    nonce: &str,
    device_id: &str,
    remaining_clips: u32,
    issued_at: i64,
) -> String {
    let domain = obfstring!("clip-referral-v2");
    format!("{domain}|{nonce}|{device_id}|{remaining_clips}|{issued_at}")
}

pub fn verify_referral_permit(
    pubkey_b64: &str,
    expected_nonce: &str,
    expected_device_id: &str,
    expected_remaining: u32,
    permit: &ReferralPermit,
    now_secs: i64,
) -> Result<(), String> {
    if permit.nonce != expected_nonce {
        return Err("Referral download permit nonce mismatch.".into());
    }
    if permit.remaining_clips != expected_remaining {
        return Err("Referral download permit balance mismatch.".into());
    }
    if (now_secs - permit.issued_at).abs() > MAX_PROOF_SKEW_SECS {
        return Err("Referral permit timestamp expired. Check your system clock and try again.".into());
    }
    let pk_bytes = base64::engine::general_purpose::STANDARD
        .decode(pubkey_b64.trim())
        .map_err(|_| "Invalid embedded verification key.".to_string())?;
    let pk_arr: [u8; 32] = pk_bytes
        .try_into()
        .map_err(|_| "Invalid embedded verification key length.".to_string())?;
    let verifying_key = VerifyingKey::from_bytes(&pk_arr)
        .map_err(|_| "Malformed embedded verification key.".to_string())?;

    let sig_bytes = base64::engine::general_purpose::STANDARD
        .decode(permit.signature.trim())
        .map_err(|_| "Invalid referral permit signature encoding.".to_string())?;
    let sig_arr: [u8; 64] = sig_bytes
        .try_into()
        .map_err(|_| "Invalid referral permit signature length.".to_string())?;
    let signature = Signature::from_bytes(&sig_arr);

    let msg = canonical_referral_permit_message(
        expected_nonce,
        expected_device_id,
        expected_remaining,
        permit.issued_at,
    );
    verifying_key
        .verify_strict(msg.as_bytes(), &signature)
        .map_err(|_| "Referral download permit verification failed.".to_string())
}

pub fn validate_referral_code(raw: &str) -> Result<String, String> {
    let cleaned = raw.trim().to_ascii_uppercase();
    let suffix = cleaned
        .strip_prefix("REF-")
        .ok_or_else(|| "Enter a valid referral code (example: REF-ABC123).".to_string())?;
    if !(6..=10).contains(&suffix.len())
        || !suffix.bytes().all(|b| b.is_ascii_uppercase() || b.is_ascii_digit())
    {
        return Err("Enter a valid referral code (example: REF-ABC123).".into());
    }
    Ok(cleaned)
}

fn grant_referral_download_permit(dev: &str, now_secs: i64) {
    let salt = *uuid::Uuid::new_v4().as_bytes();
    let expires_at_secs = now_secs + MAX_PROOF_SKEW_SECS;
    let mut hasher = Sha256::new();
    hasher.update(salt);
    hasher.update(format!("ref|{}|{}", dev.trim(), expires_at_secs).as_bytes());
    let proof = hex::encode(hasher.finalize());
    if let Ok(mut guard) = REFERRAL_PERMIT.lock() {
        *guard = Some(ReferralSessionPermit {
            salt,
            proof,
            device_id: dev.trim().to_string(),
            expires_at_secs,
        });
    }
}

pub fn take_referral_download_permit() -> bool {
    let now_secs = current_unix_secs();
    let Ok(mut guard) = REFERRAL_PERMIT.lock() else {
        return false;
    };
    let Some(permit) = guard.take() else {
        return false;
    };
    if now_secs > permit.expires_at_secs {
        return false;
    }
    let mut hasher = Sha256::new();
    hasher.update(permit.salt);
    hasher.update(format!("ref|{}|{}", permit.device_id, permit.expires_at_secs).as_bytes());
    permit.proof.len() == 64 && hex::encode(hasher.finalize()) == permit.proof
}

pub fn license_path() -> PathBuf {
    dirs::data_local_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join(obfstr!("Clip Downloader"))
        .join(obfstr!("license.dat"))
}

pub fn is_session_verified() -> bool {
    SESSION
        .lock()
        .ok()
        .and_then(|g| {
            g.as_ref().map(|s| {
                let mut hasher = Sha256::new();
                hasher.update(s.salt);
                hasher.update(format!("{}|{}", s.key, s.device_id).as_bytes());
                s.proof.len() == 64 && hex::encode(hasher.finalize()) == s.proof
            })
        })
        .unwrap_or(false)
}

pub fn current_credentials() -> Option<(String, String)> {
    SESSION
        .lock()
        .ok()
        .and_then(|g| g.as_ref().map(|s| (s.key.clone(), s.device_id.clone())))
}

pub fn invalidate_session_for_update() {
    if let Ok(mut guard) = SESSION.lock() {
        *guard = None;
    }
    if let Ok(mut permit) = REFERRAL_PERMIT.lock() {
        *permit = None;
    }
}

fn mark_verified(key: &str, device_id: &str) {
    let salt = *uuid::Uuid::new_v4().as_bytes();
    let mut hasher = Sha256::new();
    hasher.update(salt);
    hasher.update(format!("{}|{}", key.trim(), device_id.trim()).as_bytes());
    let proof = hex::encode(hasher.finalize());
    if let Ok(mut guard) = SESSION.lock() {
        *guard = Some(SessionState {
            salt,
            proof,
            key: key.trim().to_string(),
            device_id: device_id.trim().to_string(),
        });
    }
}

pub fn device_id() -> String {
    let raw = read_machine_guid().unwrap_or_else(|| obfstring!("fallback-device"));
    let prefix = obfstring!("ClipDownloader-Device-v1|");
    let mut hasher = Sha256::new();
    hasher.update(format!("{prefix}{raw}").as_bytes());
    hex::encode(hasher.finalize())
}

#[cfg(windows)]
fn read_machine_guid() -> Option<String> {
    use std::ptr;
    use windows_sys::Win32::System::Registry::{
        RegCloseKey, RegOpenKeyExW, RegQueryValueExW, HKEY, HKEY_LOCAL_MACHINE, KEY_READ,
        KEY_WOW64_64KEY,
    };
    let subkey: Vec<u16> = obfstr!("SOFTWARE\\Microsoft\\Cryptography\0")
        .encode_utf16()
        .collect();
    let value: Vec<u16> = obfstr!("MachineGuid\0").encode_utf16().collect();
    let mut hkey: HKEY = ptr::null_mut();
    unsafe {
        if RegOpenKeyExW(
            HKEY_LOCAL_MACHINE,
            subkey.as_ptr(),
            0,
            KEY_READ | KEY_WOW64_64KEY,
            &mut hkey,
        ) != 0
        {
            return None;
        }
        let mut buf = [0u16; 128];
        let mut size = (buf.len() * 2) as u32;
        let rc = RegQueryValueExW(
            hkey,
            value.as_ptr(),
            ptr::null(),
            ptr::null_mut(),
            buf.as_mut_ptr() as *mut u8,
            &mut size,
        );
        RegCloseKey(hkey);
        if rc != 0 {
            return None;
        }
        let len = (size as usize / 2).saturating_sub(1);
        Some(String::from_utf16_lossy(&buf[..len]).trim().to_string())
    }
}

#[cfg(not(windows))]
fn read_machine_guid() -> Option<String> {
    Some("non-windows-test-guid".into())
}

#[cfg(windows)]
pub fn save_key_dpapi(key: &str) -> Result<(), String> {
    use std::ptr;
    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Cryptography::{CryptProtectData, CRYPT_INTEGER_BLOB};
    let path = license_path();
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let mut bytes = key.trim().as_bytes().to_vec();
    let input = CRYPT_INTEGER_BLOB {
        cbData: bytes.len() as u32,
        pbData: bytes.as_mut_ptr(),
    };
    let mut output = CRYPT_INTEGER_BLOB {
        cbData: 0,
        pbData: ptr::null_mut(),
    };
    unsafe {
        if CryptProtectData(
            &input,
            ptr::null(),
            ptr::null(),
            ptr::null(),
            ptr::null(),
            0,
            &mut output,
        ) == 0
        {
            return Err("Could not protect license key on this computer.".into());
        }
        let protected = std::slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec();
        LocalFree(output.pbData as _);
        fs::write(&path, protected).map_err(|e| format!("Could not save license: {e}"))
    }
}

#[cfg(not(windows))]
pub fn save_key_dpapi(key: &str) -> Result<(), String> {
    let path = license_path();
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    fs::write(path, key.trim()).map_err(|e| e.to_string())
}

#[cfg(windows)]
pub fn load_key_dpapi() -> Option<String> {
    use std::ptr;
    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Cryptography::{CryptUnprotectData, CRYPT_INTEGER_BLOB};
    let mut protected = fs::read(license_path()).ok()?;
    let input = CRYPT_INTEGER_BLOB {
        cbData: protected.len() as u32,
        pbData: protected.as_mut_ptr(),
    };
    let mut output = CRYPT_INTEGER_BLOB {
        cbData: 0,
        pbData: ptr::null_mut(),
    };
    unsafe {
        if CryptUnprotectData(
            &input,
            ptr::null_mut(),
            ptr::null(),
            ptr::null(),
            ptr::null(),
            0,
            &mut output,
        ) == 0
        {
            return None;
        }
        let plain = std::slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec();
        LocalFree(output.pbData as _);
        String::from_utf8(plain)
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
    }
}

#[cfg(not(windows))]
pub fn load_key_dpapi() -> Option<String> {
    fs::read_to_string(license_path())
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

fn current_unix_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

pub async fn validate_online(key: &str) -> Result<LicenseStatus, String> {
    let trimmed = key.trim();
    if trimmed.is_empty() {
        return Err("Enter your license key to continue.".into());
    }
    let dev = device_id();
    let nonce = uuid::Uuid::new_v4().simple().to_string();
    let endpoint = license_endpoint();
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(15))
        .build()
        .map_err(|e| e.to_string())?;
    let resp = client
        .post(&endpoint)
        .json(&serde_json::json!({
            "key": trimmed,
            "deviceId": dev,
            "nonce": nonce,
            "appVersion": crate::updater_guard::CURRENT_APP_VERSION,
        }))
        .send()
        .await
        .map_err(|_| {
            "Could not verify your license. Check your internet connection and try again."
                .to_string()
        })?;
    let body: serde_json::Value = resp
        .json()
        .await
        .map_err(|_| "Unreadable license server response.".to_string())?;
    let status = body
        .get("status")
        .and_then(|v| v.as_str())
        .unwrap_or("invalid")
        .to_string();
    let message = body
        .get("message")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let min_version = body
        .get("minVersion")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());
    if status == "update_required" {
        let target_ver = min_version.clone().unwrap_or_else(|| "latest".to_string());
        crate::updater_guard::trigger_lockout(crate::updater_guard::MandatoryUpdateInfo {
            update_required: true,
            current_version: crate::updater_guard::CURRENT_APP_VERSION.to_string(),
            latest_version: target_ver,
            release_notes: String::new(),
            download_url: None,
            reason: if message.is_empty() {
                "This version of Clip Downloader is outdated and disabled for security. Please update to continue.".into()
            } else {
                message.clone()
            },
        });
    }
    let expires_at = body
        .get("expiresAt")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());
    let active = status == "active";
    if active {
        if let Some(pubkey_b64) = pinned_public_key_b64() {
            let proof_val = body.get("proof").cloned().ok_or_else(|| {
                "License server response is missing cryptographic proof.".to_string()
            })?;
            let proof: LicenseProof = serde_json::from_value(proof_val)
                .map_err(|_| "Malformed license verification proof.".to_string())?;
            verify_license_proof(
                pubkey_b64,
                &nonce,
                &dev,
                expires_at.as_deref(),
                &proof,
                current_unix_secs(),
            )?;
        } else if let Some(proof_val) = body.get("proof").cloned() {
            let proof: LicenseProof = serde_json::from_value(proof_val)
                .map_err(|_| "Malformed license verification proof.".to_string())?;
            if proof.nonce != nonce {
                return Err("License response nonce mismatch.".into());
            }
        }
        save_key_dpapi(trimmed)?;
        mark_verified(trimmed, &dev);
    }
    let days = body
        .get("days")
        .and_then(|v| v.as_u64())
        .and_then(|n| u32::try_from(n).ok());
    let max_devices = body
        .get("maxDevices")
        .and_then(|v| v.as_u64())
        .and_then(|n| u32::try_from(n).ok());
    let active_devices = body
        .get("activeDevices")
        .and_then(|v| v.as_u64())
        .and_then(|n| u32::try_from(n).ok());
    let activated_at = body
        .get("activatedAt")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());
    let reset_request = body
        .get("resetRequest")
        .filter(|v| !v.is_null())
        .cloned()
        .and_then(|v| serde_json::from_value::<ResetRequestInfo>(v).ok());
    Ok(LicenseStatus {
        active,
        status,
        message,
        expires_at,
        days,
        max_devices,
        active_devices,
        activated_at,
        reset_request,
        min_version,
    })
}

pub fn parse_license_details(body: &serde_json::Value) -> Result<LicenseDetails, String> {
    let mut details: LicenseDetails = serde_json::from_value(body.clone())
        .map_err(|_| "Unreadable license details response.".to_string())?;
    details.active = details.status == "active";
    Ok(details)
}

pub fn validate_reset_reason_text(reason: &str) -> Result<String, String> {
    let trimmed = reason.trim();
    let len = trimmed.chars().count();
    if !(5..=500).contains(&len) {
        return Err("Please enter a reason between 5 and 500 characters.".into());
    }
    if trimmed
        .chars()
        .any(|c| (c < '\x20' && c != '\n' && c != '\r' && c != '\t') || c == '\x7f')
    {
        return Err("Your reason contains unsupported control characters.".into());
    }
    Ok(trimmed.to_string())
}

pub async fn fetch_license_details(ack_reset_id: Option<&str>) -> Result<LicenseDetails, String> {
    let (key, dev) =
        current_credentials().ok_or_else(|| "License session is not active.".to_string())?;
    let endpoint = license_info_endpoint();
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(15))
        .build()
        .map_err(|e| e.to_string())?;
    let mut payload = serde_json::json!({
        "key": key,
        "deviceId": dev,
    });
    if let Some(ack_id) = ack_reset_id.map(str::trim).filter(|s| !s.is_empty()) {
        payload["ackResetId"] = serde_json::Value::String(ack_id.to_string());
    }
    let resp = client
        .post(&endpoint)
        .json(&payload)
        .send()
        .await
        .map_err(|_| {
            "Could not reach the license server. Check your internet connection and try again."
                .to_string()
        })?;
    let ok = resp.status().is_success();
    let body: serde_json::Value = resp
        .json()
        .await
        .map_err(|_| "Unreadable license server response.".to_string())?;
    if !ok {
        let msg = body
            .get("error")
            .and_then(|v| v.as_str())
            .unwrap_or("Could not load license details.");
        return Err(msg.to_string());
    }
    parse_license_details(&body)
}

pub async fn submit_device_reset(reason: &str) -> Result<ResetRequestInfo, String> {
    let clean_reason = validate_reset_reason_text(reason)?;
    let (key, dev) =
        current_credentials().ok_or_else(|| "License session is not active.".to_string())?;
    let endpoint = reset_request_endpoint();
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(15))
        .build()
        .map_err(|e| e.to_string())?;
    let resp = client
        .post(&endpoint)
        .json(&serde_json::json!({
            "key": key,
            "deviceId": dev,
            "reason": clean_reason,
        }))
        .send()
        .await
        .map_err(|_| {
            "Could not reach the license server. Check your internet connection and try again."
                .to_string()
        })?;
    let ok = resp.status().is_success();
    let body: serde_json::Value = resp
        .json()
        .await
        .map_err(|_| "Unreadable license server response.".to_string())?;
    if !ok {
        let msg = body
            .get("error")
            .and_then(|v| v.as_str())
            .unwrap_or("Could not submit device reset request.");
        return Err(msg.to_string());
    }
    let req_val = body
        .get("resetRequest")
        .cloned()
        .ok_or_else(|| "License server returned an incomplete reset response.".to_string())?;
    serde_json::from_value::<ResetRequestInfo>(req_val)
        .map_err(|_| "Unreadable device reset response.".to_string())
}

pub async fn fetch_referral_status() -> Result<ReferralStatus, String> {
    let dev = device_id();
    let endpoint = referral_status_endpoint();
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(15))
        .build()
        .map_err(|e| e.to_string())?;
    let resp = client
        .post(&endpoint)
        .json(&serde_json::json!({ "deviceId": dev }))
        .send()
        .await
        .map_err(|_| {
            "Could not load referral clip balance. Check your internet connection and try again."
                .to_string()
        })?;
    let ok = resp.status().is_success();
    let body: serde_json::Value = resp
        .json()
        .await
        .map_err(|_| "Unreadable referral server response.".to_string())?;
    if !ok {
        let msg = body
            .get("error")
            .and_then(|v| v.as_str())
            .unwrap_or("Could not load referral clip balance.");
        return Err(msg.to_string());
    }
    serde_json::from_value::<ReferralStatus>(body)
        .map_err(|_| "Malformed referral status response.".to_string())
}

pub async fn redeem_referral_code(code: &str) -> Result<ReferralRedeemResponse, String> {
    let clean_code = validate_referral_code(code)?;
    let dev = device_id();
    let endpoint = referral_redeem_endpoint();
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(15))
        .build()
        .map_err(|e| e.to_string())?;
    let resp = client
        .post(&endpoint)
        .json(&serde_json::json!({ "deviceId": dev, "code": clean_code }))
        .send()
        .await
        .map_err(|_| {
            "Could not redeem referral code. Check your internet connection and try again."
                .to_string()
        })?;
    let ok = resp.status().is_success();
    let body: serde_json::Value = resp
        .json()
        .await
        .map_err(|_| "Unreadable referral server response.".to_string())?;
    if !ok {
        let msg = body
            .get("error")
            .and_then(|v| v.as_str())
            .unwrap_or("Could not redeem referral code.");
        return Err(msg.to_string());
    }
    serde_json::from_value::<ReferralRedeemResponse>(body)
        .map_err(|_| "Malformed referral redemption response.".to_string())
}

pub async fn consume_referral_credit() -> Result<ReferralStatus, String> {
    let dev = device_id();
    let nonce = uuid::Uuid::new_v4().simple().to_string();
    let endpoint = referral_consume_endpoint();
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(15))
        .build()
        .map_err(|e| e.to_string())?;
    let resp = client
        .post(&endpoint)
        .json(&serde_json::json!({
            "deviceId": dev,
            "nonce": nonce,
            "appVersion": crate::updater_guard::CURRENT_APP_VERSION,
        }))
        .send()
        .await
        .map_err(|_| {
            "Could not authorize free clip download. Check your internet connection and try again."
                .to_string()
        })?;
    let ok = resp.status().is_success();
    let body: serde_json::Value = resp
        .json()
        .await
        .map_err(|_| "Unreadable referral server response.".to_string())?;
    if body.get("status").and_then(|v| v.as_str()) == Some("update_required") {
        let min_ver = body
            .get("minVersion")
            .and_then(|v| v.as_str())
            .unwrap_or("latest")
            .to_string();
        let reason = body
            .get("error")
            .or_else(|| body.get("message"))
            .and_then(|v| v.as_str())
            .unwrap_or("This version of Clip Downloader is outdated and disabled for security.")
            .to_string();
        crate::updater_guard::trigger_lockout(crate::updater_guard::MandatoryUpdateInfo {
            update_required: true,
            current_version: crate::updater_guard::CURRENT_APP_VERSION.to_string(),
            latest_version: min_ver,
            release_notes: String::new(),
            download_url: None,
            reason: reason.clone(),
        });
        return Err(format!("SECURITY_LOCKOUT: {reason}"));
    }
    if !ok {
        let msg = body
            .get("error")
            .and_then(|v| v.as_str())
            .unwrap_or("No referral clip credits remaining.");
        return Err(msg.to_string());
    }
    let status_val = body
        .get("status")
        .cloned()
        .ok_or_else(|| "Referral server returned an incomplete balance response.".to_string())?;
    let status: ReferralStatus = serde_json::from_value(status_val)
        .map_err(|_| "Malformed referral balance response.".to_string())?;

    let now_secs = current_unix_secs();
    if let Some(pubkey_b64) = pinned_public_key_b64() {
        let permit_val = body.get("permit").cloned().ok_or_else(|| {
            "Referral server response is missing cryptographic download permit.".to_string()
        })?;
        let permit: ReferralPermit = serde_json::from_value(permit_val)
            .map_err(|_| "Malformed referral download permit.".to_string())?;
        verify_referral_permit(
            pubkey_b64,
            &nonce,
            &dev,
            status.remaining_clips,
            &permit,
            now_secs,
        )?;
    } else if let Some(permit_val) = body.get("permit").cloned() {
        let permit: ReferralPermit = serde_json::from_value(permit_val)
            .map_err(|_| "Malformed referral download permit.".to_string())?;
        if permit.nonce != nonce {
            return Err("Referral download permit nonce mismatch.".into());
        }
    }

    grant_referral_download_permit(&dev, now_secs);
    Ok(status)
}

#[cfg(test)]
mod tests {
    use super::*;
    use ed25519_dalek::{Signer, SigningKey};

    #[test]
    fn device_id_is_64_hex_chars_and_session_proof_works() {
        let id = device_id();
        assert_eq!(id.len(), 64);
        assert!(!is_session_verified());
        mark_verified("CD-TEST-KEY", &id);
        assert!(is_session_verified());
    }

    #[test]
    fn parses_pinned_pubkey_ignoring_comments() {
        assert_eq!(parse_pinned_pubkey("# comment only\n  \n"), None);
        assert_eq!(
            parse_pinned_pubkey("# header\n\n  ABCD1234==  \n"),
            Some("ABCD1234==")
        );
    }

    #[test]
    fn verifies_ed25519_license_proof_and_rejects_tampering() {
        let signing_key = SigningKey::from_bytes(&[7u8; 32]);
        let pubkey_b64 = base64::engine::general_purpose::STANDARD
            .encode(signing_key.verifying_key().to_bytes());
        let nonce = "0123456789abcdef0123456789abcdef";
        let dev = "a".repeat(64);
        let expires = Some("2027-01-01T00:00:00.000Z");
        let issued_at: i64 = 1_760_000_000;

        let msg = canonical_proof_message(nonce, &dev, expires, issued_at);
        let sig = signing_key.sign(msg.as_bytes());
        let sig_b64 = base64::engine::general_purpose::STANDARD.encode(sig.to_bytes());

        let valid_proof = LicenseProof {
            nonce: nonce.to_string(),
            issued_at,
            signature: sig_b64,
        };

        assert!(verify_license_proof(&pubkey_b64, nonce, &dev, expires, &valid_proof, issued_at + 5).is_ok());

        // Wrong nonce rejected
        assert!(verify_license_proof(&pubkey_b64, "fedcba9876543210fedcba9876543210", &dev, expires, &valid_proof, issued_at + 5).is_err());

        // Wrong device ID rejected
        let other_dev = "b".repeat(64);
        assert!(verify_license_proof(&pubkey_b64, nonce, &other_dev, expires, &valid_proof, issued_at + 5).is_err());

        // Tampered expiry rejected
        assert!(verify_license_proof(&pubkey_b64, nonce, &dev, None, &valid_proof, issued_at + 5).is_err());

        // Stale timestamp (>300s skew) rejected
        assert!(verify_license_proof(&pubkey_b64, nonce, &dev, expires, &valid_proof, issued_at + 301).is_err());

        // Tampered signature rejected
        let mut bad_sig_bytes = sig.to_bytes();
        bad_sig_bytes[0] ^= 0xff;
        let bad_proof = LicenseProof {
            nonce: nonce.to_string(),
            issued_at,
            signature: base64::engine::general_purpose::STANDARD.encode(bad_sig_bytes),
        };
        assert!(verify_license_proof(&pubkey_b64, nonce, &dev, expires, &bad_proof, issued_at + 5).is_err());
    }

    #[test]
    fn embedded_pinned_pubkey_is_valid_ed25519_key() {
        let pk_b64 = pinned_public_key_b64().expect("license-pubkey.txt must contain a pinned public key");
        let pk_bytes = base64::engine::general_purpose::STANDARD
            .decode(pk_b64)
            .expect("pinned public key must be valid base64");
        let pk_arr: [u8; 32] = pk_bytes
            .try_into()
            .expect("pinned public key must decode to 32 bytes");
        assert!(VerifyingKey::from_bytes(&pk_arr).is_ok());
    }

    #[test]
    fn parses_license_details_and_reset_request_payload() {
        let payload = serde_json::json!({
            "status": "active",
            "days": 30,
            "maxDevices": 2,
            "activeDevices": 1,
            "activatedAt": "2026-11-01T10:00:00.000Z",
            "expiresAt": "2026-12-01T10:00:00.000Z",
            "resetRequest": {
                "id": "R-00000000-0000-0000-0000-000000000001",
                "status": "approved",
                "reason": "Moving to my new laptop",
                "adminNote": "All set!",
                "createdAt": "2026-11-15T12:00:00.000Z",
                "resolvedAt": "2026-11-15T13:00:00.000Z",
                "notified": false
            }
        });
        let parsed = parse_license_details(&payload).expect("payload should parse");
        assert!(parsed.active);
        assert_eq!(parsed.days, 30);
        assert_eq!(parsed.max_devices, 2);
        assert_eq!(parsed.active_devices, 1);
        let req = parsed.reset_request.expect("reset request should exist");
        assert_eq!(req.status, "approved");
        assert_eq!(req.admin_note, "All set!");
        assert!(!req.notified);
    }

    #[test]
    fn validates_reset_reason_bounds_and_control_chars() {
        assert!(validate_reset_reason_text("hi").is_err());
        assert!(validate_reset_reason_text(&"a".repeat(501)).is_err());
        assert!(validate_reset_reason_text("bad\x00reason").is_err());
        assert_eq!(
            validate_reset_reason_text("  Upgrading to a new Windows PC  ").unwrap(),
            "Upgrading to a new Windows PC"
        );
    }

    #[test]
    fn validates_referral_codes_and_verifies_ed25519_referral_permits() {
        assert_eq!(validate_referral_code("  ref-ab12cd ").unwrap(), "REF-AB12CD");
        assert!(validate_referral_code("BAD-123456").is_err());
        assert!(validate_referral_code("REF-123").is_err());

        let signing_key = SigningKey::from_bytes(&[9u8; 32]);
        let pubkey_b64 = base64::engine::general_purpose::STANDARD
            .encode(signing_key.verifying_key().to_bytes());
        let nonce = "fedcba9876543210fedcba9876543210";
        let dev = "c".repeat(64);
        let remaining = 4u32;
        let issued_at: i64 = 1_760_000_000;

        let msg = canonical_referral_permit_message(nonce, &dev, remaining, issued_at);
        let sig = signing_key.sign(msg.as_bytes());
        let permit = ReferralPermit {
            nonce: nonce.to_string(),
            issued_at,
            remaining_clips: remaining,
            signature: base64::engine::general_purpose::STANDARD.encode(sig.to_bytes()),
        };

        assert!(verify_referral_permit(&pubkey_b64, nonce, &dev, remaining, &permit, issued_at + 10).is_ok());
        assert!(verify_referral_permit(&pubkey_b64, nonce, &dev, remaining + 1, &permit, issued_at + 10).is_err());
        assert!(verify_referral_permit(&pubkey_b64, "0000000000000000", &dev, remaining, &permit, issued_at + 10).is_err());
        assert!(verify_referral_permit(&pubkey_b64, nonce, &"d".repeat(64), remaining, &permit, issued_at + 10).is_err());
        assert!(verify_referral_permit(&pubkey_b64, nonce, &dev, remaining, &permit, issued_at + 400).is_err());

        grant_referral_download_permit(&dev, current_unix_secs());
        assert!(take_referral_download_permit());
        assert!(!take_referral_download_permit());
    }
}
