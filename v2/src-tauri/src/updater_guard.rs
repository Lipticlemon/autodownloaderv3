use base64::Engine;
use ed25519_dalek::{Signature, VerifyingKey};
use obfstr::obfstring;
use serde::{Deserialize, Serialize};
use std::cmp::Ordering;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering as AtomicOrdering};
use std::sync::Mutex;

pub const CURRENT_APP_VERSION: &str = env!("CARGO_PKG_VERSION");

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCleanupReport {
    pub files_removed: u32,
    pub bytes_freed: u64,
}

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

fn dir_size_bytes(path: &Path) -> u64 {
    if path.is_file() {
        return fs::metadata(path).map(|m| m.len()).unwrap_or(0);
    }
    let mut total = 0u64;
    if let Ok(entries) = fs::read_dir(path) {
        for entry in entries.flatten() {
            total = total.saturating_add(dir_size_bytes(&entry.path()));
        }
    }
    total
}

fn remove_path_tracked(path: &Path, report: &mut UpdateCleanupReport) {
    if !path.exists() {
        return;
    }
    let size = dir_size_bytes(path);
    let ok = if path.is_dir() {
        fs::remove_dir_all(path).is_ok()
    } else {
        fs::remove_file(path).is_ok()
    };
    if ok {
        report.files_removed = report.files_removed.saturating_add(1);
        report.bytes_freed = report.bytes_freed.saturating_add(size);
    }
}

fn is_stale_updater_temp_entry(name_lower: &str) -> bool {
    let is_clip_pkg = (name_lower.contains("clip-downloader") || name_lower.contains("clip downloader"))
        && (name_lower.ends_with(".exe")
            || name_lower.ends_with(".sig")
            || name_lower.ends_with(".zip")
            || name_lower.ends_with(".tmp")
            || name_lower.ends_with(".old")
            || name_lower.contains("setup")
            || name_lower.contains("update"));
    let is_tauri_updater = name_lower.starts_with("tauri-updater")
        || name_lower.starts_with("updater-")
        || name_lower.ends_with(".nsis.zip")
        || name_lower.ends_with(".msi.zip");
    is_clip_pkg || is_tauri_updater
}

fn is_stale_app_data_file(name_lower: &str) -> bool {
    if matches!(
        name_lower,
        "settings.json" | "library.json" | "license.dat" | "pending-downloads.json" | "installed-version.txt"
    ) {
        return false;
    }
    name_lower.ends_with(".tmp")
        || name_lower.ends_with(".old")
        || name_lower.ends_with(".bak")
        || name_lower.ends_with(".clip-reserve")
        || name_lower.ends_with(".sig")
        || name_lower.ends_with(".nsis.zip")
        || (name_lower.ends_with(".exe") && (name_lower.contains("setup") || name_lower.contains("update")))
}

fn is_stale_download_folder_temp(name_lower: &str) -> bool {
    name_lower.starts_with(".clip-trim-")
        || name_lower.starts_with(".clip-backup-")
        || name_lower.ends_with(".clip-lock")
        || name_lower.ends_with(".part")
        || name_lower.ends_with(".ytdl")
}

fn cleanup_old_update_files_in(
    app_data_dir: &Path,
    legacy_data_dir: Option<&Path>,
    temp_dir: &Path,
    exe_dir: Option<&Path>,
    download_folders: &[PathBuf],
    has_encrypted_vault: bool,
) -> UpdateCleanupReport {
    let mut report = UpdateCleanupReport::default();

    let ver_marker = app_data_dir.join("installed-version.txt");
    let previous_version = fs::read_to_string(&ver_marker)
        .ok()
        .map(|s| s.trim().to_string())
        .unwrap_or_default();
    let version_changed = !previous_version.is_empty() && previous_version != CURRENT_APP_VERSION;

    // 1. Clean stale temp/backup/installer artifacts inside app data directory
    if let Ok(entries) = fs::read_dir(app_data_dir) {
        for entry in entries.flatten() {
            let p = entry.path();
            if let Some(name) = p.file_name().and_then(|n| n.to_str()) {
                let lower = name.to_ascii_lowercase();
                if p.is_file() && is_stale_app_data_file(&lower) {
                    remove_path_tracked(&p, &mut report);
                } else if p.is_dir()
                    && (lower == "updates"
                        || lower == "update-cache"
                        || lower == "old-runtime"
                        || (has_encrypted_vault && lower == "runtime"))
                {
                    remove_path_tracked(&p, &mut report);
                }
            }
        }
    }

    // 2. Clean stale update packages & updater folders in OS temp directory
    if let Ok(entries) = fs::read_dir(temp_dir) {
        for entry in entries.flatten() {
            let p = entry.path();
            if let Some(name) = p.file_name().and_then(|n| n.to_str()) {
                let lower = name.to_ascii_lowercase();
                if is_stale_updater_temp_entry(&lower) {
                    remove_path_tracked(&p, &mut report);
                }
            }
        }
    }

    // 3. Clean stale .old / .bak / previous installer packages & legacy unencrypted runtime next to exe
    if let Some(dir) = exe_dir {
        if has_encrypted_vault {
            let old_runtime = dir.join("runtime");
            if old_runtime.is_dir() {
                remove_path_tracked(&old_runtime, &mut report);
            }
        }
        if let Ok(entries) = fs::read_dir(dir) {
            for entry in entries.flatten() {
                let p = entry.path();
                if !p.is_file() {
                    continue;
                }
                if let Some(name) = p.file_name().and_then(|n| n.to_str()) {
                    let lower = name.to_ascii_lowercase();
                    if lower.ends_with(".old")
                        || lower.ends_with(".bak")
                        || lower.ends_with(".tmp")
                        || lower.ends_with(".sig")
                        || (lower.ends_with(".exe") && lower.contains("setup"))
                    {
                        remove_path_tracked(&p, &mut report);
                    }
                }
            }
        }
    }

    // 4. Clean duplicated legacy v1 runtime binaries once the encrypted core vault is present
    if let Some(legacy) = legacy_data_dir {
        if legacy != app_data_dir && legacy.is_dir() {
            if has_encrypted_vault {
                let legacy_runtime = legacy.join("runtime");
                if legacy_runtime.is_dir() {
                    remove_path_tracked(&legacy_runtime, &mut report);
                }
            }
            if let Ok(entries) = fs::read_dir(legacy) {
                for entry in entries.flatten() {
                    let p = entry.path();
                    if let Some(name) = p.file_name().and_then(|n| n.to_str()) {
                        let lower = name.to_ascii_lowercase();
                        if p.is_file() && is_stale_app_data_file(&lower) {
                            remove_path_tracked(&p, &mut report);
                        }
                    }
                }
            }
        }
    }

    // 5. Clean orphaned temp/trim/lock files inside configured download folders (never user videos)
    for folder in download_folders {
        if !folder.is_dir() {
            continue;
        }
        if let Ok(entries) = fs::read_dir(folder) {
            for entry in entries.flatten() {
                let p = entry.path();
                if !p.is_file() {
                    continue;
                }
                if let Some(name) = p.file_name().and_then(|n| n.to_str()) {
                    let lower = name.to_ascii_lowercase();
                    if is_stale_download_folder_temp(&lower) {
                        remove_path_tracked(&p, &mut report);
                    }
                }
            }
        }
    }

    // 6. On version upgrade, also clear stale versioned installer caches under app_data_dir
    if version_changed {
        let _ = fs::remove_dir_all(app_data_dir.join("EBWebView").join("Default").join("Code Cache"));
    }

    // Record current installed version so post-update upgrades are tracked
    let _ = fs::create_dir_all(app_data_dir);
    let _ = fs::write(&ver_marker, CURRENT_APP_VERSION);

    report
}

/// Removes stale update packages, temporary installer caches, `.old`/`.bak` files,
/// orphaned temp/trim files, and old unencrypted runtime binaries whenever an update arrives.
pub fn cleanup_old_update_files() -> UpdateCleanupReport {
    let local_app_data = dirs::data_local_dir().unwrap_or_else(|| PathBuf::from("."));
    let app_data_dir = local_app_data.join("Clip Downloader");
    let legacy_data_dir = local_app_data.join("ClipDownloader");
    let temp_dir = std::env::temp_dir();
    let exe_dir = std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|d| d.to_path_buf()));

    let current_settings = crate::settings::load_or_migrate(&crate::settings::settings_path());
    let mut download_folders: Vec<PathBuf> = current_settings
        .folder_slots
        .iter()
        .map(|s| s.path.trim())
        .filter(|p| !p.is_empty())
        .map(PathBuf::from)
        .collect();
    if !current_settings.download_folder.trim().is_empty() {
        let main_dir = PathBuf::from(current_settings.download_folder.trim());
        if !download_folders.iter().any(|d| d == &main_dir) {
            download_folders.push(main_dir);
        }
    }

    let has_encrypted_vault = crate::vault::has_encrypted_core_vault();

    cleanup_old_update_files_in(
        &app_data_dir,
        Some(&legacy_data_dir),
        &temp_dir,
        exe_dir.as_deref(),
        &download_folders,
        has_encrypted_vault,
    )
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

    #[test]
    fn cleanup_removes_old_update_artifacts_and_preserves_user_data() {
        let root = std::env::temp_dir().join(format!("clip-cleanup-{}", uuid::Uuid::new_v4().simple()));
        let app_dir = root.join("Clip Downloader");
        let legacy_dir = root.join("ClipDownloader");
        let temp_dir = root.join("Temp");
        let exe_dir = root.join("Install");
        fs::create_dir_all(legacy_dir.join("runtime")).unwrap();
        fs::create_dir_all(&app_dir).unwrap();
        fs::create_dir_all(&temp_dir).unwrap();
        fs::create_dir_all(&exe_dir).unwrap();

        // Files that MUST be kept
        fs::write(app_dir.join("settings.json"), b"{}").unwrap();
        fs::write(app_dir.join("library.json"), b"[]").unwrap();
        fs::write(app_dir.join("license.dat"), b"secret").unwrap();
        fs::write(temp_dir.join("unrelated-user-file.txt"), b"keep").unwrap();

        // Stale update files & legacy unencrypted runtime that MUST be deleted
        fs::create_dir_all(app_dir.join("runtime")).unwrap();
        fs::write(app_dir.join("runtime").join("clip-engine.exe"), vec![0u8; 4096]).unwrap();
        fs::write(app_dir.join("settings.json.abc.tmp"), b"stale-tmp").unwrap();
        fs::write(app_dir.join("Clip-Downloader_2.0.0_x64-setup.exe"), vec![0u8; 2048]).unwrap();
        fs::write(temp_dir.join("Clip-Downloader_2.0.9_x64-setup.exe"), vec![0u8; 4096]).unwrap();
        fs::write(exe_dir.join("clip-downloader.exe.old"), vec![0u8; 1024]).unwrap();
        fs::write(legacy_dir.join("runtime").join("clip-engine.exe"), vec![0u8; 8192]).unwrap();

        let dl_dir = root.join("Downloads");
        fs::create_dir_all(&dl_dir).unwrap();
        fs::write(dl_dir.join("My Saved Clip.mp4"), vec![1u8; 2048]).unwrap();
        fs::write(dl_dir.join(".clip-trim-1234.mp4"), vec![0u8; 1024]).unwrap();
        fs::write(app_dir.join("installed-version.txt"), b"2.1.0").unwrap();

        let report = cleanup_old_update_files_in(
            &app_dir,
            Some(&legacy_dir),
            &temp_dir,
            Some(&exe_dir),
            &[dl_dir.clone()],
            true,
        );
        assert!(report.files_removed >= 7);
        assert!(report.bytes_freed >= 20_000);

        // User data preserved
        assert!(app_dir.join("settings.json").is_file());
        assert!(app_dir.join("library.json").is_file());
        assert!(app_dir.join("license.dat").is_file());
        assert!(temp_dir.join("unrelated-user-file.txt").is_file());
        assert!(dl_dir.join("My Saved Clip.mp4").is_file());

        // Old files, stale trim temp, and unencrypted runtime removed
        assert!(!app_dir.join("runtime").exists());
        assert!(!app_dir.join("settings.json.abc.tmp").exists());
        assert!(!app_dir.join("Clip-Downloader_2.0.0_x64-setup.exe").exists());
        assert!(!temp_dir.join("Clip-Downloader_2.0.9_x64-setup.exe").exists());
        assert!(!exe_dir.join("clip-downloader.exe.old").exists());
        assert!(!legacy_dir.join("runtime").exists());
        assert!(!dl_dir.join(".clip-trim-1234.mp4").exists());
        assert_eq!(
            fs::read_to_string(app_dir.join("installed-version.txt")).unwrap(),
            CURRENT_APP_VERSION
        );

        let _ = fs::remove_dir_all(&root);
    }
}
