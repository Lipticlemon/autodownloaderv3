use crate::settings::AppSettings;
use serde::{Deserialize, Serialize};
use std::fs;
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

pub fn sync_library_with_disk() -> LibrarySyncPayload {
    let Ok(_guard) = LIBRARY_IO_LOCK.lock() else {
        return LibrarySyncPayload {
            items: Vec::new(),
            removed_ids: Vec::new(),
            removed_paths: Vec::new(),
        };
    };
    let idx_path = library_index_path();
    let existing = load_index_unlocked(&idx_path);
    let mut kept = Vec::with_capacity(existing.len());
    let mut removed_ids = Vec::new();
    let mut removed_paths = Vec::new();
    let mut changed = false;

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

    LibrarySyncPayload {
        items: kept,
        removed_ids,
        removed_paths,
    }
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
        use std::os::windows::process::CommandExt;
        Command::new("cmd")
            .args(["/C", "start", "", &path.to_string_lossy()])
            .creation_flags(0x08000000)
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
