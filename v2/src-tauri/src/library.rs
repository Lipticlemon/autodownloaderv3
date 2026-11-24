use crate::settings::AppSettings;
use serde::{Deserialize, Serialize};
use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Mutex;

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
    let ffprobe_bin = crate::engine::resolve_runtime_tool(None, "ffprobe.exe");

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
                let probed = probe_media_metadata(p, ffprobe_bin.as_deref());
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

pub fn open_folder_native(folder: &str) -> Result<(), String> {
    let verified = ensure_folder_exists(folder)?;
    #[cfg(target_os = "windows")]
    {
        Command::new("explorer")
            .arg(&verified)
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

pub fn reveal_in_explorer_native(file_path: &str) -> Result<(), String> {
    let path = PathBuf::from(file_path.trim());
    if !path.exists() {
        if let Some(parent) = path.parent() {
            return open_folder_native(&parent.to_string_lossy());
        }
        return Err("File no longer exists on disk.".into());
    }
    #[cfg(target_os = "windows")]
    {
        let select_arg = format!("/select,{}", path.to_string_lossy());
        Command::new("explorer")
            .arg(select_arg)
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
    let path = PathBuf::from(file_path.trim());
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
        Command::new("explorer")
            .arg(&path)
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
}
