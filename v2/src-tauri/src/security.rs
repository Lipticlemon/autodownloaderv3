use base64::Engine;
use ed25519_dalek::VerifyingKey;
use obfstr::obfstring;
use sha2::{Digest, Sha256};
use std::fs::File;
use std::io::Read;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

mod sealed {
    include!(concat!(env!("OUT_DIR"), "/sealed_pubkey.rs"));
}

static TAMPER_DETECTED: AtomicBool = AtomicBool::new(false);
static TAMPER_REASON: Mutex<Option<String>> = Mutex::new(None);
static BASELINE_EXE_SHA256: Mutex<Option<String>> = Mutex::new(None);
#[cfg(windows)]
static BASELINE_TEXT_SHA256: Mutex<Option<String>> = Mutex::new(None);
#[cfg(windows)]
static BASELINE_AUTHENTICODE_SIGNED: AtomicBool = AtomicBool::new(false);
static PINNED_ENGINE_SHA256: Mutex<Option<String>> = Mutex::new(None);

#[cfg(not(debug_assertions))]
const MAX_LOCAL_CRYPTO_DURATION_MS: u128 = 5_000;

/// Reconstructs the compile-time scrambled Ed25519 public key and validates its
/// embedded SHA-256 checksum so hex-editing the binary cannot swap the trust root.
#[inline(never)]
pub fn unseal_ed25519_pubkey_bytes() -> Option<[u8; 32]> {
    sealed::unseal_ed25519_pubkey_bytes()
}

pub fn has_sealed_pubkey() -> bool {
    sealed::HAS_SEALED_PUBKEY
}

#[inline(never)]
pub fn unseal_vault_key_bytes() -> Option<[u8; 32]> {
    sealed::unseal_vault_key_bytes()
}

#[inline(never)]
pub fn unseal_handshake_key_bytes() -> Option<[u8; 32]> {
    sealed::unseal_handshake_key_bytes()
}

#[allow(dead_code)]
pub fn require_authenticode() -> bool {
    sealed::REQUIRE_AUTHENTICODE
}

#[inline(never)]
pub fn unseal_ed25519_verifying_key() -> Option<VerifyingKey> {
    let bytes = unseal_ed25519_pubkey_bytes()?;
    VerifyingKey::from_bytes(&bytes).ok()
}

#[inline(never)]
pub fn unseal_ed25519_pubkey_b64() -> Option<String> {
    let bytes = unseal_ed25519_pubkey_bytes()?;
    Some(base64::engine::general_purpose::STANDARD.encode(bytes))
}

/// Validates that outbound security API requests only target expected HTTPS hosts.
pub fn assert_allowed_security_url(raw_url: &str) -> Result<(), String> {
    let parsed = reqwest::Url::parse(raw_url)
        .map_err(|_| "Invalid security endpoint URL.".to_string())?;
    if parsed.scheme() != "https" {
        return Err("Security endpoints require HTTPS.".into());
    }
    let host = parsed.host_str().unwrap_or("").to_ascii_lowercase();
    let allowed_license = obfstring!("autodownloader-license.digital-world-9896a4.workers.dev");
    let allowed_r2 = obfstring!("autodownloader-r2.digital-world-9896a4.workers.dev");
    if host == allowed_license || host == allowed_r2 {
        return Ok(());
    }
    Err("Blocked unexpected security endpoint host.".into())
}

/// Builds a hardened HTTPS client for license, referral, and update traffic:
/// - Ignores Windows system proxies / HTTP(S)_PROXY env vars (defeats Fiddler/Charles/Burp proxy hooks)
/// - Uses rustls built-in WebPKI roots instead of the Windows OS root store (defeats custom MITM root CAs)
/// - Enforces HTTPS-only, TLS 1.2+, and disables silent HTTP redirects
pub fn build_hardened_http_client(timeout_secs: u64) -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(timeout_secs))
        .no_proxy()
        .https_only(true)
        .min_tls_version(reqwest::tls::Version::TLS_1_2)
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|e| format!("Could not initialize secure network client: {e}"))
}

/// Strips WebView2 remote debugging environment overrides before Tauri initializes WebView2.
pub fn harden_webview_environment() {
    #[cfg(all(windows, not(debug_assertions)))]
    {
        for key in [
            obfstring!("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS"),
            obfstring!("EDGE_WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS"),
        ] {
            if let Ok(val) = std::env::var(key.as_str()) {
                let lower = val.to_ascii_lowercase();
                if lower.contains("remote-debugging")
                    || lower.contains("inspect")
                    || lower.contains("proxy-server")
                    || lower.contains("ignore-certificate-errors")
                {
                    std::env::remove_var(key.as_str());
                }
            }
        }
    }
}

/// Computes streaming SHA-256 hex digest of any local file without loading large binaries into RAM.
pub fn sha256_file_hex(path: &Path) -> Result<String, String> {
    let meta = std::fs::symlink_metadata(path)
        .map_err(|_| "Required executable file is missing or unreadable.".to_string())?;
    if meta.file_type().is_symlink() || !meta.is_file() {
        return Err("Refused to execute a symbolic link or non-regular binary.".into());
    }
    let mut file = File::open(path)
        .map_err(|_| "Could not open binary for integrity verification.".to_string())?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 65_536];
    loop {
        let n = file
            .read(&mut buf)
            .map_err(|_| "Could not read binary for integrity verification.".to_string())?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(hex::encode(hasher.finalize()))
}

pub fn check_engine_hash_matches(actual: &str, expected_signed_sha256: Option<&str>) -> Result<(), String> {
    if let Some(expected_raw) = expected_signed_sha256 {
        let expected = expected_raw.trim().to_ascii_lowercase();
        if expected.len() == 64 && expected.bytes().all(|b| b.is_ascii_hexdigit()) && actual != expected {
            return Err(
                "Download engine integrity check failed. Reinstall or update Clip Downloader."
                    .into(),
            );
        }
    }
    Ok(())
}

/// Verifies `core/media-core.pak` before every download launch:
/// 1. Rejects symlinks or non-regular files.
/// 2. Enforces exact SHA-256 match whenever a server-signed hash is active.
/// 3. Pins the first verified engine SHA-256 in memory to block mid-session vault swaps.
pub fn verify_engine_binary(path: &Path, expected_signed_sha256: Option<&str>) -> Result<String, String> {
    let actual = sha256_file_hex(path)?;

    if let Err(err) = check_engine_hash_matches(&actual, expected_signed_sha256) {
        record_tamper("Download engine integrity mismatch detected.");
        return Err(err);
    }

    if let Some(expected_raw) = expected_signed_sha256 {
        let expected = expected_raw.trim().to_ascii_lowercase();
        if expected.len() == 64 && expected.bytes().all(|b| b.is_ascii_hexdigit()) {
            if let Ok(mut slot) = PINNED_ENGINE_SHA256.lock() {
                *slot = Some(expected);
            }
            return Ok(actual);
        }
    }

    if let Ok(mut slot) = PINNED_ENGINE_SHA256.lock() {
        match slot.as_deref() {
            Some(pinned) if pinned != actual => {
                record_tamper("Download engine binary was modified while the app was running.");
                return Err(
                    "Download engine binary changed unexpectedly. Restart or reinstall Clip Downloader."
                        .into(),
                );
            }
            None => {
                *slot = Some(actual.clone());
            }
            _ => {}
        }
    }

    Ok(actual)
}

/// Captures startup self-integrity baselines (on-disk executable hash, in-memory `.text` code hash,
/// and Windows Authenticode status) so later tampering or memory patching is caught immediately.
pub fn initialize_integrity_baseline() {
    if let Ok(exe_path) = std::env::current_exe() {
        if let Ok(hash) = sha256_file_hex(&exe_path) {
            if let Ok(mut slot) = BASELINE_EXE_SHA256.lock() {
                *slot = Some(hash);
            }
        }
        #[cfg(windows)]
        {
            let signed_ok = verify_windows_authenticode(&exe_path);
            BASELINE_AUTHENTICODE_SIGNED.store(signed_ok, Ordering::SeqCst);
            if require_authenticode() && !signed_ok {
                record_tamper("Application digital signature verification failed.");
            }
        }
    }

    #[cfg(windows)]
    {
        if let Some(text_hash) = hash_in_memory_text_section() {
            if let Ok(mut slot) = BASELINE_TEXT_SHA256.lock() {
                *slot = Some(text_hash);
            }
        }
    }

    if has_sealed_pubkey() && unseal_ed25519_pubkey_bytes().is_none() {
        record_tamper("Embedded cryptographic verification key failed integrity check.");
    }
    if unseal_vault_key_bytes().is_none() || unseal_handshake_key_bytes().is_none() {
        record_tamper("Embedded media vault key failed integrity check.");
    }
}

/// Runs anti-debugging, analysis-tool detection, and self-integrity verification.
/// Clears in-memory license/free-clip permits immediately if tampering is detected.
pub fn verify_runtime_integrity() -> Result<(), String> {
    if is_tampered() {
        return Err(tamper_user_message());
    }

    if has_sealed_pubkey() && unseal_ed25519_pubkey_bytes().is_none() {
        record_tamper("Embedded cryptographic verification key was tampered with.");
        return Err(tamper_user_message());
    }
    if unseal_vault_key_bytes().is_none() || unseal_handshake_key_bytes().is_none() {
        record_tamper("Embedded media vault key was tampered with.");
        return Err(tamper_user_message());
    }

    #[cfg(not(debug_assertions))]
    {
        if detect_debugger() {
            record_tamper("An active debugger was detected.");
            return Err(tamper_user_message());
        }
        if let Some(tool) = detect_analysis_tool_process() {
            record_tamper(&format!("Blocked active analysis tool ({tool})."));
            return Err(tamper_user_message());
        }
    }

    if let Ok(exe_path) = std::env::current_exe() {
        if let Ok(baseline_guard) = BASELINE_EXE_SHA256.lock() {
            if let Some(expected) = baseline_guard.as_deref() {
                match sha256_file_hex(&exe_path) {
                    Ok(current) if current == expected => {}
                    _ => {
                        record_tamper("Application executable on disk changed after launch.");
                        return Err(tamper_user_message());
                    }
                }
            }
        }

        #[cfg(windows)]
        {
            let must_be_signed =
                require_authenticode() || BASELINE_AUTHENTICODE_SIGNED.load(Ordering::SeqCst);
            if must_be_signed && !verify_windows_authenticode(&exe_path) {
                record_tamper("Application Authenticode signature check failed.");
                return Err(tamper_user_message());
            }
        }
    }

    #[cfg(windows)]
    {
        if let Ok(baseline_guard) = BASELINE_TEXT_SHA256.lock() {
            if let Some(expected) = baseline_guard.as_deref() {
                match hash_in_memory_text_section() {
                    Some(current) if current == expected => {}
                    _ => {
                        record_tamper("In-memory executable code modification detected.");
                        return Err(tamper_user_message());
                    }
                }
            }
        }
    }

    Ok(())
}

/// Detects single-stepping / breakpoint stalls around pure local cryptographic checks.
pub fn check_verification_timing(started: Instant) -> Result<(), String> {
    let elapsed_ms = started.elapsed().as_millis();
    #[cfg(not(debug_assertions))]
    {
        if elapsed_ms > MAX_LOCAL_CRYPTO_DURATION_MS {
            record_tamper("Abnormal execution timing detected during security verification.");
            return Err(tamper_user_message());
        }
    }
    let _ = elapsed_ms;
    Ok(())
}

pub fn is_tampered() -> bool {
    TAMPER_DETECTED.load(Ordering::SeqCst)
}

pub fn tamper_user_message() -> String {
    let detail = TAMPER_REASON
        .lock()
        .ok()
        .and_then(|g| g.clone())
        .unwrap_or_else(|| "Security integrity verification failed.".to_string());
    format!(
        "SECURITY_TAMPER: Downloads paused ({detail}). Close any debugging or memory-inspection tools and restart Clip Downloader."
    )
}

fn record_tamper(reason: &str) {
    TAMPER_DETECTED.store(true, Ordering::SeqCst);
    if let Ok(mut guard) = TAMPER_REASON.lock() {
        if guard.is_none() {
            *guard = Some(reason.to_string());
        }
    }
    crate::license::invalidate_session_for_update();
}

/// Hides the calling background watchdog thread from user-mode debuggers on Windows.
pub fn hide_current_thread_from_debugger() {
    #[cfg(all(windows, not(debug_assertions)))]
    unsafe {
        use std::ffi::c_void;
        use std::ptr;
        use windows_sys::Win32::System::LibraryLoader::{GetModuleHandleW, GetProcAddress};
        use windows_sys::Win32::System::Threading::GetCurrentThread;

        let ntdll: Vec<u16> = obfstring!("ntdll.dll\0").encode_utf16().collect();
        let hmod = GetModuleHandleW(ntdll.as_ptr());
        if hmod.is_null() {
            return;
        }
        let proc_name = obfstring!("NtSetInformationThread\0");
        let Some(sym) = GetProcAddress(hmod, proc_name.as_ptr()) else {
            return;
        };
        type NtSetInfoThreadFn = unsafe extern "system" fn(*mut c_void, u32, *const c_void, u32) -> i32;
        let func: NtSetInfoThreadFn = std::mem::transmute(sym);
        // ThreadHideFromDebugger = 0x11
        let _ = func(GetCurrentThread() as *mut c_void, 0x11, ptr::null(), 0);
    }
}

#[cfg(all(windows, not(debug_assertions)))]
fn detect_debugger() -> bool {
    use std::ffi::c_void;
    use std::ptr;
    use windows_sys::Win32::System::Diagnostics::Debug::{
        CheckRemoteDebuggerPresent, IsDebuggerPresent,
    };
    use windows_sys::Win32::System::LibraryLoader::{GetModuleHandleW, GetProcAddress};
    use windows_sys::Win32::System::Threading::GetCurrentProcess;

    unsafe {
        if IsDebuggerPresent() != 0 {
            return true;
        }
        let mut remote_present: i32 = 0;
        if CheckRemoteDebuggerPresent(GetCurrentProcess(), &mut remote_present) != 0
            && remote_present != 0
        {
            return true;
        }

        let ntdll: Vec<u16> = obfstring!("ntdll.dll\0").encode_utf16().collect();
        let hmod = GetModuleHandleW(ntdll.as_ptr());
        if !hmod.is_null() {
            let proc_name = obfstring!("NtQueryInformationProcess\0");
            if let Some(sym) = GetProcAddress(hmod, proc_name.as_ptr()) {
                type NtQueryInfoProcFn =
                    unsafe extern "system" fn(*mut c_void, u32, *mut c_void, u32, *mut u32) -> i32;
                let func: NtQueryInfoProcFn = std::mem::transmute(sym);

                // ProcessDebugPort (7): non-zero when attached to a debugger
                let mut debug_port: usize = 0;
                let status = func(
                    GetCurrentProcess() as *mut c_void,
                    7,
                    (&mut debug_port as *mut usize).cast::<c_void>(),
                    std::mem::size_of::<usize>() as u32,
                    ptr::null_mut(),
                );
                if status == 0 && debug_port != 0 {
                    return true;
                }

                // ProcessDebugFlags (0x1F): 0 indicates a debugger is present
                let mut debug_flags: u32 = 1;
                let status_flags = func(
                    GetCurrentProcess() as *mut c_void,
                    0x1F,
                    (&mut debug_flags as *mut u32).cast::<c_void>(),
                    std::mem::size_of::<u32>() as u32,
                    ptr::null_mut(),
                );
                if status_flags == 0 && debug_flags == 0 {
                    return true;
                }
            }
        }
    }
    false
}

#[cfg(all(not(windows), not(debug_assertions)))]
fn detect_debugger() -> bool {
    false
}

#[cfg(all(windows, not(debug_assertions)))]
fn detect_analysis_tool_process() -> Option<&'static str> {
    use windows_sys::Win32::Foundation::{CloseHandle, INVALID_HANDLE_VALUE};
    use windows_sys::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
        TH32CS_SNAPPROCESS,
    };

    unsafe {
        let snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if snap == INVALID_HANDLE_VALUE || snap.is_null() {
            return None;
        }
        let mut entry: PROCESSENTRY32W = std::mem::zeroed();
        entry.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;
        let mut found: Option<&'static str> = None;

        if Process32FirstW(snap, &mut entry) != 0 {
            loop {
                let nul = entry
                    .szExeFile
                    .iter()
                    .position(|&c| c == 0)
                    .unwrap_or(entry.szExeFile.len());
                let name = String::from_utf16_lossy(&entry.szExeFile[..nul]).to_ascii_lowercase();
                if name == obfstring!("x64dbg.exe") || name == obfstring!("x32dbg.exe") {
                    found = Some("debugger");
                    break;
                }
                if name.starts_with(obfstring!("cheatengine").as_str()) {
                    found = Some("memory editor");
                    break;
                }
                if name == obfstring!("ollydbg.exe")
                    || name == obfstring!("ida64.exe")
                    || name == obfstring!("ida.exe")
                    || name == obfstring!("frida-server.exe")
                    || name == obfstring!("httpdebuggerui.exe")
                    || name == obfstring!("fiddler.exe")
                    || name == obfstring!("pestudio.exe")
                {
                    found = Some("inspection tool");
                    break;
                }
                if Process32NextW(snap, &mut entry) == 0 {
                    break;
                }
            }
        }
        CloseHandle(snap);
        found
    }
}

#[cfg(all(not(windows), not(debug_assertions)))]
fn detect_analysis_tool_process() -> Option<&'static str> {
    None
}

/// Hashes our own PE `.text` executable code section directly in memory on Windows
/// to detect runtime code patching or inline hooks.
#[cfg(windows)]
fn hash_in_memory_text_section() -> Option<String> {
    use std::ptr;
    use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;

    unsafe {
        let hmod = GetModuleHandleW(ptr::null());
        if hmod.is_null() {
            return None;
        }
        let base = hmod as *const u8;
        let dos_magic = u16::from_le_bytes([*base, *base.add(1)]);
        if dos_magic != 0x5A4D {
            return None;
        }
        let e_lfanew = u32::from_le_bytes([
            *base.add(0x3C),
            *base.add(0x3D),
            *base.add(0x3E),
            *base.add(0x3F),
        ]) as usize;
        if e_lfanew == 0 || e_lfanew > 4096 {
            return None;
        }
        let nt_sig = u32::from_le_bytes([
            *base.add(e_lfanew),
            *base.add(e_lfanew + 1),
            *base.add(e_lfanew + 2),
            *base.add(e_lfanew + 3),
        ]);
        if nt_sig != 0x0000_4550 {
            return None;
        }
        let num_sections =
            u16::from_le_bytes([*base.add(e_lfanew + 6), *base.add(e_lfanew + 7)]) as usize;
        let opt_hdr_size =
            u16::from_le_bytes([*base.add(e_lfanew + 20), *base.add(e_lfanew + 21)]) as usize;
        if num_sections == 0 || num_sections > 64 {
            return None;
        }
        let sections_base = base.add(e_lfanew + 24 + opt_hdr_size);
        for i in 0..num_sections {
            let hdr = sections_base.add(i * 40);
            let name_bytes = std::slice::from_raw_parts(hdr, 8);
            if name_bytes.starts_with(b".text\0") || name_bytes == b".text\0\0\0" {
                let virtual_size =
                    u32::from_le_bytes([*hdr.add(8), *hdr.add(9), *hdr.add(10), *hdr.add(11)])
                        as usize;
                let virtual_addr =
                    u32::from_le_bytes([*hdr.add(12), *hdr.add(13), *hdr.add(14), *hdr.add(15)])
                        as usize;
                if virtual_size == 0 || virtual_size > 128 * 1024 * 1024 || virtual_addr == 0 {
                    return None;
                }
                let code_slice = std::slice::from_raw_parts(base.add(virtual_addr), virtual_size);
                let mut hasher = Sha256::new();
                hasher.update(code_slice);
                return Some(hex::encode(hasher.finalize()));
            }
        }
    }
    None
}

/// Verifies the Windows Authenticode digital signature of a local file using `WinVerifyTrust`
/// loaded dynamically from `wintrust.dll`.
#[cfg(windows)]
fn verify_windows_authenticode(path: &Path) -> bool {
    use std::ffi::c_void;
    use std::os::windows::ffi::OsStrExt;
    use std::ptr;
    use windows_sys::Win32::Foundation::FreeLibrary;
    use windows_sys::Win32::System::LibraryLoader::{GetProcAddress, LoadLibraryW};

    #[repr(C)]
    struct Guid {
        data1: u32,
        data2: u16,
        data3: u16,
        data4: [u8; 8],
    }

    #[repr(C)]
    struct WintrustFileInfo {
        cb_struct: u32,
        pcwsz_file_path: *const u16,
        h_file: *mut c_void,
        pg_known_subject: *mut Guid,
    }

    #[repr(C)]
    struct WintrustData {
        cb_struct: u32,
        p_policy_callback_data: *mut c_void,
        p_sip_client_data: *mut c_void,
        dw_ui_choice: u32,
        fdw_revocation_checks: u32,
        dw_union_choice: u32,
        p_file: *mut WintrustFileInfo,
        dw_state_action: u32,
        h_wvt_state_data: *mut c_void,
        pwsz_url_reference: *mut u16,
        dw_prov_flags: u32,
        dw_ui_context: u32,
        p_signature_settings: *mut c_void,
    }

    unsafe {
        let dll_name: Vec<u16> = obfstring!("wintrust.dll\0").encode_utf16().collect();
        let hmod = LoadLibraryW(dll_name.as_ptr());
        if hmod.is_null() {
            return false;
        }
        let proc_name = obfstring!("WinVerifyTrust\0");
        let Some(sym) = GetProcAddress(hmod, proc_name.as_ptr()) else {
            FreeLibrary(hmod);
            return false;
        };
        type WinVerifyTrustFn =
            unsafe extern "system" fn(*mut c_void, *mut Guid, *mut c_void) -> i32;
        let win_verify_trust: WinVerifyTrustFn = std::mem::transmute(sym);

        let mut wide_path: Vec<u16> = path.as_os_str().encode_wide().collect();
        wide_path.push(0);

        let mut file_info = WintrustFileInfo {
            cb_struct: std::mem::size_of::<WintrustFileInfo>() as u32,
            pcwsz_file_path: wide_path.as_ptr(),
            h_file: ptr::null_mut(),
            pg_known_subject: ptr::null_mut(),
        };

        let mut action_guid = Guid {
            data1: 0x00AA_C56B,
            data2: 0xCD44,
            data3: 0x11D0,
            data4: [0x8C, 0xC2, 0x00, 0xC0, 0x4F, 0xC2, 0x95, 0xEE],
        };

        let mut trust_data = WintrustData {
            cb_struct: std::mem::size_of::<WintrustData>() as u32,
            p_policy_callback_data: ptr::null_mut(),
            p_sip_client_data: ptr::null_mut(),
            dw_ui_choice: 2,          // WTD_UI_NONE
            fdw_revocation_checks: 0, // WTD_REVOKE_NONE
            dw_union_choice: 1,       // WTD_CHOICE_FILE
            p_file: &mut file_info,
            dw_state_action: 1, // WTD_STATEACTION_VERIFY
            h_wvt_state_data: ptr::null_mut(),
            pwsz_url_reference: ptr::null_mut(),
            dw_prov_flags: 0x0000_0080, // WTD_CACHE_ONLY_URL_RETRIEVAL
            dw_ui_context: 0,
            p_signature_settings: ptr::null_mut(),
        };

        let status = win_verify_trust(
            (-1isize) as *mut c_void, // INVALID_HANDLE_VALUE
            &mut action_guid,
            (&mut trust_data as *mut WintrustData).cast::<c_void>(),
        );

        trust_data.dw_state_action = 2; // WTD_STATEACTION_CLOSE
        let _ = win_verify_trust(
            (-1isize) as *mut c_void,
            &mut action_guid,
            (&mut trust_data as *mut WintrustData).cast::<c_void>(),
        );
        FreeLibrary(hmod);
        status == 0
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sealed_pubkey_unseals_to_valid_32_byte_ed25519_key() {
        if has_sealed_pubkey() {
            let bytes = unseal_ed25519_pubkey_bytes().expect("sealed pubkey must unseal");
            assert_eq!(bytes.len(), 32);
            assert!(unseal_ed25519_verifying_key().is_some());
            let b64 = unseal_ed25519_pubkey_b64().unwrap();
            assert_eq!(b64.len(), 44);
        }
    }

    #[test]
    fn enforces_allowed_https_security_hosts() {
        assert!(assert_allowed_security_url(
            "https://autodownloader-license.digital-world-9896a4.workers.dev/api/validate"
        )
        .is_ok());
        assert!(assert_allowed_security_url(
            "https://autodownloader-r2.digital-world-9896a4.workers.dev/v2/latest.json"
        )
        .is_ok());
        assert!(assert_allowed_security_url(
            "http://autodownloader-license.digital-world-9896a4.workers.dev/api/validate" // nosemgrep: semgrep.clip-no-insecure-api-url
        )
        .is_err());
        assert!(assert_allowed_security_url("https://evil.example/api/validate").is_err());
    }

    #[test]
    fn verifies_engine_sha256_and_blocks_swapped_binary() {
        let dir = std::env::temp_dir().join(format!("clip-sec-{}", uuid::Uuid::new_v4().simple()));
        std::fs::create_dir_all(&dir).unwrap();
        let fake_vault = dir.join("media-core.pak");
        std::fs::write(&fake_vault, b"CDV1\x01\x00\x00\x00encrypted-payload").unwrap();

        let expected = sha256_file_hex(&fake_vault).unwrap();
        assert!(check_engine_hash_matches(&expected, Some(&expected)).is_ok());

        let wrong_hash = "0".repeat(64);
        assert!(check_engine_hash_matches(&expected, Some(&wrong_hash)).is_err());

        assert!(unseal_vault_key_bytes().is_some());
        assert!(unseal_handshake_key_bytes().is_some());

        let _ = std::fs::remove_dir_all(&dir);
    }
}
