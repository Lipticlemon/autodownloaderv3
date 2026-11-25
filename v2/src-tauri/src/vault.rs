use aes_gcm::{
    aead::{Aead, KeyInit, Payload},
    Aes256Gcm, Nonce,
};
use flate2::read::ZlibDecoder;
use hmac::{Hmac, Mac};
use obfstr::obfstring;
use serde::Serialize;
use sha2::Sha256;
use std::fs::{self, OpenOptions};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager};

pub const VAULT_MAGIC: &[u8; 4] = b"CDV1";
pub const BUNDLE_MAGIC: &[u8; 4] = b"CDB1";
pub const VAULT_FLAG_ZLIB: u8 = 0x01;
pub const KIND_MEDIA_CORE: u8 = 1;
pub const KIND_AV_MUX: u8 = 2;
pub const KIND_AV_PROBE: u8 = 3;
pub const KIND_AV_SUITE: u8 = 4;

const MAX_INFLATED_VAULT_BYTES: u64 = 512 * 1024 * 1024;
const EPHEMERAL_CORE_PREFIX: &str = ".cd-rt-";
const EPHEMERAL_AV_PREFIX: &str = ".cd-av-";

type HmacSha256 = Hmac<Sha256>;

static SESSION_AV_DIR: Mutex<Option<PathBuf>> = Mutex::new(None);
static ACTIVE_EPHEMERAL_DIRS: Mutex<Vec<PathBuf>> = Mutex::new(Vec::new());

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AvTool {
    Ffmpeg,
    Ffprobe,
}

#[derive(Debug, Clone, Serialize)]
pub struct CoreJobPayload {
    pub url: String,
    pub folder: String,
    pub template: String,
    pub audio_only: bool,
    pub allow_playlist: bool,
    pub format_selector: String,
    pub max_fragments: u32,
    pub max_downloads: Option<u32>,
    pub playlist_items: Option<String>,
    pub trim_start: Option<u32>,
    pub trim_end: Option<u32>,
    pub ffmpeg_dir: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
struct SignedCoreEnvelope {
    v: u8,
    ts: u64,
    nonce: String,
    ppid: u32,
    payload_json: String,
    mac: String,
}

/// Decrypts an authenticated AES-256-GCM `.pak` vault blob, validates header & kind,
/// and transparently inflates zlib-compressed payloads (`VAULT_FLAG_ZLIB`).
pub fn decrypt_vault_bytes(
    vault_key: &[u8; 32],
    blob: &[u8],
    expected_kind: u8,
) -> Result<Vec<u8>, String> {
    if blob.len() < 8 + 12 + 16 {
        return Err("Encrypted media core package is corrupted or truncated.".into());
    }
    let header = &blob[..8];
    if &header[..4] != VAULT_MAGIC || header[4] != expected_kind {
        return Err("Encrypted media core package header mismatch.".into());
    }
    let flags = header[5];
    if flags != 0 && flags != VAULT_FLAG_ZLIB {
        return Err("Encrypted media core package uses unsupported format flags.".into());
    }
    let nonce = Nonce::from_slice(&blob[8..20]);
    let ciphertext = &blob[20..];

    let cipher = Aes256Gcm::new_from_slice(vault_key)
        .map_err(|_| "Could not initialize vault cipher.".to_string())?;
    let mut payload = cipher
        .decrypt(
            nonce,
            Payload {
                msg: ciphertext,
                aad: header,
            },
        )
        .map_err(|_| {
            "Encrypted media core failed authentication check. Reinstall Clip Downloader.".to_string()
        })?;

    if (flags & VAULT_FLAG_ZLIB) != 0 {
        let mut inflated = Vec::new();
        {
            let mut decoder = ZlibDecoder::new(payload.as_slice()).take(MAX_INFLATED_VAULT_BYTES + 1);
            decoder
                .read_to_end(&mut inflated)
                .map_err(|_| "Could not decompress encrypted media core package.".to_string())?;
        }
        for b in &mut payload {
            *b = 0;
        }
        if inflated.len() as u64 > MAX_INFLATED_VAULT_BYTES {
            return Err("Encrypted media core package exceeds maximum size.".into());
        }
        return Ok(inflated);
    }

    Ok(payload)
}

fn is_safe_bundle_entry_name(name: &str) -> bool {
    if name.is_empty() || name.len() > 128 || name == "." || name == ".." {
        return false;
    }
    if name.contains('/') || name.contains('\\') || name.contains("..") || name.contains('\0') {
        return false;
    }
    if !name
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'_' | b'+'))
    {
        return false;
    }
    let lower = name.to_ascii_lowercase();
    lower.ends_with(".exe") || lower.ends_with(".dll")
}

/// Unpacks a decrypted `CDB1` AV suite bundle into `(filename, bytes)` pairs with strict path validation.
pub fn unpack_av_suite_bundle(bundle: &[u8]) -> Result<Vec<(String, Vec<u8>)>, String> {
    if bundle.len() < 8 || &bundle[..4] != BUNDLE_MAGIC {
        return Err("Encrypted AV suite bundle header is invalid.".into());
    }
    let count = u32::from_le_bytes([bundle[4], bundle[5], bundle[6], bundle[7]]) as usize;
    if count == 0 || count > 128 {
        return Err("Encrypted AV suite bundle entry count is invalid.".into());
    }
    let mut offset = 8usize;
    let mut entries = Vec::with_capacity(count);
    for _ in 0..count {
        if offset + 2 > bundle.len() {
            return Err("Encrypted AV suite bundle is truncated.".into());
        }
        let name_len = u16::from_le_bytes([bundle[offset], bundle[offset + 1]]) as usize;
        offset += 2;
        let header_end = offset
            .checked_add(name_len)
            .and_then(|v| v.checked_add(8))
            .ok_or_else(|| "Encrypted AV suite entry header overflow.".to_string())?;
        if header_end > bundle.len() {
            return Err("Encrypted AV suite entry header is truncated.".into());
        }
        let name = std::str::from_utf8(&bundle[offset..offset + name_len])
            .map_err(|_| "Encrypted AV suite entry name is invalid UTF-8.".to_string())?
            .to_string();
        if !is_safe_bundle_entry_name(&name) {
            return Err("Encrypted AV suite entry name failed safety validation.".into());
        }
        offset += name_len;
        let data_len_u64 = u64::from_le_bytes([
            bundle[offset],
            bundle[offset + 1],
            bundle[offset + 2],
            bundle[offset + 3],
            bundle[offset + 4],
            bundle[offset + 5],
            bundle[offset + 6],
            bundle[offset + 7],
        ]);
        let data_len = usize::try_from(data_len_u64)
            .map_err(|_| "Encrypted AV suite entry payload size is invalid.".to_string())?;
        offset += 8;
        let data_end = offset
            .checked_add(data_len)
            .ok_or_else(|| "Encrypted AV suite entry payload overflow.".to_string())?;
        if data_end > bundle.len() {
            return Err("Encrypted AV suite entry payload is truncated.".into());
        }
        entries.push((name, bundle[offset..data_end].to_vec()));
        offset = data_end;
    }
    if offset != bundle.len() {
        return Err("Encrypted AV suite bundle has unexpected trailing bytes.".into());
    }
    Ok(entries)
}

#[cfg(test)]
pub fn encrypt_vault_bytes(
    vault_key: &[u8; 32],
    kind: u8,
    plaintext: &[u8],
    nonce_bytes: &[u8; 12],
) -> Result<Vec<u8>, String> {
    encrypt_vault_bytes_with_flags(vault_key, kind, 0, plaintext, nonce_bytes)
}

#[cfg(test)]
pub fn encrypt_vault_bytes_with_flags(
    vault_key: &[u8; 32],
    kind: u8,
    flags: u8,
    plaintext: &[u8],
    nonce_bytes: &[u8; 12],
) -> Result<Vec<u8>, String> {
    let payload: Vec<u8> = if (flags & VAULT_FLAG_ZLIB) != 0 {
        let mut encoder = flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::best());
        encoder
            .write_all(plaintext)
            .map_err(|_| "Zlib compression failed.".to_string())?;
        encoder
            .finish()
            .map_err(|_| "Zlib compression finish failed.".to_string())?
    } else {
        plaintext.to_vec()
    };
    let header = [
        VAULT_MAGIC[0],
        VAULT_MAGIC[1],
        VAULT_MAGIC[2],
        VAULT_MAGIC[3],
        kind,
        flags,
        0,
        0,
    ];
    let cipher = Aes256Gcm::new_from_slice(vault_key)
        .map_err(|_| "Could not initialize vault cipher.".to_string())?;
    let nonce = Nonce::from_slice(nonce_bytes);
    let ciphertext = cipher
        .encrypt(
            nonce,
            Payload {
                msg: payload.as_slice(),
                aad: &header,
            },
        )
        .map_err(|_| "Vault encryption failed.".to_string())?;
    let mut out = Vec::with_capacity(8 + 12 + ciphertext.len());
    out.extend_from_slice(&header);
    out.extend_from_slice(nonce_bytes);
    out.extend_from_slice(&ciphertext);
    Ok(out)
}

/// Builds the HMAC-SHA256 authenticated JSON envelope sent over stdin to the locked Media Core worker.
pub fn build_signed_job_envelope(payload: &CoreJobPayload) -> Result<String, String> {
    let key = crate::security::unseal_handshake_key_bytes()
        .ok_or_else(|| "Media core handshake key failed integrity check.".to_string())?;
    build_signed_job_envelope_with_key(payload, &key, std::process::id())
}

pub fn build_signed_job_envelope_with_key(
    payload: &CoreJobPayload,
    handshake_key: &[u8; 32],
    ppid: u32,
) -> Result<String, String> {
    let payload_json =
        serde_json::to_string(payload).map_err(|e| format!("Could not serialize job payload: {e}"))?;
    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let nonce = format!(
        "{}{}",
        uuid::Uuid::new_v4().simple(),
        uuid::Uuid::new_v4().simple()
    );
    let canonical = format!("cd-core-ipc-v1|1|{ts}|{nonce}|{ppid}|{payload_json}");

    let mut mac = <HmacSha256 as Mac>::new_from_slice(handshake_key)
        .map_err(|_| "Could not initialize IPC authenticator.".to_string())?;
    mac.update(canonical.as_bytes());
    let mac_hex = hex::encode(mac.finalize().into_bytes());

    let env = SignedCoreEnvelope {
        v: 1,
        ts,
        nonce,
        ppid,
        payload_json,
        mac: mac_hex,
    };
    serde_json::to_string(&env).map_err(|e| format!("Could not serialize IPC envelope: {e}"))
}

fn mark_hidden_system(path: &Path) {
    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        use windows_sys::Win32::Storage::FileSystem::{
            SetFileAttributesW, FILE_ATTRIBUTE_HIDDEN, FILE_ATTRIBUTE_SYSTEM,
        };
        let mut wide: Vec<u16> = path.as_os_str().encode_wide().collect();
        wide.push(0);
        unsafe {
            let _ = SetFileAttributesW(wide.as_ptr(), FILE_ATTRIBUTE_HIDDEN | FILE_ATTRIBUTE_SYSTEM);
        }
    }
    #[cfg(not(windows))]
    {
        let _ = path;
    }
}

fn schedule_delete_on_reboot(path: &Path) {
    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        use std::ptr;
        use windows_sys::Win32::Storage::FileSystem::{MoveFileExW, MOVEFILE_DELAY_UNTIL_REBOOT};
        let mut wide: Vec<u16> = path.as_os_str().encode_wide().collect();
        wide.push(0);
        unsafe {
            let _ = MoveFileExW(wide.as_ptr(), ptr::null(), MOVEFILE_DELAY_UNTIL_REBOOT);
        }
    }
    #[cfg(not(windows))]
    {
        let _ = path;
    }
}

fn secure_remove_dir(dir: &Path) {
    if !dir.exists() {
        return;
    }
    for attempt in 0..5u8 {
        if attempt > 0 {
            std::thread::sleep(Duration::from_millis(80));
        }
        if fs::remove_dir_all(dir).is_ok() {
            return;
        }
    }
    // If any handle lingered briefly on Windows, schedule cleanup of remaining files on reboot
    if let Ok(entries) = fs::read_dir(dir) {
        for entry in entries.flatten() {
            let p = entry.path();
            if p.is_file() {
                if fs::remove_file(&p).is_err() {
                    schedule_delete_on_reboot(&p);
                }
            } else if p.is_dir() && fs::remove_dir_all(&p).is_err() {
                schedule_delete_on_reboot(&p);
            }
        }
    }
    if fs::remove_dir_all(dir).is_err() {
        schedule_delete_on_reboot(dir);
    }
}

fn register_ephemeral_dir(dir: &Path) {
    if let Ok(mut list) = ACTIVE_EPHEMERAL_DIRS.lock() {
        list.push(dir.to_path_buf());
    }
}

fn unregister_ephemeral_dir(dir: &Path) {
    if let Ok(mut list) = ACTIVE_EPHEMERAL_DIRS.lock() {
        list.retain(|p| p != dir);
    }
}

fn vault_asset_candidates(app: Option<&AppHandle>, pak_name: &str) -> Vec<PathBuf> {
    let mut candidates = Vec::new();
    let core_dir = obfstring!("core");
    let resources_dir = obfstring!("resources");

    if let Some(handle) = app {
        if let Ok(res_dir) = handle.path().resource_dir() {
            candidates.push(res_dir.join(&core_dir).join(pak_name));
            candidates.push(res_dir.join(&resources_dir).join(&core_dir).join(pak_name));
            candidates.push(res_dir.join(pak_name));
        }
    }

    if let Ok(exe_path) = std::env::current_exe() {
        if let Some(exe_dir) = exe_path.parent() {
            candidates.push(exe_dir.join(&core_dir).join(pak_name));
            candidates.push(exe_dir.join(&resources_dir).join(&core_dir).join(pak_name));
            candidates.push(exe_dir.join(pak_name));
        }
    }

    let local_app_data = dirs::data_local_dir().unwrap_or_else(|| PathBuf::from("."));
    candidates.push(
        local_app_data
            .join(obfstring!("Clip Downloader"))
            .join(&core_dir)
            .join(pak_name),
    );

    candidates
}

pub fn resolve_vault_pak(app: Option<&AppHandle>, pak_name: &str) -> Option<PathBuf> {
    vault_asset_candidates(app, pak_name)
        .into_iter()
        .find(|p| p.is_file())
}

pub fn has_encrypted_core_vault() -> bool {
    let pak_name = obfstring!("media-core.pak");
    resolve_vault_pak(None, &pak_name).is_some()
}

/// RAII guard for a per-job decrypted Media Core executable in a hidden ephemeral workspace.
/// Immediately deletes the decrypted executable and private temp folder when dropped.
pub struct MaterializedEngineGuard {
    pub exe_path: PathBuf,
    pub work_dir: PathBuf,
    pub private_temp_dir: PathBuf,
}

impl Drop for MaterializedEngineGuard {
    fn drop(&mut self) {
        if self.exe_path.is_file() {
            let _ = fs::remove_file(&self.exe_path);
        }
        secure_remove_dir(&self.work_dir);
        unregister_ephemeral_dir(&self.work_dir);
    }
}

fn write_hidden_executable(dest: &Path, bytes: &[u8]) -> Result<(), String> {
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(dest)
        .map_err(|e| format!("Could not initialize media core runtime file: {e}"))?;
    file.write_all(bytes)
        .map_err(|e| format!("Could not write media core runtime file: {e}"))?;
    file.sync_all().ok();
    drop(file);

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(dest, fs::Permissions::from_mode(0o700));
    }

    mark_hidden_system(dest);
    Ok(())
}

/// Verifies `core/media-core.pak` integrity, decrypts it with AES-256-GCM into a hidden
/// ephemeral workspace, and returns an RAII guard that automatically wipes it on job end.
pub fn materialize_engine_for_job(
    app: Option<&AppHandle>,
    expected_signed_sha256: Option<&str>,
) -> Result<MaterializedEngineGuard, String> {
    let pak_name = obfstring!("media-core.pak");
    let pak_path = resolve_vault_pak(app, &pak_name).ok_or_else(|| {
        "The encrypted media core package was not found. Reinstall Clip Downloader to restore it."
            .to_string()
    })?;

    crate::security::verify_engine_binary(&pak_path, expected_signed_sha256)?;

    let vault_key = crate::security::unseal_vault_key_bytes()
        .ok_or_else(|| "Media core decryption key failed integrity check.".to_string())?;

    let encrypted = fs::read(&pak_path)
        .map_err(|_| "Could not read encrypted media core package.".to_string())?;
    let mut plaintext = decrypt_vault_bytes(&vault_key, &encrypted, KIND_MEDIA_CORE)?;

    let work_dir = std::env::temp_dir().join(format!(
        "{EPHEMERAL_CORE_PREFIX}{}",
        uuid::Uuid::new_v4().simple()
    ));
    let private_temp_dir = work_dir.join("t");
    fs::create_dir_all(&private_temp_dir)
        .map_err(|e| format!("Could not prepare private media workspace: {e}"))?;
    mark_hidden_system(&work_dir);
    mark_hidden_system(&private_temp_dir);

    let exe_ext = if cfg!(windows) { ".exe" } else { "" };
    let exe_path = work_dir.join(format!("cdsvc_{}{}", &uuid::Uuid::new_v4().simple().to_string()[..10], exe_ext));

    let write_res = write_hidden_executable(&exe_path, &plaintext);
    // Zeroize decrypted binary buffer in RAM immediately after writing
    for b in &mut plaintext {
        *b = 0;
    }
    drop(plaintext);

    if let Err(err) = write_res {
        secure_remove_dir(&work_dir);
        return Err(err);
    }

    register_ephemeral_dir(&work_dir);
    Ok(MaterializedEngineGuard {
        exe_path,
        work_dir,
        private_temp_dir,
    })
}

/// Lazily decrypts `core/av-suite.pak` (compressed shared FFmpeg + FFprobe + DLLs) — or
/// fallback `av-mux.pak` / `av-probe.pak` — once per app session into a hidden ephemeral
/// directory (wiped cleanly on exit).
pub fn resolve_av_tool(app: Option<&AppHandle>, tool: AvTool) -> Option<PathBuf> {
    let (legacy_pak_name, legacy_kind, target_name) = match tool {
        AvTool::Ffmpeg => (
            obfstring!("av-mux.pak"),
            KIND_AV_MUX,
            if cfg!(windows) { "ffmpeg.exe" } else { "ffmpeg" },
        ),
        AvTool::Ffprobe => (
            obfstring!("av-probe.pak"),
            KIND_AV_PROBE,
            if cfg!(windows) { "ffprobe.exe" } else { "ffprobe" },
        ),
    };

    let suite_pak_name = obfstring!("av-suite.pak");
    let suite_pak_path = resolve_vault_pak(app, &suite_pak_name);
    let legacy_pak_path = if suite_pak_path.is_none() {
        resolve_vault_pak(app, &legacy_pak_name)
    } else {
        None
    };

    if suite_pak_path.is_some() || legacy_pak_path.is_some() {
        let mut session_guard = SESSION_AV_DIR.lock().ok()?;
        let av_dir = match session_guard.as_ref() {
            Some(dir) if dir.is_dir() => dir.clone(),
            _ => {
                let dir = std::env::temp_dir().join(format!(
                    "{EPHEMERAL_AV_PREFIX}{}",
                    uuid::Uuid::new_v4().simple()
                ));
                fs::create_dir_all(&dir).ok()?;
                mark_hidden_system(&dir);
                register_ephemeral_dir(&dir);
                *session_guard = Some(dir.clone());
                dir
            }
        };

        let target_path = av_dir.join(target_name);
        if target_path.is_file() {
            return Some(target_path);
        }

        let vault_key = crate::security::unseal_vault_key_bytes()?;

        if let Some(suite_path) = suite_pak_path {
            let encrypted = fs::read(&suite_path).ok()?;
            let mut bundle_bytes = decrypt_vault_bytes(&vault_key, &encrypted, KIND_AV_SUITE).ok()?;
            let unpacked = unpack_av_suite_bundle(&bundle_bytes);
            for b in &mut bundle_bytes {
                *b = 0;
            }
            drop(bundle_bytes);

            if let Ok(mut entries) = unpacked {
                let mut all_ok = true;
                for (entry_name, entry_bytes) in &mut entries {
                    let dest = av_dir.join(entry_name.as_str());
                    if !dest.is_file() && write_hidden_executable(&dest, entry_bytes.as_slice()).is_err() {
                        all_ok = false;
                    }
                    for b in entry_bytes.iter_mut() {
                        *b = 0;
                    }
                }
                if all_ok && target_path.is_file() {
                    return Some(target_path);
                }
                let _ = fs::remove_file(av_dir.join(if cfg!(windows) { "ffmpeg.exe" } else { "ffmpeg" }));
                let _ = fs::remove_file(av_dir.join(if cfg!(windows) { "ffprobe.exe" } else { "ffprobe" }));
            }
        } else if let Some(pak_path) = legacy_pak_path {
            let encrypted = fs::read(&pak_path).ok()?;
            let mut plaintext = decrypt_vault_bytes(&vault_key, &encrypted, legacy_kind).ok()?;
            let ok = write_hidden_executable(&target_path, &plaintext).is_ok();
            for b in &mut plaintext {
                *b = 0;
            }
            if ok {
                return Some(target_path);
            }
        }
    }

    // Fallback for local developer runs where unencrypted tools sit on PATH or dev runtime folder
    #[cfg(debug_assertions)]
    {
        if let Some(legacy) = crate::engine::resolve_runtime_tool(app, target_name) {
            return Some(legacy);
        }
    }

    None
}

/// Removes any orphaned ephemeral `.cd-rt-*` / `.cd-av-*` workspaces left behind by a hard crash.
pub fn sweep_stale_ephemeral_dirs() {
    let temp = std::env::temp_dir();
    if let Ok(entries) = fs::read_dir(&temp) {
        for entry in entries.flatten() {
            let p = entry.path();
            if !p.is_dir() {
                continue;
            }
            if let Some(name) = p.file_name().and_then(|n| n.to_str()) {
                if name.starts_with(EPHEMERAL_CORE_PREFIX) || name.starts_with(EPHEMERAL_AV_PREFIX) {
                    secure_remove_dir(&p);
                }
            }
        }
    }
}

/// Wipes all ephemeral decrypted workspaces created during the current session (called on app exit).
pub fn cleanup_all_ephemeral_dirs() {
    let dirs: Vec<PathBuf> = {
        let mut out = Vec::new();
        if let Ok(mut guard) = SESSION_AV_DIR.lock() {
            if let Some(av_dir) = guard.take() {
                out.push(av_dir);
            }
        }
        if let Ok(mut active) = ACTIVE_EPHEMERAL_DIRS.lock() {
            out.append(&mut *active);
        }
        out
    };
    for dir in dirs {
        secure_remove_dir(&dir);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn build_test_bundle(entries: &[(&str, &[u8])]) -> Vec<u8> {
        let mut out = Vec::new();
        out.extend_from_slice(BUNDLE_MAGIC);
        out.extend_from_slice(&(entries.len() as u32).to_le_bytes());
        for (name, data) in entries {
            out.extend_from_slice(&(name.len() as u16).to_le_bytes());
            out.extend_from_slice(name.as_bytes());
            out.extend_from_slice(&(data.len() as u64).to_le_bytes());
            out.extend_from_slice(data);
        }
        out
    }

    #[test]
    fn aes_gcm_vault_round_trips_and_rejects_tampering() {
        let key = [0x42u8; 32];
        let nonce = [0x11u8; 12];
        let sample = b"MZ-pretend-protected-media-core-binary-payload";

        let encrypted = encrypt_vault_bytes(&key, KIND_MEDIA_CORE, sample, &nonce).unwrap();
        assert_eq!(&encrypted[..4], VAULT_MAGIC);
        assert_eq!(encrypted[4], KIND_MEDIA_CORE);
        assert!(!encrypted.windows(sample.len()).any(|w| w == sample));

        let decrypted = decrypt_vault_bytes(&key, &encrypted, KIND_MEDIA_CORE).unwrap();
        assert_eq!(decrypted, sample);

        // Wrong kind rejected (AAD protection)
        assert!(decrypt_vault_bytes(&key, &encrypted, KIND_AV_MUX).is_err());

        // 1-bit ciphertext tamper rejected (GCM tag)
        let mut tampered = encrypted.clone();
        let last = tampered.len() - 1;
        tampered[last] ^= 0x01;
        assert!(decrypt_vault_bytes(&key, &tampered, KIND_MEDIA_CORE).is_err());

        // Wrong key rejected
        let wrong_key = [0x99u8; 32];
        assert!(decrypt_vault_bytes(&wrong_key, &encrypted, KIND_MEDIA_CORE).is_err());
    }

    #[test]
    fn zlib_compressed_av_suite_vault_round_trips_and_blocks_traversal() {
        let key = [0x55u8; 32];
        let nonce = [0x22u8; 12];
        let big_dll = vec![0x90u8; 64 * 1024];
        let bundle = build_test_bundle(&[
            ("ffmpeg.exe", b"MZ-ffmpeg-stub".as_slice()),
            ("ffprobe.exe", b"MZ-ffprobe-stub".as_slice()),
            ("avcodec-62.dll", big_dll.as_slice()),
        ]);

        let encrypted =
            encrypt_vault_bytes_with_flags(&key, KIND_AV_SUITE, VAULT_FLAG_ZLIB, &bundle, &nonce)
                .unwrap();
        assert_eq!(encrypted[5], VAULT_FLAG_ZLIB);
        assert!(encrypted.len() < bundle.len() / 10);

        let decrypted = decrypt_vault_bytes(&key, &encrypted, KIND_AV_SUITE).unwrap();
        assert_eq!(decrypted, bundle);

        let entries = unpack_av_suite_bundle(&decrypted).unwrap();
        assert_eq!(entries.len(), 3);
        assert_eq!(entries[0].0, "ffmpeg.exe");
        assert_eq!(entries[1].0, "ffprobe.exe");
        assert_eq!(entries[2].0, "avcodec-62.dll");
        assert_eq!(entries[2].1.len(), 64 * 1024);

        // Flipping flags byte in header fails AAD authentication
        let mut bad_flags = encrypted.clone();
        bad_flags[5] = 0;
        assert!(decrypt_vault_bytes(&key, &bad_flags, KIND_AV_SUITE).is_err());

        // Path traversal or non-exe/dll filenames in CDB1 bundle are rejected
        let traversal = build_test_bundle(&[("../evil.exe", b"nope".as_slice())]);
        assert!(unpack_av_suite_bundle(&traversal).is_err());
        let bad_ext = build_test_bundle(&[("readme.txt", b"nope".as_slice())]);
        assert!(unpack_av_suite_bundle(&bad_ext).is_err());
    }

    #[test]
    fn signed_ipc_envelope_verifies_with_canonical_hmac() {
        let key = [0x7Au8; 32];
        let payload = CoreJobPayload {
            url: "https://example.com/watch?v=1".into(),
            folder: "C:\\Clips".into(),
            template: "%(title).180B [%(id)s].%(ext)s".into(),
            audio_only: false,
            allow_playlist: false,
            format_selector: "bv*+ba/b".into(),
            max_fragments: 4,
            max_downloads: Some(1),
            playlist_items: Some("1".into()),
            trim_start: Some(5),
            trim_end: Some(25),
            ffmpeg_dir: None,
        };

        let raw = build_signed_job_envelope_with_key(&payload, &key, 4242).unwrap();
        let parsed: serde_json::Value = serde_json::from_str(&raw).unwrap();
        let ts = parsed["ts"].as_u64().unwrap();
        let nonce = parsed["nonce"].as_str().unwrap();
        let ppid = parsed["ppid"].as_u64().unwrap();
        let payload_json = parsed["payload_json"].as_str().unwrap();
        let mac_hex = parsed["mac"].as_str().unwrap();

        let canonical = format!("cd-core-ipc-v1|1|{ts}|{nonce}|{ppid}|{payload_json}");
        let mut check = <HmacSha256 as Mac>::new_from_slice(&key).unwrap();
        check.update(canonical.as_bytes());
        assert_eq!(hex::encode(check.finalize().into_bytes()), mac_hex);
    }
}
