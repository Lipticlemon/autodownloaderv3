use crate::settings::AppSettings;
use serde::{Deserialize, Serialize};
use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

static LIBRARY_IO_LOCK: Mutex<()> = Mutex::new(());

const MEDIA_EXTENSIONS: &[&str] = &[
    "mp4", "mkv", "webm", "mov", "m4v", "avi", "mp3", "m4a", "wav", "opus", "flac", "aac",
];

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryVideo {
    pub id: String,
    pub title: String,
    pub file_name: String,
    pub file_path: String,
    pub folder: String,
    pub slot_index: usize,
    pub slot_name: String,
    pub source_url: String,
    pub platform: String,
    pub quality: String,
    pub resolution: String,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub duration_secs: Option<u64>,
    pub file_size_bytes: u64,
    pub format: String,
    pub codec: String,
    pub audio_only: bool,
    pub editor_ready: bool,
    pub trim_label: Option<String>,
    pub thumbnail_url: Option<String>,
    pub downloaded_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LibrarySyncPayload {
    pub items: Vec<LibraryVideo>,
    pub removed_ids: Vec<String>,
    pub removed_paths: Vec<String>,
}

pub fn library_index_path() -> PathBuf {
    dirs::data_local_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join("Clip Downloader")
        .join("library.json")
}

fn normalize_path_key(raw: &str) -> String {
    raw.trim()
        .replace('\\', "/")
        .trim_end_matches('/')
        .to_ascii_lowercase()
}

fn is_allowed_media_extension(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|ext| MEDIA_EXTENSIONS.contains(&ext.to_ascii_lowercase().as_str()))
        .unwrap_or(false)
}

fn load_index_unlocked(path: &Path) -> Vec<LibraryVideo> {
    if let Ok(raw) = fs::read_to_string(path) {
        if let Ok(items) = serde_json::from_str::<Vec<LibraryVideo>>(&raw) {
            return items;
        }
    }
    Vec::new()
}

fn save_index_unlocked(path: &Path, items: &[LibraryVideo]) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Could not create library folder: {e}"))?;
    }
    let json = serde_json::to_string_pretty(items).map_err(|e| e.to_string())?;
    let tmp = path.with_extension(format!("json.{}.tmp", uuid::Uuid::new_v4().simple()));
    fs::write(&tmp, json).map_err(|e| format!("Could not write library index: {e}"))?;
    fs::rename(&tmp, path).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        format!("Could not save library index: {e}")
    })
}

pub fn record_downloaded_video(item: LibraryVideo) -> Result<(), String> {
    let _guard = LIBRARY_IO_LOCK
        .lock()
        .map_err(|_| "Library lock poisoned.".to_string())?;
    let idx_path = library_index_path();
    let mut items = load_index_unlocked(&idx_path);
    let key = normalize_path_key(&item.file_path);
    items.retain(|existing| existing.id != item.id && normalize_path_key(&existing.file_path) != key);
    items.insert(0, item);
    if items.len() > 500 {
        items.truncate(500);
    }
    save_index_unlocked(&idx_path, &items)
}

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct ProbedMediaMeta {
    pub duration_secs: Option<u64>,
    pub width: Option<u32>,
    pub height: Option<u32>,
}

fn find_mp4_mvhd_duration(file: &mut File, start: u64, end: u64, depth: u8) -> Option<u64> {
    if depth > 3 || start >= end {
        return None;
    }
    let mut pos = start;
    let mut iterations = 0u32;
    while pos + 8 <= end && iterations < 512 {
        iterations += 1;
        if file.seek(SeekFrom::Start(pos)).is_err() {
            return None;
        }
        let mut hdr = [0u8; 8];
        if file.read_exact(&mut hdr).is_err() {
            return None;
        }
        let size32 = u32::from_be_bytes([hdr[0], hdr[1], hdr[2], hdr[3]]);
        let box_type = [hdr[4], hdr[5], hdr[6], hdr[7]];
        let (box_size, header_len): (u64, u64) = if size32 == 0 {
            (end.saturating_sub(pos), 8)
        } else if size32 == 1 {
            if pos + 16 > end {
                return None;
            }
            let mut ext = [0u8; 8];
            if file.read_exact(&mut ext).is_err() {
                return None;
            }
            (u64::from_be_bytes(ext), 16)
        } else {
            (size32 as u64, 8)
        };

        if box_size < header_len {
            return None;
        }
        let Some(box_end) = pos.checked_add(box_size) else {
            return None;
        };
        if box_end > end {
            return None;
        }

        if box_type == *b"moov" {
            if let Some(secs) = find_mp4_mvhd_duration(file, pos + header_len, box_end, depth + 1) {
                return Some(secs);
            }
        } else if box_type == *b"mvhd" {
            let payload_len = box_end.saturating_sub(pos + header_len);
            if payload_len >= 20 {
                let to_read = payload_len.min(32) as usize;
                let mut buf = [0u8; 32];
                if file.read_exact(&mut buf[..to_read]).is_ok() {
                    let version = buf[0];
                    let (timescale, duration): (u32, u64) = if version == 0 && to_read >= 20 {
                        let ts = u32::from_be_bytes([buf[12], buf[13], buf[14], buf[15]]);
                        let dur = u32::from_be_bytes([buf[16], buf[17], buf[18], buf[19]]) as u64;
                        (ts, dur)
                    } else if version == 1 && to_read >= 32 {
                        let ts = u32::from_be_bytes([buf[20], buf[21], buf[22], buf[23]]);
                        let dur = u64::from_be_bytes([
                            buf[24], buf[25], buf[26], buf[27], buf[28], buf[29], buf[30], buf[31],
                        ]);
                        (ts, dur)
                    } else {
                        (0, 0)
                    };
                    if timescale > 0 && duration > 0 {
                        let secs = ((duration as f64) / (timescale as f64)).round() as u64;
                        return Some(secs.max(1));
                    }
                }
            }
        }

        pos = box_end;
    }
    None
}

/// Pure-Rust ISO BMFF (`mp4`, `m4v`, `mov`, `m4a`) duration reader via `moov` -> `mvhd`.
pub fn probe_mp4_duration_secs(path: &Path) -> Option<u64> {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())?;
    if !matches!(ext.as_str(), "mp4" | "m4v" | "mov" | "m4a") {
        return None;
    }
    let mut file = File::open(path).ok()?;
    let file_len = file.metadata().ok()?.len();
    if file_len < 16 {
        return None;
    }
    find_mp4_mvhd_duration(&mut file, 0, file_len, 0)
}

fn parse_ffprobe_output(stdout: &str) -> ProbedMediaMeta {
    let mut meta = ProbedMediaMeta::default();
    for raw_line in stdout.lines() {
        let line = raw_line.trim();
        if let Some(val) = line.strip_prefix("duration=") {
            let trimmed = val.trim();
            if !trimmed.is_empty() && trimmed != "N/A" {
                if let Ok(secs_f) = trimmed.parse::<f64>() {
                    if secs_f.is_finite() && secs_f > 0.0 {
                        meta.duration_secs = Some((secs_f.round() as u64).max(1));
                    }
                }
            }
        } else if let Some(val) = line.strip_prefix("width=") {
            if let Ok(w) = val.trim().parse::<u32>() {
                if w > 0 && meta.width.map_or(true, |cur| w > cur) {
                    meta.width = Some(w);
                }
            }
        } else if let Some(val) = line.strip_prefix("height=") {
            if let Ok(h) = val.trim().parse::<u32>() {
                if h > 0 && meta.height.map_or(true, |cur| h > cur) {
                    meta.height = Some(h);
                }
            }
        }
    }
    meta
}

/// Probes duration and dimensions directly from a downloaded media file on disk.
/// Tries `ffprobe` (bundled or on PATH) first, then falls back to pure-Rust MP4 `mvhd` parsing.
pub fn probe_media_metadata(path: &Path, ffprobe_path: Option<&Path>) -> ProbedMediaMeta {
    let mut meta = ProbedMediaMeta::default();
    if !path.is_file() {
        return meta;
    }

    let ffprobe_bin: Option<PathBuf> = ffprobe_path
        .filter(|p| p.is_file())
        .map(|p| p.to_path_buf())
        .or_else(|| {
            #[cfg(windows)]
            {
                Some(PathBuf::from("ffprobe.exe"))
            }
            #[cfg(not(windows))]
            {
                Some(PathBuf::from("ffprobe"))
            }
        });

    if let Some(bin) = ffprobe_bin {
        let mut cmd = Command::new(bin);
        cmd.args([
            "-v",
            "error",
            "-show_entries",
            "format=duration:stream=width,height",
            "-of",
            "default=noprint_wrappers=1",
        ])
        .arg(path);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
        }
        if let Ok(output) = cmd.output() {
            if output.status.success() {
                let text = String::from_utf8_lossy(&output.stdout);
                meta = parse_ffprobe_output(&text);
            }
        }
    }

    if meta.duration_secs.is_none() {
        meta.duration_secs = probe_mp4_duration_secs(path);
    }

    meta
}

fn format_resolution_from_dims(width: Option<u32>, height: Option<u32>, audio_only: bool) -> String {
    if audio_only {
        return "Audio · 320 kbps".into();
    }
    match (width, height) {
        (Some(w), Some(h)) if w > 0 && h > 0 => {
            let short_edge = w.min(h);
            let tier = if short_edge >= 2160 {
                "4K UHD"
            } else if short_edge >= 1440 {
                "1440p QHD"
            } else if short_edge >= 1080 {
                "1080p HD"
            } else if short_edge >= 720 {
                "720p HD"
            } else {
                "SD"
            };
            format!("{w}×{h} ({tier})")
        }
        _ => "Unknown".into(),
    }
}

pub fn sync_library_with_disk_tracked() -> (LibrarySyncPayload, bool) {
    let Ok(_guard) = LIBRARY_IO_LOCK.lock() else {
        return (
            LibrarySyncPayload {
                items: Vec::new(),
                removed_ids: Vec::new(),
                removed_paths: Vec::new(),
            },
            false,
        );
    };
    let idx_path = library_index_path();
    let existing = load_index_unlocked(&idx_path);
    let mut kept = Vec::with_capacity(existing.len());
    let mut removed_ids = Vec::new();
    let mut removed_paths = Vec::new();
    let mut changed = false;
    let mut ffprobe_bin: Option<Option<PathBuf>> = None;

    for mut item in existing {
        let p = Path::new(&item.file_path);
        if p.is_file() {
            if let Ok(meta) = fs::metadata(p) {
                let actual_size = meta.len();
                if actual_size != item.file_size_bytes {
                    item.file_size_bytes = actual_size;
                    changed = true;
                }
            }
            let needs_duration = item.duration_secs.map_or(true, |d| d == 0);
            let needs_dims = !item.audio_only && (item.width.is_none() || item.height.is_none());
            if needs_duration || needs_dims {
                let resolved_probe = ffprobe_bin.get_or_insert_with(|| {
                    crate::vault::resolve_av_tool(None, crate::vault::AvTool::Ffprobe)
                });
                let probed = probe_media_metadata(p, resolved_probe.as_deref());
                if needs_duration {
                    if let Some(secs) = probed.duration_secs {
                        item.duration_secs = Some(secs);
                        changed = true;
                    }
                }
                if needs_dims {
                    if item.width.is_none() && probed.width.is_some() {
                        item.width = probed.width;
                        changed = true;
                    }
                    if item.height.is_none() && probed.height.is_some() {
                        item.height = probed.height;
                        changed = true;
                    }
                    if item.width.is_some() && item.height.is_some() && item.resolution == "Unknown" {
                        item.resolution =
                            format_resolution_from_dims(item.width, item.height, item.audio_only);
                        changed = true;
                    }
                }
            }
            kept.push(item);
        } else {
            removed_ids.push(item.id);
            removed_paths.push(item.file_path);
            changed = true;
        }
    }

    if changed {
        let _ = save_index_unlocked(&idx_path, &kept);
    }

    (
        LibrarySyncPayload {
            items: kept,
            removed_ids,
            removed_paths,
        },
        changed,
    )
}

pub fn sync_library_with_disk() -> LibrarySyncPayload {
    sync_library_with_disk_tracked().0
}

fn allowed_roots(settings: &AppSettings) -> Vec<PathBuf> {
    let mut roots = Vec::new();
    if !settings.download_folder.trim().is_empty() {
        roots.push(PathBuf::from(settings.download_folder.trim()));
    }
    for slot in &settings.folder_slots {
        if !slot.trim().is_empty() {
            roots.push(PathBuf::from(slot.trim()));
        }
    }
    roots
}

fn is_path_within_allowed_roots(target: &Path, roots: &[PathBuf]) -> bool {
    let Ok(canon_target) = fs::canonicalize(target) else {
        return false;
    };
    for root in roots {
        if let Ok(canon_root) = fs::canonicalize(root) {
            if canon_target.starts_with(&canon_root) {
                return true;
            }
        }
    }
    false
}

pub fn delete_library_video(target: &str, settings: &AppSettings) -> Result<LibrarySyncPayload, String> {
    let _guard = LIBRARY_IO_LOCK
        .lock()
        .map_err(|_| "Library lock poisoned.".to_string())?;
    let idx_path = library_index_path();
    let mut items = load_index_unlocked(&idx_path);
    let target_norm = normalize_path_key(target);

    let matched = items
        .iter()
        .find(|item| item.id == target || normalize_path_key(&item.file_path) == target_norm)
        .cloned()
        .ok_or_else(|| "Video record not found in library.".to_string())?;

    let file_path = Path::new(&matched.file_path);
    if file_path.exists() {
        if !file_path.is_file() {
            return Err("Target path is not a regular media file.".into());
        }
        if !is_allowed_media_extension(file_path) {
            return Err("Refusing to delete a non-media file.".into());
        }
        let mut roots = allowed_roots(settings);
        if !matched.folder.trim().is_empty() {
            roots.push(PathBuf::from(matched.folder.trim()));
        }
        if !is_path_within_allowed_roots(file_path, &roots) {
            return Err("Refusing to delete file outside configured download folders.".into());
        }
        fs::remove_file(file_path).map_err(|e| format!("Could not delete file from disk: {e}"))?;
    }

    items.retain(|item| item.id != matched.id && normalize_path_key(&item.file_path) != normalize_path_key(&matched.file_path));
    save_index_unlocked(&idx_path, &items)?;

    Ok(LibrarySyncPayload {
        items,
        removed_ids: vec![matched.id],
        removed_paths: vec![matched.file_path],
    })
}

pub fn ensure_folder_exists(folder: &str) -> Result<String, String> {
    let trimmed = folder.trim();
    if trimmed.is_empty() {
        return Err("Download folder path is empty.".into());
    }
    let path = PathBuf::from(trimmed);
    if !path.exists() {
        fs::create_dir_all(&path)
            .map_err(|e| format!("Could not create download folder: {e}"))?;
    }
    if !path.is_dir() {
        return Err("Selected path is not a directory.".into());
    }
    Ok(path.to_string_lossy().into_owned())
}

#[allow(dead_code)]
pub(crate) fn format_windows_explorer_path(path: &Path) -> String {
    let resolved = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let raw = resolved.to_string_lossy();
    let stripped = if let Some(unc) = raw.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{unc}")
    } else if let Some(plain) = raw.strip_prefix(r"\\?\") {
        plain.to_string()
    } else {
        raw.into_owned()
    };
    stripped
        .replace('/', "\\")
        .chars()
        .filter(|c| !c.is_control() && *c != '"')
        .collect()
}

pub(crate) fn resolve_existing_media_path(file_path: &str, fallback_folder: Option<&str>) -> Option<PathBuf> {
    let trimmed = file_path.trim();
    if trimmed.is_empty() {
        return None;
    }
    let direct = PathBuf::from(trimmed);
    if direct.is_file() {
        return Some(direct);
    }

    let file_name = direct.file_name();
    let stem = direct.file_stem().and_then(|s| s.to_str());
    let mut search_dirs: Vec<PathBuf> = Vec::new();
    if let Some(parent) = direct.parent() {
        if !parent.as_os_str().is_empty() && parent.is_dir() {
            search_dirs.push(parent.to_path_buf());
        }
    }
    if let Some(fb) = fallback_folder.map(str::trim).filter(|s| !s.is_empty()) {
        let fb_path = PathBuf::from(fb);
        if fb_path.is_dir() && !search_dirs.iter().any(|d| d == &fb_path) {
            search_dirs.push(fb_path);
        }
    }

    const FALLBACK_EXTS: &[&str] = &["mp4", "mp3", "m4a", "mkv", "webm", "mov", "avi", "wav", "flac"];
    for dir in &search_dirs {
        if let Some(name) = file_name {
            let exact = dir.join(name);
            if exact.is_file() {
                return Some(exact);
            }
        }
        if let Some(stem_str) = stem {
            for ext in FALLBACK_EXTS {
                let candidate = dir.join(format!("{stem_str}.{ext}"));
                if candidate.is_file() {
                    return Some(candidate);
                }
            }
        }
    }
    None
}

#[cfg(target_os = "windows")]
fn reveal_file_win32_shell(path: &Path) -> Result<(), String> {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::System::Com::{
        CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE,
    };
    use windows_sys::Win32::UI::Shell::{ILCreateFromPathW, ILFree, SHOpenFolderAndSelectItems};

    let win_path = format_windows_explorer_path(path);
    let wide: Vec<u16> = OsStr::new(&win_path)
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();

    unsafe {
        let co_hr = CoInitializeEx(
            std::ptr::null(),
            (COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE) as u32,
        );
        let should_uninit = co_hr >= 0;
        let pidl = ILCreateFromPathW(wide.as_ptr());
        if pidl.is_null() {
            if should_uninit {
                CoUninitialize();
            }
            return Err("Could not locate file in Windows Shell.".into());
        }
        let hr = SHOpenFolderAndSelectItems(pidl.cast_const(), 0, std::ptr::null(), 0);
        ILFree(pidl.cast_const());
        if should_uninit {
            CoUninitialize();
        }
        if hr < 0 {
            return Err(format!("SHOpenFolderAndSelectItems failed (0x{:08x}).", hr as u32));
        }
    }
    Ok(())
}

pub fn open_folder_native(folder: &str) -> Result<(), String> {
    let verified = ensure_folder_exists(folder)?;
    #[cfg(target_os = "windows")]
    {
        let win_path = format_windows_explorer_path(Path::new(&verified));
        Command::new("explorer.exe")
            .arg(&win_path)
            .spawn()
            .map_err(|e| format!("Could not open File Explorer: {e}"))?;
        return Ok(());
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg(&verified)
            .spawn()
            .map_err(|e| format!("Could not open Finder: {e}"))?;
        return Ok(());
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        Command::new("xdg-open")
            .arg(&verified)
            .spawn()
            .map_err(|e| format!("Could not open file manager: {e}"))?;
        return Ok(());
    }
}

pub fn reveal_in_explorer_native(file_path: &str, fallback_folder: Option<&str>) -> Result<(), String> {
    let trimmed = file_path.trim();
    if trimmed.is_empty() {
        if let Some(fb) = fallback_folder.map(str::trim).filter(|s| !s.is_empty()) {
            return open_folder_native(fb);
        }
        return Err("File path is empty.".into());
    }

    let resolved_file = resolve_existing_media_path(trimmed, fallback_folder);
    let path = match resolved_file {
        Some(existing) => existing,
        None => {
            let direct = PathBuf::from(trimmed);
            if direct.is_dir() {
                return open_folder_native(&direct.to_string_lossy());
            }
            if let Some(parent) = direct.parent() {
                if parent.is_dir() {
                    return open_folder_native(&parent.to_string_lossy());
                }
            }
            if let Some(fb) = fallback_folder.map(str::trim).filter(|s| !s.is_empty()) {
                let fb_path = PathBuf::from(fb);
                if fb_path.is_dir() {
                    return open_folder_native(fb);
                }
            }
            return Err("File no longer exists on disk.".into());
        }
    };

    #[cfg(target_os = "windows")]
    {
        if reveal_file_win32_shell(&path).is_ok() {
            return Ok(());
        }
        use std::os::windows::process::CommandExt;
        let win_path = format_windows_explorer_path(&path);
        // Fallback when COM Shell cannot select the PIDL directly
        Command::new("explorer.exe")
            .raw_arg(format!("/select,\"{win_path}\""))
            .spawn()
            .map_err(|e| format!("Could not reveal file in Explorer: {e}"))?;
        return Ok(());
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .args(["-R", &path.to_string_lossy()])
            .spawn()
            .map_err(|e| format!("Could not reveal file in Finder: {e}"))?;
        return Ok(());
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        if let Some(parent) = path.parent() {
            return open_folder_native(&parent.to_string_lossy());
        }
        return Err("Could not locate parent directory.".into());
    }
}

pub fn open_media_file_native(file_path: &str, settings: &AppSettings) -> Result<(), String> {
    let path = resolve_existing_media_path(file_path, None)
        .unwrap_or_else(|| PathBuf::from(file_path.trim()));
    if !path.is_file() {
        return Err("This video file was deleted or moved from disk.".into());
    }
    if !is_allowed_media_extension(&path) {
        return Err("Unsupported media file extension.".into());
    }
    let roots = allowed_roots(settings);
    let in_known_library = {
        let idx_path = library_index_path();
        let target_key = normalize_path_key(file_path);
        load_index_unlocked(&idx_path)
            .iter()
            .any(|v| normalize_path_key(&v.file_path) == target_key)
    };
    if !in_known_library && !is_path_within_allowed_roots(&path, &roots) {
        return Err("File is outside configured download folders.".into());
    }

    #[cfg(target_os = "windows")]
    {
        let win_path = format_windows_explorer_path(&path);
        Command::new("explorer.exe")
            .arg(&win_path)
            .spawn()
            .map_err(|e| format!("Could not open media file: {e}"))?;
        return Ok(());
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg(&path)
            .spawn()
            .map_err(|e| format!("Could not open media file: {e}"))?;
        return Ok(());
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        Command::new("xdg-open")
            .arg(&path)
            .spawn()
            .map_err(|e| format!("Could not open media file: {e}"))?;
        return Ok(());
    }
}

fn format_trim_clock(secs: f64) -> String {
    let total = secs.max(0.0).floor() as u64;
    let h = total / 3600;
    let m = (total % 3600) / 60;
    let s = total % 60;
    if h > 0 {
        format!("{h}:{m:02}:{s:02}")
    } else {
        format!("{m:02}:{s:02}")
    }
}

fn unique_trimmed_output_path(original: &Path) -> PathBuf {
    let parent = original.parent().unwrap_or_else(|| Path::new("."));
    let stem = original
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|| "clip".into());
    let ext = original
        .extension()
        .map(|e| e.to_string_lossy().into_owned())
        .unwrap_or_else(|| "mp4".into());

    let first = parent.join(format!("{stem} (trimmed).{ext}"));
    if !first.exists() {
        return first;
    }
    for n in 2..=999u32 {
        let candidate = parent.join(format!("{stem} (trimmed {n}).{ext}"));
        if !candidate.exists() {
            return candidate;
        }
    }
    parent.join(format!("{stem} (trimmed {}).{ext}", uuid::Uuid::new_v4().simple()))
}

fn current_iso_utc() -> String {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let days_since_epoch = (secs / 86_400) as i64;
    let sod = secs % 86_400;
    let h = sod / 3600;
    let m = (sod % 3600) / 60;
    let s = sod % 60;
    let z = days_since_epoch + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = (yoe as i64) + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let mo = if mp < 10 { mp + 3 } else { mp - 9 };
    let yr = if mo <= 2 { y + 1 } else { y };
    format!("{yr:04}-{mo:02}-{d:02}T{h:02}:{m:02}:{s:02}Z")
}

fn run_ffmpeg_trim(
    ffmpeg_bin: &Path,
    input: &Path,
    output: &Path,
    start_secs: f64,
    duration_secs: f64,
    audio_only: bool,
    ext_lower: &str,
) -> Result<(), String> {
    let start_arg = format!("{start_secs:.3}");
    let dur_arg = format!("{duration_secs:.3}");

    let run_cmd = |args: &[String]| -> Result<(), String> {
        let mut cmd = Command::new(ffmpeg_bin);
        cmd.args(args);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
        }
        let out = cmd
            .output()
            .map_err(|e| format!("Could not launch FFmpeg to trim clip: {e}"))?;
        if out.status.success() && output.is_file() && fs::metadata(output).map(|m| m.len() > 0).unwrap_or(false) {
            Ok(())
        } else {
            let stderr = String::from_utf8_lossy(&out.stderr);
            let detail = stderr
                .lines()
                .rev()
                .find(|l| !l.trim().is_empty())
                .unwrap_or("FFmpeg trim failed.")
                .trim();
            Err(detail.chars().take(180).collect())
        }
    };

    let input_str = input.to_string_lossy().into_owned();
    let output_str = output.to_string_lossy().into_owned();

    // Primary pass: frame-accurate fast re-encode with +faststart for instant playback & exact trim boundaries
    let mut primary_args: Vec<String> = vec![
        "-y".into(),
        "-ss".into(),
        start_arg.clone(),
        "-i".into(),
        input_str.clone(),
        "-t".into(),
        dur_arg.clone(),
    ];
    if audio_only || matches!(ext_lower, "mp3" | "m4a" | "wav" | "opus" | "flac" | "aac") {
        primary_args.push("-vn".into());
        if ext_lower == "mp3" {
            primary_args.extend(["-c:a".into(), "libmp3lame".into(), "-q:a".into(), "2".into()]);
        } else if matches!(ext_lower, "m4a" | "aac") {
            primary_args.extend(["-c:a".into(), "aac".into(), "-b:a".into(), "192k".into()]);
        } else {
            primary_args.extend(["-c:a".into(), "copy".into()]);
        }
    } else if matches!(ext_lower, "mp4" | "m4v" | "mov") {
        primary_args.extend([
            "-map".into(),
            "0:v:0".into(),
            "-map".into(),
            "0:a?".into(),
            "-c:v".into(),
            "libx264".into(),
            "-preset".into(),
            "veryfast".into(),
            "-crf".into(),
            "19".into(),
            "-pix_fmt".into(),
            "yuv420p".into(),
            "-c:a".into(),
            "aac".into(),
            "-b:a".into(),
            "192k".into(),
            "-movflags".into(),
            "+faststart".into(),
        ]);
    } else {
        primary_args.extend(["-c".into(), "copy".into(), "-avoid_negative_ts".into(), "make_zero".into()]);
    }
    primary_args.push(output_str.clone());

    if run_cmd(&primary_args).is_ok() {
        return Ok(());
    }
    let _ = fs::remove_file(output);

    // Fallback pass: fast stream copy in case the container uses an unusual codec
    let fallback_args: Vec<String> = vec![
        "-y".into(),
        "-ss".into(),
        start_arg,
        "-i".into(),
        input_str,
        "-t".into(),
        dur_arg,
        "-c".into(),
        "copy".into(),
        "-avoid_negative_ts".into(),
        "make_zero".into(),
        output_str,
    ];
    run_cmd(&fallback_args)
}

fn replace_file_with_retry(src: &Path, dest: &Path) -> Result<(), String> {
    let mut last_err = String::new();
    for attempt in 0..8u8 {
        if attempt > 0 {
            std::thread::sleep(Duration::from_millis(120));
        }
        #[cfg(windows)]
        {
            if dest.exists() {
                if let Err(e) = fs::remove_file(dest) {
                    last_err = e.to_string();
                    continue;
                }
            }
        }
        match fs::rename(src, dest) {
            Ok(()) => return Ok(()),
            Err(e) => last_err = e.to_string(),
        }
    }
    Err(format!("Could not update clip file on disk (close any external player using it): {last_err}"))
}

/// Trims a Library video/audio clip via bundled FFmpeg, either replacing it in-place
/// or saving as a new trimmed clip, and updates `library.json` immediately.
pub fn trim_library_video_native(
    target: &str,
    start_secs: f64,
    end_secs: f64,
    replace_original: bool,
    settings: &AppSettings,
    ffmpeg_path: Option<&Path>,
    ffprobe_path: Option<&Path>,
) -> Result<(LibraryVideo, LibrarySyncPayload), String> {
    if !start_secs.is_finite() || !end_secs.is_finite() || start_secs < 0.0 || end_secs <= start_secs {
        return Err("Invalid trim range. End time must be greater than start time.".into());
    }
    let trim_duration = end_secs - start_secs;
    if trim_duration < 0.5 {
        return Err("Trimmed clip must be at least 0.5 seconds long.".into());
    }

    let target_trim = target.trim();
    if target_trim.is_empty() {
        return Err("No video selected to trim.".into());
    }

    let idx_path = library_index_path();
    let original_item = {
        let _guard = LIBRARY_IO_LOCK
            .lock()
            .map_err(|_| "Library lock poisoned.".to_string())?;
        let existing = load_index_unlocked(&idx_path);
        let norm_target = normalize_path_key(target_trim);
        existing
            .into_iter()
            .find(|v| v.id == target_trim || normalize_path_key(&v.file_path) == norm_target)
            .ok_or_else(|| "Selected clip was not found in your library.".to_string())?
    };

    let input_path = PathBuf::from(&original_item.file_path);
    if !input_path.is_file() {
        return Err("This video file no longer exists on disk.".into());
    }
    if !is_allowed_media_extension(&input_path) {
        return Err("Unsupported media format for trimming.".into());
    }

    let ffmpeg_bin: PathBuf = ffmpeg_path
        .filter(|p| p.is_file())
        .map(|p| p.to_path_buf())
        .unwrap_or_else(|| {
            #[cfg(windows)]
            {
                PathBuf::from("ffmpeg.exe")
            }
            #[cfg(not(windows))]
            {
                PathBuf::from("ffmpeg")
            }
        });

    let ext_lower = input_path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_else(|| if original_item.audio_only { "mp3".into() } else { "mp4".into() });

    let parent = input_path.parent().unwrap_or_else(|| Path::new("."));
    let tmp_output = parent.join(format!(
        ".clip-trim-{}.{ext_lower}",
        uuid::Uuid::new_v4().simple()
    ));

    if let Err(err) = run_ffmpeg_trim(
        &ffmpeg_bin,
        &input_path,
        &tmp_output,
        start_secs,
        trim_duration,
        original_item.audio_only,
        &ext_lower,
    ) {
        let _ = fs::remove_file(&tmp_output);
        return Err(format!("Could not trim clip: {err}"));
    }

    let final_path = if replace_original {
        if let Err(err) = replace_file_with_retry(&tmp_output, &input_path) {
            let _ = fs::remove_file(&tmp_output);
            return Err(err);
        }
        input_path.clone()
    } else {
        let dest = unique_trimmed_output_path(&input_path);
        if let Err(err) = fs::rename(&tmp_output, &dest) {
            let _ = fs::remove_file(&tmp_output);
            return Err(format!("Could not save trimmed clip: {err}"));
        }
        dest
    };

    let probed = probe_media_metadata(&final_path, ffprobe_path);
    let new_size = fs::metadata(&final_path).map(|m| m.len()).unwrap_or(0);
    let new_duration = probed
        .duration_secs
        .or_else(|| Some((trim_duration.round() as u64).max(1)));
    let trim_label = format!("{} – {}", format_trim_clock(start_secs), format_trim_clock(end_secs));

    let _guard = LIBRARY_IO_LOCK
        .lock()
        .map_err(|_| "Library lock poisoned.".to_string())?;
    let mut items = load_index_unlocked(&idx_path);

    let updated_video = if replace_original {
        let mut updated = original_item.clone();
        updated.duration_secs = new_duration;
        updated.file_size_bytes = new_size;
        if probed.width.is_some() {
            updated.width = probed.width;
        }
        if probed.height.is_some() {
            updated.height = probed.height;
        }
        if updated.width.is_some() && updated.height.is_some() && !updated.audio_only {
            updated.resolution = format_resolution_from_dims(updated.width, updated.height, false);
        }
        updated.trim_label = Some(trim_label);
        if let Some(slot) = items.iter_mut().find(|v| v.id == updated.id) {
            *slot = updated.clone();
        } else {
            items.insert(0, updated.clone());
        }
        updated
    } else {
        let file_name = final_path
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_else(|| original_item.file_name.clone());
        let title = format!("{} (Trimmed)", original_item.title);
        let width = probed.width.or(original_item.width);
        let height = probed.height.or(original_item.height);
        let resolution = if original_item.audio_only {
            original_item.resolution.clone()
        } else if width.is_some() && height.is_some() {
            format_resolution_from_dims(width, height, false)
        } else {
            original_item.resolution.clone()
        };
        let created = LibraryVideo {
            id: format!("lib-{}", uuid::Uuid::new_v4()),
            title,
            file_name,
            file_path: final_path.to_string_lossy().into_owned(),
            folder: if original_item.folder.trim().is_empty() {
                settings.download_folder.clone()
            } else {
                original_item.folder.clone()
            },
            slot_index: original_item.slot_index,
            slot_name: original_item.slot_name.clone(),
            source_url: original_item.source_url.clone(),
            platform: original_item.platform.clone(),
            quality: original_item.quality.clone(),
            resolution,
            width,
            height,
            duration_secs: new_duration,
            file_size_bytes: new_size,
            format: original_item.format.clone(),
            codec: original_item.codec.clone(),
            audio_only: original_item.audio_only,
            editor_ready: original_item.editor_ready,
            trim_label: Some(trim_label),
            thumbnail_url: original_item.thumbnail_url.clone(),
            downloaded_at: current_iso_utc(),
        };
        items.insert(0, created.clone());
        if items.len() > 500 {
            items.truncate(500);
        }
        created
    };

    save_index_unlocked(&idx_path, &items)?;
    let payload = LibrarySyncPayload {
        items,
        removed_ids: Vec::new(),
        removed_paths: Vec::new(),
    };
    Ok((updated_video, payload))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn build_synthetic_mp4_v0(timescale: u32, duration: u32) -> Vec<u8> {
        let mut ftyp = Vec::new();
        ftyp.extend_from_slice(&16u32.to_be_bytes());
        ftyp.extend_from_slice(b"ftyp");
        ftyp.extend_from_slice(b"isom\0\0\x02\0");

        let mut mvhd_payload = vec![0u8; 20];
        mvhd_payload[0] = 0; // version 0
        mvhd_payload[12..16].copy_from_slice(&timescale.to_be_bytes());
        mvhd_payload[16..20].copy_from_slice(&duration.to_be_bytes());

        let mvhd_size = (8 + mvhd_payload.len()) as u32;
        let mut mvhd = Vec::new();
        mvhd.extend_from_slice(&mvhd_size.to_be_bytes());
        mvhd.extend_from_slice(b"mvhd");
        mvhd.extend_from_slice(&mvhd_payload);

        let moov_size = (8 + mvhd.len()) as u32;
        let mut moov = Vec::new();
        moov.extend_from_slice(&moov_size.to_be_bytes());
        moov.extend_from_slice(b"moov");
        moov.extend_from_slice(&mvhd);

        let mut out = ftyp;
        out.extend_from_slice(&moov);
        out
    }

    fn build_synthetic_mp4_v1(timescale: u32, duration: u64) -> Vec<u8> {
        let mut mvhd_payload = vec![0u8; 32];
        mvhd_payload[0] = 1; // version 1
        mvhd_payload[20..24].copy_from_slice(&timescale.to_be_bytes());
        mvhd_payload[24..32].copy_from_slice(&duration.to_be_bytes());

        let mvhd_size = (8 + mvhd_payload.len()) as u32;
        let mut mvhd = Vec::new();
        mvhd.extend_from_slice(&mvhd_size.to_be_bytes());
        mvhd.extend_from_slice(b"mvhd");
        mvhd.extend_from_slice(&mvhd_payload);

        let moov_size = (8 + mvhd.len()) as u32;
        let mut moov = Vec::new();
        moov.extend_from_slice(&moov_size.to_be_bytes());
        moov.extend_from_slice(b"moov");
        moov.extend_from_slice(&mvhd);
        moov
    }

    #[test]
    fn probes_mp4_mvhd_v0_and_v1_duration_safely() {
        let dir = std::env::temp_dir().join(format!("clip-mp4-{}", uuid::Uuid::new_v4().simple()));
        fs::create_dir_all(&dir).unwrap();

        let p0 = dir.join("sample_v0.mp4");
        fs::write(&p0, build_synthetic_mp4_v0(1000, 125_400)).unwrap();
        assert_eq!(probe_mp4_duration_secs(&p0), Some(125));

        let p1 = dir.join("sample_v1.mp4");
        fs::write(&p1, build_synthetic_mp4_v1(90_000, 10_800_000)).unwrap();
        assert_eq!(probe_mp4_duration_secs(&p1), Some(120));

        let corrupt = dir.join("corrupt.mp4");
        fs::write(&corrupt, b"not-a-valid-mp4-container").unwrap();
        assert_eq!(probe_mp4_duration_secs(&corrupt), None);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn parses_ffprobe_key_value_output() {
        let sample = "width=1920\nheight=1080\nduration=74.620000\n";
        let meta = parse_ffprobe_output(sample);
        assert_eq!(meta.duration_secs, Some(75));
        assert_eq!(meta.width, Some(1920));
        assert_eq!(meta.height, Some(1080));
    }

    #[test]
    fn formats_windows_explorer_paths_and_trim_clocks_cleanly() {
        assert_eq!(
            format_windows_explorer_path(Path::new(r"\\?\C:\Users\Demo/Downloads/Clip Downloader/clip.mp4")),
            r"C:\Users\Demo\Downloads\Clip Downloader\clip.mp4"
        );
        assert_eq!(
            format_windows_explorer_path(Path::new(r"\\?\UNC\server\share\Clip Downloader\a.mp4")),
            r"\\server\share\Clip Downloader\a.mp4"
        );
        assert_eq!(format_trim_clock(5.2), "00:05");
        assert_eq!(format_trim_clock(125.9), "02:05");
        assert_eq!(format_trim_clock(3665.0), "1:01:05");
    }

    #[test]
    fn resolves_existing_media_path_across_remuxed_extensions_and_fallback_folder() {
        let dir = std::env::temp_dir().join(format!("clip-resolve-{}", uuid::Uuid::new_v4().simple()));
        fs::create_dir_all(&dir).unwrap();
        let final_mp4 = dir.join("Best, Clip [abc].mp4");
        fs::write(&final_mp4, b"video").unwrap();

        let pre_remux = dir.join("Best, Clip [abc].webm");
        let resolved = resolve_existing_media_path(&pre_remux.to_string_lossy(), None);
        assert_eq!(resolved.as_deref(), Some(final_mp4.as_path()));

        let moved_hint = std::env::temp_dir().join("nonexistent-dir").join("Best, Clip [abc].mp4");
        let resolved_fb = resolve_existing_media_path(
            &moved_hint.to_string_lossy(),
            Some(&dir.to_string_lossy()),
        );
        assert_eq!(resolved_fb.as_deref(), Some(final_mp4.as_path()));

        let _ = fs::remove_dir_all(&dir);
    }
}
