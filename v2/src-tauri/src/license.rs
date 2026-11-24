use base64::Engine;
use ed25519_dalek::{Signature, VerifyingKey};
use obfstr::obfstring;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const MAX_PROOF_SKEW_SECS: i64 = 300;
const MAX_REFERRAL_PERMIT_AGE_SECS: i64 = 90;
const MAX_REFERRAL_PERMIT_LIFETIME_SECS: u64 = 90;
const LICENSE_SESSION_LEASE_SECS: u64 = 1_500; // 25 minutes monotonic lease renewed via heartbeat

static SESSION: Mutex<Option<SessionState>> = Mutex::new(None);
static REFERRAL_PERMIT: Mutex<Option<ReferralSessionPermit>> = Mutex::new(None);
static USED_PERMIT_NONCES: Mutex<Option<HashSet<String>>> = Mutex::new(None);
static ACTIVE_RUNTIME_POLICY: Mutex<Option<VerifiedRuntimePolicy>> = Mutex::new(None);
static PENDING_DOWNLOADS_LOCK: Mutex<()> = Mutex::new(());
static PENDING_FLUSH_IN_FLIGHT: AtomicBool = AtomicBool::new(false);

#[derive(Clone)]
struct SessionState {
    salt: [u8; 16],
    proof: String,
    key: String,
    device_id: String,
    lease_expires_monotonic: Instant,
}

#[derive(Clone)]
struct VerifiedRuntimePolicy {
    policy: RuntimePolicy,
    expires_monotonic: Instant,
}

#[derive(Clone)]
struct ReferralSessionPermit {
    salt: [u8; 16],
    proof: String,
    device_id: String,
    url_hash: String,
    expires_at_secs: i64,
    issued_monotonic: Instant,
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

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimePolicy {
    #[serde(default)]
    pub version: u8,
    pub nonce: String,
    pub mode: String,
    pub issued_at: i64,
    pub expires_at: i64,
    #[serde(default)]
    pub engine_sha256: Option<String>,
    #[serde(default)]
    pub max_fragments: u32,
    #[serde(default)]
    pub format_h264: String,
    #[serde(default)]
    pub format_standard: String,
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
    #[serde(default)]
    pub version: Option<u8>,
    pub nonce: String,
    pub issued_at: i64,
    pub remaining_clips: u32,
    #[serde(default)]
    pub url_hash: Option<String>,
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

pub fn session_heartbeat_endpoint() -> String {
    obfstring!("https://autodownloader-license.digital-world-9896a4.workers.dev/api/session/heartbeat")
}

pub fn download_event_endpoint() -> String {
    obfstring!("https://autodownloader-license.digital-world-9896a4.workers.dev/api/download-event")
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

pub fn pinned_public_key_b64() -> Option<String> {
    crate::security::unseal_ed25519_pubkey_b64()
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
    let started = Instant::now();
    verifying_key
        .verify_strict(msg.as_bytes(), &signature)
        .map_err(|_| "License verification signature failed.".to_string())?;
    crate::security::check_verification_timing(started)
}

pub fn canonical_runtime_policy_message(
    nonce: &str,
    device_id: &str,
    policy: &RuntimePolicy,
) -> String {
    let domain = obfstring!("clip-policy-v1");
    let eng = policy.engine_sha256.as_deref().unwrap_or("");
    format!(
        "{domain}|{nonce}|{device_id}|{}|{}|{}|{eng}|{}|{}|{}",
        policy.mode,
        policy.issued_at,
        policy.expires_at,
        policy.max_fragments,
        policy.format_h264,
        policy.format_standard
    )
}

pub fn verify_runtime_policy(
    pubkey_b64: &str,
    expected_nonce: &str,
    expected_device_id: &str,
    expected_mode: &str,
    policy: &RuntimePolicy,
    now_secs: i64,
) -> Result<(), String> {
    if policy.version != 1 || policy.nonce != expected_nonce || policy.mode != expected_mode {
        return Err("Signed runtime policy metadata mismatch.".into());
    }
    if (now_secs - policy.issued_at).abs() > MAX_PROOF_SKEW_SECS || now_secs > policy.expires_at {
        return Err("Signed runtime policy expired. Check your system clock and try again.".into());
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
        .decode(policy.signature.trim())
        .map_err(|_| "Invalid runtime policy signature encoding.".to_string())?;
    let sig_arr: [u8; 64] = sig_bytes
        .try_into()
        .map_err(|_| "Invalid runtime policy signature length.".to_string())?;
    let signature = Signature::from_bytes(&sig_arr);

    let msg = canonical_runtime_policy_message(expected_nonce, expected_device_id, policy);
    let started = Instant::now();
    verifying_key
        .verify_strict(msg.as_bytes(), &signature)
        .map_err(|_| "Signed runtime policy verification failed.".to_string())?;
    crate::security::check_verification_timing(started)
}

fn store_verified_runtime_policy(policy: RuntimePolicy) {
    let ttl_secs = (policy.expires_at - policy.issued_at).clamp(60, 3_600) as u64;
    if let Ok(mut guard) = ACTIVE_RUNTIME_POLICY.lock() {
        *guard = Some(VerifiedRuntimePolicy {
            policy,
            expires_monotonic: Instant::now() + Duration::from_secs(ttl_secs),
        });
    }
}

pub fn active_runtime_policy() -> Option<RuntimePolicy> {
    if crate::security::is_tampered() {
        return None;
    }
    ACTIVE_RUNTIME_POLICY.lock().ok().and_then(|g| {
        g.as_ref().and_then(|v| {
            if Instant::now() <= v.expires_monotonic {
                Some(v.policy.clone())
            } else {
                None
            }
        })
    })
}

pub fn hash_download_url(clean_url: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(format!("clip-url-v1|{}", clean_url.trim()).as_bytes());
    hex::encode(hasher.finalize())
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

pub fn canonical_referral_permit_v3_message(
    nonce: &str,
    device_id: &str,
    remaining_clips: u32,
    url_hash: &str,
    issued_at: i64,
) -> String {
    let domain = obfstring!("clip-referral-v3");
    format!("{domain}|{nonce}|{device_id}|{remaining_clips}|{url_hash}|{issued_at}")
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

pub fn verify_referral_permit_v3(
    pubkey_b64: &str,
    expected_nonce: &str,
    expected_device_id: &str,
    expected_remaining: u32,
    expected_url_hash: &str,
    permit: &ReferralPermit,
    now_secs: i64,
) -> Result<(), String> {
    if permit.nonce != expected_nonce {
        return Err("Free clip permit nonce mismatch.".into());
    }
    if permit.remaining_clips != expected_remaining {
        return Err("Free clip permit balance mismatch.".into());
    }
    if permit.url_hash.as_deref() != Some(expected_url_hash) {
        return Err("Free clip permit does not match the requested video link.".into());
    }
    if (now_secs - permit.issued_at).abs() > MAX_REFERRAL_PERMIT_AGE_SECS {
        return Err("Free clip permit expired. Check your system clock and try again.".into());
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
        .map_err(|_| "Invalid free clip permit signature encoding.".to_string())?;
    let sig_arr: [u8; 64] = sig_bytes
        .try_into()
        .map_err(|_| "Invalid free clip permit signature length.".to_string())?;
    let signature = Signature::from_bytes(&sig_arr);

    let msg = canonical_referral_permit_v3_message(
        expected_nonce,
        expected_device_id,
        expected_remaining,
        expected_url_hash,
        permit.issued_at,
    );
    let started = Instant::now();
    verifying_key
        .verify_strict(msg.as_bytes(), &signature)
        .map_err(|_| "Free clip permit signature verification failed.".to_string())?;
    crate::security::check_verification_timing(started)
}

fn record_used_permit_nonce(nonce: &str) -> Result<(), String> {
    let mut guard = USED_PERMIT_NONCES
        .lock()
        .map_err(|_| "Security state unavailable.".to_string())?;
    let set = guard.get_or_insert_with(HashSet::new);
    if set.contains(nonce) {
        return Err("Free clip permit has already been used (replay blocked).".into());
    }
    if set.len() > 2048 {
        set.clear();
    }
    set.insert(nonce.to_string());
    Ok(())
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

fn grant_referral_download_permit(dev: &str, url_hash: &str, now_secs: i64) {
    let salt = *uuid::Uuid::new_v4().as_bytes();
    let expires_at_secs = now_secs + MAX_REFERRAL_PERMIT_AGE_SECS;
    let mut hasher = Sha256::new();
    hasher.update(salt);
    hasher.update(format!("ref|{}|{}|{}", dev.trim(), url_hash.trim(), expires_at_secs).as_bytes());
    let proof = hex::encode(hasher.finalize());
    if let Ok(mut guard) = REFERRAL_PERMIT.lock() {
        *guard = Some(ReferralSessionPermit {
            salt,
            proof,
            device_id: dev.trim().to_string(),
            url_hash: url_hash.trim().to_string(),
            expires_at_secs,
            issued_monotonic: Instant::now(),
        });
    }
}

pub fn take_referral_download_permit(clean_url: &str) -> Result<(), String> {
    let now_secs = current_unix_secs();
    let Ok(mut guard) = REFERRAL_PERMIT.lock() else {
        return Err("Free clip authorization state unavailable.".into());
    };
    let Some(permit) = guard.take() else {
        return Err("Activation or a verified free clip credit is required. Activate a license key or earn free clips in Refer & Earn.".into());
    };
    // Enforce monotonic clock expiry so turning the Windows system clock backward cannot extend permits
    if permit.issued_monotonic.elapsed().as_secs() > MAX_REFERRAL_PERMIT_LIFETIME_SECS {
        return Err("Your free clip download permit expired. Please start the download again.".into());
    }
    if now_secs > permit.expires_at_secs {
        return Err("Your free clip download permit expired. Check your system clock and try again.".into());
    }
    let expected_url_hash = hash_download_url(clean_url);
    if permit.url_hash != expected_url_hash {
        return Err("Free clip download permit does not match the requested video link.".into());
    }
    let mut hasher = Sha256::new();
    hasher.update(permit.salt);
    hasher.update(format!("ref|{}|{}|{}", permit.device_id, permit.url_hash, permit.expires_at_secs).as_bytes());
    if permit.proof.len() == 64 && hex::encode(hasher.finalize()) == permit.proof {
        Ok(())
    } else {
        Err("Free clip download permit integrity check failed.".into())
    }
}

pub fn license_path() -> PathBuf {
    dirs::data_local_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join(obfstring!("Clip Downloader"))
        .join(obfstring!("license.dat"))
}

pub fn is_session_verified() -> bool {
    if crate::security::is_tampered() {
        return false;
    }
    SESSION
        .lock()
        .ok()
        .and_then(|g| {
            g.as_ref().map(|s| {
                if Instant::now() > s.lease_expires_monotonic {
                    return false;
                }
                let mut hasher = Sha256::new();
                hasher.update(s.salt);
                hasher.update(format!("{}|{}", s.key, s.device_id).as_bytes());
                s.proof.len() == 64 && hex::encode(hasher.finalize()) == s.proof
            })
        })
        .unwrap_or(false)
}

pub fn current_credentials() -> Option<(String, String)> {
    if crate::security::is_tampered() {
        return None;
    }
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
    if let Ok(mut policy) = ACTIVE_RUNTIME_POLICY.lock() {
        *policy = None;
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
            lease_expires_monotonic: Instant::now() + Duration::from_secs(LICENSE_SESSION_LEASE_SECS),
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

/// Multi-signal hardware fingerprint combining immutable board/BIOS/system IDs so
/// resetting Windows MachineGuid or reinstalling the app cannot farm extra free starter clips.
pub fn hardware_fingerprint() -> String {
    let signals = collect_hardware_signals();
    let prefix = obfstring!("ClipDownloader-HW-v2|");
    let mut hasher = Sha256::new();
    hasher.update(format!("{prefix}{signals}").as_bytes());
    hex::encode(hasher.finalize())
}

#[cfg(windows)]
fn read_hklm_string(subkey_str: &str, value_str: &str) -> Option<String> {
    use std::ptr;
    use windows_sys::Win32::System::Registry::{
        RegCloseKey, RegOpenKeyExW, RegQueryValueExW, HKEY, HKEY_LOCAL_MACHINE, KEY_READ,
        KEY_WOW64_64KEY,
    };
    let mut subkey: Vec<u16> = subkey_str.encode_utf16().collect();
    subkey.push(0);
    let mut value: Vec<u16> = value_str.encode_utf16().collect();
    value.push(0);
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
        let mut buf = [0u16; 256];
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
        if rc != 0 || size < 2 {
            return None;
        }
        let len = (size as usize / 2).min(buf.len());
        let trimmed = String::from_utf16_lossy(&buf[..len])
            .trim_matches(char::from(0))
            .trim()
            .to_string();
        if trimmed.is_empty() { None } else { Some(trimmed) }
    }
}

#[cfg(windows)]
fn read_machine_guid() -> Option<String> {
    read_hklm_string(
        obfstring!("SOFTWARE\\Microsoft\\Cryptography").as_str(),
        obfstring!("MachineGuid").as_str(),
    )
}

#[cfg(windows)]
fn collect_hardware_signals() -> String {
    let hw_id = read_hklm_string(
        obfstring!("SYSTEM\\CurrentControlSet\\Control\\SystemInformation").as_str(),
        obfstring!("ComputerHardwareId").as_str(),
    )
    .unwrap_or_default();
    let bios_vendor = read_hklm_string(
        obfstring!("HARDWARE\\DESCRIPTION\\System\\BIOS").as_str(),
        obfstring!("BIOSVendor").as_str(),
    )
    .unwrap_or_default();
    let sys_prod = read_hklm_string(
        obfstring!("HARDWARE\\DESCRIPTION\\System\\BIOS").as_str(),
        obfstring!("SystemProductName").as_str(),
    )
    .unwrap_or_default();
    let board_prod = read_hklm_string(
        obfstring!("HARDWARE\\DESCRIPTION\\System\\BIOS").as_str(),
        obfstring!("BaseBoardProduct").as_str(),
    )
    .unwrap_or_default();
    let board_mfr = read_hklm_string(
        obfstring!("HARDWARE\\DESCRIPTION\\System\\BIOS").as_str(),
        obfstring!("BaseBoardManufacturer").as_str(),
    )
    .unwrap_or_default();
    let cpu_name = read_hklm_string(
        obfstring!("HARDWARE\\DESCRIPTION\\System\\CentralProcessor\\0").as_str(),
        obfstring!("ProcessorNameString").as_str(),
    )
    .unwrap_or_default();
    let combined = format!("{hw_id}|{bios_vendor}|{sys_prod}|{board_mfr}|{board_prod}|{cpu_name}");
    if combined.trim_matches('|').is_empty() {
        read_machine_guid().unwrap_or_else(|| obfstring!("fallback-hw"))
    } else {
        combined
    }
}

#[cfg(not(windows))]
fn read_machine_guid() -> Option<String> {
    Some("non-windows-test-guid".into())
}

#[cfg(not(windows))]
fn collect_hardware_signals() -> String {
    "non-windows-test-hw".into()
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
    crate::security::assert_allowed_security_url(&endpoint)?;
    let client = crate::security::build_hardened_http_client(15)?;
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
            let now_secs = current_unix_secs();
            let proof_val = body.get("proof").cloned().ok_or_else(|| {
                "License server response is missing cryptographic proof.".to_string()
            })?;
            let proof: LicenseProof = serde_json::from_value(proof_val)
                .map_err(|_| "Malformed license verification proof.".to_string())?;
            verify_license_proof(
                &pubkey_b64,
                &nonce,
                &dev,
                expires_at.as_deref(),
                &proof,
                now_secs,
            )?;
            if let Some(policy_val) = body.get("runtimePolicy").cloned() {
                let policy: RuntimePolicy = serde_json::from_value(policy_val)
                    .map_err(|_| "Malformed signed runtime policy.".to_string())?;
                verify_runtime_policy(&pubkey_b64, &nonce, &dev, "licensed", &policy, now_secs)?;
                store_verified_runtime_policy(policy);
            }
        } else if let Some(proof_val) = body.get("proof").cloned() {
            let proof: LicenseProof = serde_json::from_value(proof_val)
                .map_err(|_| "Malformed license verification proof.".to_string())?;
            if proof.nonce != nonce {
                return Err("License response nonce mismatch.".into());
            }
        }
        save_key_dpapi(trimmed)?;
        mark_verified(trimmed, &dev);
        tauri::async_runtime::spawn(async {
            let _ = flush_pending_licensed_downloads().await;
        });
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
    crate::security::assert_allowed_security_url(&endpoint)?;
    let client = crate::security::build_hardened_http_client(15)?;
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
    crate::security::assert_allowed_security_url(&endpoint)?;
    let client = crate::security::build_hardened_http_client(15)?;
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
    let hw = hardware_fingerprint();
    let endpoint = referral_status_endpoint();
    crate::security::assert_allowed_security_url(&endpoint)?;
    let client = crate::security::build_hardened_http_client(15)?;
    let resp = client
        .post(&endpoint)
        .json(&serde_json::json!({ "deviceId": dev, "hardwareId": hw }))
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
    let hw = hardware_fingerprint();
    let endpoint = referral_redeem_endpoint();
    crate::security::assert_allowed_security_url(&endpoint)?;
    let client = crate::security::build_hardened_http_client(15)?;
    let resp = client
        .post(&endpoint)
        .json(&serde_json::json!({ "deviceId": dev, "hardwareId": hw, "code": clean_code }))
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

pub async fn consume_referral_credit(clean_url: &str) -> Result<ReferralStatus, String> {
    let dev = device_id();
    let hw = hardware_fingerprint();
    let nonce = uuid::Uuid::new_v4().simple().to_string();
    let url_hash = hash_download_url(clean_url);
    let pubkey_b64 = pinned_public_key_b64().ok_or_else(|| {
        "Security verification key is missing from this build. Reinstall Clip Downloader.".to_string()
    })?;
    let endpoint = referral_consume_endpoint();
    crate::security::assert_allowed_security_url(&endpoint)?;
    let client = crate::security::build_hardened_http_client(15)?;
    let resp = client
        .post(&endpoint)
        .json(&serde_json::json!({
            "deviceId": dev,
            "hardwareId": hw,
            "nonce": nonce,
            "urlHash": url_hash,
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
    let permit_val = body.get("permit").cloned().ok_or_else(|| {
        "Server response is missing a cryptographic free clip download permit.".to_string()
    })?;
    let permit: ReferralPermit = serde_json::from_value(permit_val)
        .map_err(|_| "Malformed free clip download permit.".to_string())?;
    verify_referral_permit_v3(
        &pubkey_b64,
        &nonce,
        &dev,
        status.remaining_clips,
        &url_hash,
        &permit,
        now_secs,
    )?;
    if let Some(policy_val) = body.get("runtimePolicy").cloned() {
        let policy: RuntimePolicy = serde_json::from_value(policy_val)
            .map_err(|_| "Malformed signed runtime policy.".to_string())?;
        verify_runtime_policy(&pubkey_b64, &nonce, &dev, "referral", &policy, now_secs)?;
        store_verified_runtime_policy(policy);
    }
    record_used_permit_nonce(&nonce)?;

    grant_referral_download_permit(&dev, &url_hash, now_secs);
    Ok(status)
}

/// Periodically renews the short-lived licensed session lease and signed dynamic engine policy.
/// Returns `Ok(true)` if renewed, `Ok(false)` if no licensed session is active, or `Err(reason)` if revoked/expired.
pub async fn refresh_session_heartbeat() -> Result<bool, String> {
    let Some((key, dev)) = current_credentials() else {
        return Ok(false);
    };
    let nonce = uuid::Uuid::new_v4().simple().to_string();
    let endpoint = session_heartbeat_endpoint();
    crate::security::assert_allowed_security_url(&endpoint)?;
    let client = crate::security::build_hardened_http_client(15)?;
    let resp = client
        .post(&endpoint)
        .json(&serde_json::json!({
            "key": key,
            "deviceId": dev,
            "nonce": nonce,
            "appVersion": crate::updater_guard::CURRENT_APP_VERSION,
        }))
        .send()
        .await
        .map_err(|_| "Heartbeat network check skipped.".to_string())?;
    let status_code = resp.status();
    let body: serde_json::Value = resp
        .json()
        .await
        .map_err(|_| "Unreadable heartbeat response.".to_string())?;
    let status = body
        .get("status")
        .and_then(|v| v.as_str())
        .unwrap_or("invalid");
    if status == "update_required" {
        let min_ver = body
            .get("minVersion")
            .and_then(|v| v.as_str())
            .unwrap_or("latest")
            .to_string();
        let reason = body
            .get("message")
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
    if !status_code.is_success() || status != "active" {
        let msg = body
            .get("message")
            .and_then(|v| v.as_str())
            .unwrap_or("Your license session is no longer active.")
            .to_string();
        invalidate_session_for_update();
        return Err(msg);
    }
    let expires_at = body
        .get("expiresAt")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());
    if let Some(pubkey_b64) = pinned_public_key_b64() {
        let now_secs = current_unix_secs();
        let proof_val = body
            .get("proof")
            .cloned()
            .ok_or_else(|| "Heartbeat response missing cryptographic proof.".to_string())?;
        let proof: LicenseProof = serde_json::from_value(proof_val)
            .map_err(|_| "Malformed heartbeat proof.".to_string())?;
        verify_license_proof(
            &pubkey_b64,
            &nonce,
            &dev,
            expires_at.as_deref(),
            &proof,
            now_secs,
        )?;
        if let Some(policy_val) = body.get("runtimePolicy").cloned() {
            let policy: RuntimePolicy = serde_json::from_value(policy_val)
                .map_err(|_| "Malformed heartbeat runtime policy.".to_string())?;
            verify_runtime_policy(&pubkey_b64, &nonce, &dev, "licensed", &policy, now_secs)?;
            store_verified_runtime_policy(policy);
        }
    }
    mark_verified(&key, &dev);
    tauri::async_runtime::spawn(async {
        let _ = flush_pending_licensed_downloads().await;
    });
    Ok(true)
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct PendingDownloadSync {
    key_hash: String,
    count: u32,
}

fn pending_downloads_path() -> PathBuf {
    dirs::data_local_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join(obfstring!("Clip Downloader"))
        .join(obfstring!("pending-downloads.json"))
}

fn hash_license_key(key: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(key.trim().as_bytes());
    hex::encode(hasher.finalize())
}

fn read_pending_at(path: &std::path::Path) -> Option<PendingDownloadSync> {
    let raw = fs::read_to_string(path).ok()?;
    serde_json::from_str::<PendingDownloadSync>(&raw).ok()
}

fn write_pending_at(path: &std::path::Path, state: &PendingDownloadSync) {
    if state.count == 0 {
        let _ = fs::remove_file(path);
        return;
    }
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if let Ok(json) = serde_json::to_string(state) {
        let tmp = path.with_extension(format!("json.{}.tmp", uuid::Uuid::new_v4().simple()));
        if fs::write(&tmp, json).is_ok() {
            if fs::rename(&tmp, path).is_err() {
                let _ = fs::remove_file(&tmp);
            }
        }
    }
}

fn add_pending_at(path: &std::path::Path, key_hash: &str, delta: u32) -> u32 {
    let add = delta.max(1);
    let next_count = match read_pending_at(path) {
        Some(existing) if existing.key_hash == key_hash => existing.count.saturating_add(add),
        _ => add,
    };
    write_pending_at(
        path,
        &PendingDownloadSync {
            key_hash: key_hash.to_string(),
            count: next_count,
        },
    );
    next_count
}

fn subtract_pending_at(path: &std::path::Path, key_hash: &str, confirmed: u32) -> u32 {
    let Some(existing) = read_pending_at(path) else {
        return 0;
    };
    if existing.key_hash != key_hash {
        return 0;
    }
    let remaining = existing.count.saturating_sub(confirmed);
    write_pending_at(
        path,
        &PendingDownloadSync {
            key_hash: key_hash.to_string(),
            count: remaining,
        },
    );
    remaining
}

pub fn clamp_reported_clip_count(raw: u32) -> u32 {
    raw.clamp(1, 50)
}

/// Persists completed licensed clip count immediately so counts survive crashes/offline periods.
pub fn enqueue_licensed_download(clip_count: u32) {
    let Some((key, _dev)) = current_credentials() else {
        return;
    };
    let key_hash = hash_license_key(&key);
    let delta = clip_count.max(1);
    if let Ok(_guard) = PENDING_DOWNLOADS_LOCK.lock() {
        let path = pending_downloads_path();
        let _ = add_pending_at(&path, &key_hash, delta);
    }
}

pub async fn report_licensed_download(clip_count: u32) -> Result<(), String> {
    let Some((key, dev)) = current_credentials() else {
        return Ok(());
    };
    let count = clamp_reported_clip_count(clip_count);
    let endpoint = download_event_endpoint();
    crate::security::assert_allowed_security_url(&endpoint)?;
    let client = crate::security::build_hardened_http_client(12)?;
    let resp = client
        .post(&endpoint)
        .json(&serde_json::json!({
            "key": key.trim(),
            "deviceId": dev,
            "count": count,
        }))
        .send()
        .await
        .map_err(|_| "Could not report licensed clip download.".to_string())?;
    if !resp.status().is_success() {
        return Err(format!(
            "Download count event rejected with status {}.",
            resp.status()
        ));
    }
    Ok(())
}

struct PendingFlushGuard;
impl Drop for PendingFlushGuard {
    fn drop(&mut self) {
        PENDING_FLUSH_IN_FLIGHT.store(false, Ordering::SeqCst);
    }
}

/// Flushes any queued licensed clip downloads to `/api/download-event` with retry backoff.
pub async fn flush_pending_licensed_downloads() -> Result<(), String> {
    let Some((key, _dev)) = current_credentials() else {
        return Ok(());
    };
    if PENDING_FLUSH_IN_FLIGHT
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return Ok(());
    }
    let _guard = PendingFlushGuard;
    let key_hash = hash_license_key(&key);

    for _batch_iter in 0..20 {
        let pending = {
            let Ok(_lock) = PENDING_DOWNLOADS_LOCK.lock() else {
                return Ok(());
            };
            match read_pending_at(&pending_downloads_path()) {
                Some(entry) if entry.key_hash == key_hash && entry.count > 0 => entry.count,
                _ => return Ok(()),
            }
        };

        let batch = clamp_reported_clip_count(pending);
        let mut sent = false;
        let mut last_err = String::new();
        for attempt in 0..3u8 {
            if attempt > 0 {
                let wait_ms = if attempt == 1 { 1_000 } else { 2_500 };
                tokio::time::sleep(Duration::from_millis(wait_ms)).await;
            }
            match report_licensed_download(batch).await {
                Ok(()) => {
                    sent = true;
                    break;
                }
                Err(err) => {
                    // Do not retry permanent 4xx rejections (revoked/expired/device removed)
                    if err.contains("403") || err.contains("400") {
                        return Err(err);
                    }
                    last_err = err;
                }
            }
        }

        if !sent {
            return Err(last_err);
        }

        if let Ok(_lock) = PENDING_DOWNLOADS_LOCK.lock() {
            let remaining = subtract_pending_at(&pending_downloads_path(), &key_hash, batch);
            if remaining == 0 {
                return Ok(());
            }
        }
    }
    Ok(())
}

#[allow(dead_code)]
pub fn record_licensed_download_bg(clip_count: u32) {
    enqueue_licensed_download(clip_count);
    tauri::async_runtime::spawn(async move {
        let _ = flush_pending_licensed_downloads().await;
    });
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
            version: Some(2),
            nonce: nonce.to_string(),
            issued_at,
            remaining_clips: remaining,
            url_hash: None,
            signature: base64::engine::general_purpose::STANDARD.encode(sig.to_bytes()),
        };

        assert!(verify_referral_permit(&pubkey_b64, nonce, &dev, remaining, &permit, issued_at + 10).is_ok());
        assert!(verify_referral_permit(&pubkey_b64, nonce, &dev, remaining + 1, &permit, issued_at + 10).is_err());
        assert!(verify_referral_permit(&pubkey_b64, "0000000000000000", &dev, remaining, &permit, issued_at + 10).is_err());
        assert!(verify_referral_permit(&pubkey_b64, nonce, &"d".repeat(64), remaining, &permit, issued_at + 10).is_err());
        assert!(verify_referral_permit(&pubkey_b64, nonce, &dev, remaining, &permit, issued_at + 400).is_err());

        // v3 URL-bound permit strictly verifies url_hash and tight 90s skew
        let clip_url = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
        let url_hash = hash_download_url(clip_url);
        let v3_msg = canonical_referral_permit_v3_message(nonce, &dev, remaining, &url_hash, issued_at);
        let v3_sig = signing_key.sign(v3_msg.as_bytes());
        let v3_permit = ReferralPermit {
            version: Some(3),
            nonce: nonce.to_string(),
            issued_at,
            remaining_clips: remaining,
            url_hash: Some(url_hash.clone()),
            signature: base64::engine::general_purpose::STANDARD.encode(v3_sig.to_bytes()),
        };
        assert!(verify_referral_permit_v3(&pubkey_b64, nonce, &dev, remaining, &url_hash, &v3_permit, issued_at + 10).is_ok());
        assert!(verify_referral_permit_v3(&pubkey_b64, nonce, &dev, remaining, &hash_download_url("https://example.com/other"), &v3_permit, issued_at + 10).is_err());
        assert!(verify_referral_permit_v3(&pubkey_b64, nonce, &dev, remaining, &url_hash, &v3_permit, issued_at + 95).is_err());

        grant_referral_download_permit(&dev, &url_hash, current_unix_secs());
        // Swapped URL fails and consumes/invalidates the permit
        assert!(take_referral_download_permit("https://example.com/other").is_err());
        grant_referral_download_permit(&dev, &url_hash, current_unix_secs());
        assert!(take_referral_download_permit(clip_url).is_ok());
        // Second take (replay) fails
        assert!(take_referral_download_permit(clip_url).is_err());
    }

    #[test]
    fn download_event_endpoint_and_count_clamping_are_valid() {
        let ep = download_event_endpoint();
        assert!(ep.ends_with("/api/download-event"));
        assert!(crate::security::assert_allowed_security_url(&ep).is_ok());
        assert_eq!(clamp_reported_clip_count(0), 1);
        assert_eq!(clamp_reported_clip_count(1), 1);
        assert_eq!(clamp_reported_clip_count(7), 7);
        assert_eq!(clamp_reported_clip_count(999), 50);

        let dir = std::env::temp_dir().join(format!("clip-pend-{}", uuid::Uuid::new_v4().simple()));
        let queue_path = dir.join("pending-downloads.json");
        let kh = hash_license_key("CD-TEST-KEY");
        assert_eq!(add_pending_at(&queue_path, &kh, 2), 2);
        assert_eq!(add_pending_at(&queue_path, &kh, 3), 5);
        assert_eq!(subtract_pending_at(&queue_path, &kh, 2), 3);
        assert_eq!(subtract_pending_at(&queue_path, &kh, 3), 0);
        assert!(!queue_path.exists());
        let _ = fs::remove_dir_all(&dir);
    }
}
