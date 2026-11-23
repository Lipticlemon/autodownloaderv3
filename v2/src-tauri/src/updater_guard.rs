use base64::Engine;
use ed25519_dalek::{Signature, VerifyingKey};
use obfstr::obfstring;
use serde::{Deserialize, Serialize};
use std::cmp::Ordering;
use std::sync::atomic::{AtomicBool, Ordering as AtomicOrdering};
use std::sync::Mutex;

pub const CURRENT_APP_VERSION: &str = env!("CARGO_PKG_VERSION");

static UPDATE_LOCKOUT_ACTIVE: AtomicBool = AtomicBool::new(false);
static LOCKOUT_INFO: Mutex<Option<MandatoryUpdateInfo>> = Mutex::new(None);
static SIGNED_ENGINE_SHA256: Mutex<Option<String>> = Mutex::new(None);

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MandatoryUpdateInfo {
    pub update_required: bool,
    pub current_version: String,
    pub latest_version: String,
    pub release_notes: String,
    pub download_url: Option<String>,
    pub reason: String,
}

pub fn update_manifest_url() -> String {
    obfstring!("https://autodownloader-r2.digital-world-9896a4.workers.dev/v2/latest.json")
}

pub fn signed_engine_sha256() -> Option<String> {
    SIGNED_ENGINE_SHA256.lock().ok().and_then(|g| g.clone())
}

pub fn canonical_manifest_message(
    version: &str,
    windows_url: &str,
    engine_sha256: &str,
    pub_date: &str,
) -> String {
    let domain = obfstring!("clip-manifest-v1");
    format!(
        "{domain}|{}|{}|{}|{}",
        version.trim(),
        windows_url.trim(),
        engine_sha256.trim().to_ascii_lowercase(),
        pub_date.trim()
    )
}

pub fn verify_manifest_signature(
    pubkey_b64: &str,
    version: &str,
    windows_url: &str,
    engine_sha256: &str,
    pub_date: &str,
    signature_b64: &str,
) -> Result<(), String> {
    let pk_bytes = base64::engine::general_purpose::STANDARD
        .decode(pubkey_b64.trim())
        .map_err(|_| "Invalid embedded verification key.".to_string())?;
    let pk_arr: [u8; 32] = pk_bytes
        .try_into()
        .map_err(|_| "Invalid embedded verification key length.".to_string())?;
    let verifying_key = VerifyingKey::from_bytes(&pk_arr)
        .map_err(|_| "Malformed embedded verification key.".to_string())?;

    let sig_bytes = base64::engine::general_purpose::STANDARD
        .decode(signature_b64.trim())
        .map_err(|_| "Invalid update manifest signature encoding.".to_string())?;
    let sig_arr: [u8; 64] = sig_bytes
        .try_into()
        .map_err(|_| "Invalid update manifest signature length.".to_string())?;
    let signature = Signature::from_bytes(&sig_arr);

    let msg = canonical_manifest_message(version, windows_url, engine_sha256, pub_date);
    verifying_key
        .verify_strict(msg.as_bytes(), &signature)
        .map_err(|_| "Update manifest signature verification failed (possible spoofing).".to_string())
}

pub fn parse_semver(raw: &str) -> Option<(u64, u64, u64)> {
    let trimmed = raw
        .trim()
        .trim_start_matches('v')
        .trim_start_matches('V')
        .split('-')
        .next()
        .unwrap_or("")
        .split('+')
        .next()
        .unwrap_or("");
    let parts: Vec<&str> = trimmed.split('.').collect();
    if parts.len() < 2 || parts.len() > 3 {
        return None;
    }
    let major = parts[0].parse::<u64>().ok()?;
    let minor = parts[1].parse::<u64>().ok()?;
    let patch = if parts.len() == 3 {
        parts[2].parse::<u64>().ok()?
    } else {
        0
    };
    Some((major, minor, patch))
}

pub fn compare_semver(a: &str, b: &str) -> Option<Ordering> {
    Some(parse_semver(a)?.cmp(&parse_semver(b)?))
}

pub fn evaluate_manifest_version(
    current_version: &str,
    latest_version: &str,
    release_notes: String,
    download_url: Option<String>,
) -> MandatoryUpdateInfo {
    let outdated = matches!(
        compare_semver(current_version, latest_version),
        Some(Ordering::Less)
    );
    let safe_url = download_url.filter(|u| u.starts_with("https://"));
    MandatoryUpdateInfo {
        update_required: outdated,
        current_version: current_version.to_string(),
        latest_version: latest_version.to_string(),
        release_notes,
        download_url: safe_url,
        reason: if outdated {
            format!(
                "Version {current_version} is outdated and disabled for security. Update to v{latest_version} to continue."
            )
        } else {
            "You are running the latest version.".to_string()
        },
    }
}

pub fn trigger_lockout(info: MandatoryUpdateInfo) {
    if !info.update_required {
        return;
    }
    UPDATE_LOCKOUT_ACTIVE.store(true, AtomicOrdering::SeqCst);
    if let Ok(mut guard) = LOCKOUT_INFO.lock() {
        *guard = Some(info);
    }
    // Hard security lockout: clear active download permits so outdated binaries cannot run
    crate::license::invalidate_session_for_update();
}

pub fn current_lockout() -> Option<MandatoryUpdateInfo> {
    if !UPDATE_LOCKOUT_ACTIVE.load(AtomicOrdering::SeqCst) {
        return None;
    }
    LOCKOUT_INFO.lock().ok().and_then(|g| g.clone())
}

pub fn is_locked() -> bool {
    UPDATE_LOCKOUT_ACTIVE.load(AtomicOrdering::SeqCst)
}

pub fn ensure_not_locked() -> Result<(), String> {
    if is_locked() {
        let msg = current_lockout()
            .map(|i| i.reason)
            .unwrap_or_else(|| {
                format!("Version {CURRENT_APP_VERSION} is outdated and locked for security. Please update to continue.")
            });
        return Err(format!("SECURITY_LOCKOUT: {msg}"));
    }
    Ok(())
}

pub async fn check_mandatory_update() -> Result<MandatoryUpdateInfo, String> {
    if let Some(existing) = current_lockout() {
        return Ok(existing);
    }

    let endpoint = update_manifest_url();
    crate::security::assert_allowed_security_url(&endpoint)?;
    let client = crate::security::build_hardened_http_client(10)?;

    let resp = client
        .get(&endpoint)
        .header("cache-control", "no-cache")
        .send()
        .await
        .map_err(|_| "Could not check update server. Check your internet connection.".to_string())?;

    if !resp.status().is_success() {
        return Err(format!("Update check failed (HTTP {}).", resp.status().as_u16()));
    }

    let body: serde_json::Value = resp
        .json()
        .await
        .map_err(|_| "Invalid update manifest format.".to_string())?;

    let latest = body
        .get("version")
        .and_then(|v| v.as_str())
        .unwrap_or(CURRENT_APP_VERSION)
        .trim()
        .to_string();

    let notes = body
        .get("notes")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();

    let pub_date = body
        .get("pub_date")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();

    let download_url = body
        .get("platforms")
        .and_then(|p| p.get("windows-x86_64"))
        .and_then(|w| w.get("url"))
        .and_then(|u| u.as_str())
        .or_else(|| body.get("url").and_then(|u| u.as_str()))
        .map(|s| s.to_string());

    let manifest_engine_sha = body
        .get("engineSha256")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit()));

    let manifest_sig = body
        .get("manifestSignature")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty());

    // Verify Ed25519 manifest signature whenever present (and always reject tampered signatures)
    if let Some(sig) = manifest_sig {
        let pubkey_b64 = crate::security::unseal_ed25519_pubkey_b64().ok_or_else(|| {
            "Embedded verification key is missing; cannot verify update manifest.".to_string()
        })?;
        verify_manifest_signature(
            &pubkey_b64,
            &latest,
            download_url.as_deref().unwrap_or(""),
            manifest_engine_sha.as_deref().unwrap_or(""),
            &pub_date,
            sig,
        )?;
        if let Some(ref eng_sha) = manifest_engine_sha {
            if let Ok(mut slot) = SIGNED_ENGINE_SHA256.lock() {
                *slot = Some(eng_sha.clone());
            }
        }
    }

    let info = evaluate_manifest_version(CURRENT_APP_VERSION, &latest, notes, download_url);
    if info.update_required {
        trigger_lockout(info.clone());
    }
    Ok(info)
}

#[cfg(test)]
mod tests {
    use super::*;
    use ed25519_dalek::{Signer, SigningKey};

    #[test]
    fn compares_semver_and_flags_outdated_versions() {
        assert_eq!(compare_semver("2.0.1", "2.0.2"), Some(Ordering::Less));
        assert_eq!(compare_semver("2.0.1", "2.0.1"), Some(Ordering::Equal));
        assert_eq!(compare_semver("2.1.0", "2.0.9"), Some(Ordering::Greater));
        assert_eq!(compare_semver("v2.0.1", "2.2.0"), Some(Ordering::Less));

        let outdated = evaluate_manifest_version(
            "2.0.1",
            "2.1.0",
            "Security patch".into(),
            Some("https://example.com/setup.exe".into()),
        );
        assert!(outdated.update_required);
        assert!(outdated.reason.contains("outdated"));

        let current = evaluate_manifest_version("2.1.0", "2.1.0", String::new(), None);
        assert!(!current.update_required);
    }

    #[test]
    fn verifies_signed_update_manifest_and_rejects_spoofing() {
        let signing_key = SigningKey::from_bytes(&[9u8; 32]);
        let pubkey_b64 = base64::engine::general_purpose::STANDARD
            .encode(signing_key.verifying_key().to_bytes());
        let ver = "2.2.0";
        let url = "https://autodownloader-r2.digital-world-9896a4.workers.dev/v2/packages/setup.exe";
        let eng = "a".repeat(64);
        let pub_date = "2026-11-23T12:00:00Z";
        let msg = canonical_manifest_message(ver, url, &eng, pub_date);
        let sig = signing_key.sign(msg.as_bytes());
        let sig_b64 = base64::engine::general_purpose::STANDARD.encode(sig.to_bytes());

        assert!(verify_manifest_signature(&pubkey_b64, ver, url, &eng, pub_date, &sig_b64).is_ok());
        // Downgraded version spoofing fails
        assert!(verify_manifest_signature(&pubkey_b64, "2.0.1", url, &eng, pub_date, &sig_b64).is_err());
        // Swapped installer URL fails
        assert!(verify_manifest_signature(&pubkey_b64, ver, "https://evil.example/a.exe", &eng, pub_date, &sig_b64).is_err());
        // Swapped engine hash fails
        assert!(verify_manifest_signature(&pubkey_b64, ver, url, &"b".repeat(64), pub_date, &sig_b64).is_err());
    }
}
