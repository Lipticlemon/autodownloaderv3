use crate::library::{self, LibraryVideo};
use crate::license::{is_session_verified, take_referral_download_permit};
use crate::updater_guard;
use crate::vault::{self, AvTool, CoreJobPayload};
use obfstr::obfstring;
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs::{self, OpenOptions};
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager};

static FREE_DOWNLOAD_IN_FLIGHT: AtomicBool = AtomicBool::new(false);

struct FreeDownloadGuard;
impl Drop for FreeDownloadGuard {
    fn drop(&mut self) {
        FREE_DOWNLOAD_IN_FLIGHT.store(false, Ordering::SeqCst);
    }
}

#[allow(dead_code)]
pub fn engine_manifest_url() -> String {
    obfstring!("https://autodownloader-r2.digital-world-9896a4.workers.dev/engine/latest.json")
}

#[derive(Debug, Clone, Deserialize)]
pub struct DownloadRequest {
    pub id: String,
    pub url: String,
    pub folder: String,
    #[serde(default)]
    pub slot_index: Option<usize>,
    #[serde(default)]
    pub slot_name: Option<String>,
    pub quality: String,
    pub audio_only: bool,
    pub playlist: bool,
    pub file_name: Option<String>,
    #[serde(default)]
    pub trim_start: Option<String>,
    #[serde(default)]
    pub trim_end: Option<String>,
    #[serde(default)]
    pub editor_ready: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct ProgressPayload {
    pub id: String,
    pub stage: String,
    pub detail: String,
    pub percent: Option<f64>,
    pub output_path: Option<String>,
    pub completed_item: Option<LibraryVideo>,
}

#[derive(Default)]
pub struct ActiveDownloads {
    pub pids: Arc<Mutex<HashMap<String, u32>>>,
}

impl ActiveDownloads {
    pub fn cancel(&self, id: &str) -> bool {
        if let Ok(mut map) = self.pids.lock() {
            if let Some(pid) = map.remove(id) {
                kill_process_tree(pid);
                return true;
            }
        }
        false
    }
}

pub fn sanitize_engine_text(text: &str) -> String {
    let url_re = Regex::new(obfstring!("(?i)https?://\\S*(?:yt[-_]?dlp|youtube-dl)\\S*").as_str()).unwrap();
    let exe_re = Regex::new(obfstring!("(?i)(?:yt[-_]?dlp|clip-engine)\\.exe").as_str()).unwrap();
    let name_re = Regex::new(obfstring!("(?i)(?:yt[-_]?dlp|youtube-dl)").as_str()).unwrap();
    let rep_server = obfstring!("the update server");
    let rep_core = obfstring!("media core");
    let step1 = url_re.replace_all(text, rep_server.as_str());
    let step2 = exe_re.replace_all(&step1, rep_core.as_str());
    name_re.replace_all(&step2, rep_core.as_str()).into_owned()
}

pub fn validate_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.contains('\n') || trimmed.contains('\r') || trimmed.starts_with('-') {
        return Err("Enter a valid http:// or https:// video link.".into());
    }
    let parsed = reqwest::Url::parse(trimmed).map_err(|_| "Enter a valid http:// or https:// video link.".to_string())?;
    if (parsed.scheme() != "http" && parsed.scheme() != "https") || !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("Only standard http:// and https:// links without embedded credentials are allowed.".into());
    }
    Ok(parsed.to_string())
}

pub fn normalize_file_name(raw: Option<&str>) -> Result<Option<String>, String> {
    let Some(val) = raw else { return Ok(None); };
    let trimmed = val.trim().trim_end_matches(|c| c == '.' || c == ' ');
    if trimmed.is_empty() { return Ok(None); }
    if trimmed.len() > 120 { return Err("File name must be 120 characters or fewer.".into()); }
    let bad = ['<', '>', ':', '"', '/', '\\', '|', '?', '*', '\n', '\r'];
    if trimmed.chars().any(|c| bad.contains(&c)) || trimmed == "." || trimmed == ".." {
        return Err("File name contains characters Windows does not allow.".into());
    }
    let upper = trimmed.split('.').next().unwrap_or("").to_ascii_uppercase();
    let reserved = ["CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8", "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9"];
    if reserved.contains(&upper.as_str()) {
        return Err("That file name is reserved by Windows.".into());
    }
    Ok(Some(trimmed.to_string()))
}

pub fn parse_trim_timestamp(raw: &str) -> Result<u32, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 12 || !trimmed.bytes().all(|b| b.is_ascii_digit() || b == b':') {
        return Err("Use SS, MM:SS, or HH:MM:SS for trim timestamps (example: 01:30).".into());
    }
    let parts: Vec<&str> = trimmed.split(':').collect();
    if parts.is_empty() || parts.len() > 3 || parts.iter().any(|p| p.is_empty() || p.len() > 5) {
        return Err("Use SS, MM:SS, or HH:MM:SS for trim timestamps (example: 01:30).".into());
    }
    let nums: Vec<u32> = parts
        .iter()
        .map(|p| p.parse::<u32>().map_err(|_| "Use SS, MM:SS, or HH:MM:SS for trim timestamps.".to_string()))
        .collect::<Result<Vec<u32>, String>>()?;
    let total = match nums.as_slice() {
        [s] => *s,
        [m, s] => {
            if *s >= 60 {
                return Err("Seconds must be under 60 when using MM:SS.".into());
            }
            m.saturating_mul(60).saturating_add(*s)
        }
        [h, m, s] => {
            if *m >= 60 || *s >= 60 {
                return Err("Minutes and seconds must be under 60 when using HH:MM:SS.".into());
            }
            h.saturating_mul(3600)
                .saturating_add(m.saturating_mul(60))
                .saturating_add(*s)
        }
        _ => return Err("Use SS, MM:SS, or HH:MM:SS for trim timestamps.".into()),
    };
    if total > 86_399 {
        return Err("Trim timestamps must be under 24 hours.".into());
    }
    Ok(total)
}

pub fn validate_trim_range(start: Option<&str>, end: Option<&str>) -> Result<Option<(u32, u32)>, String> {
    let s = start.map(str::trim).filter(|v| !v.is_empty());
    let e = end.map(str::trim).filter(|v| !v.is_empty());
    match (s, e) {
        (None, None) => Ok(None),
        (Some(_), None) | (None, Some(_)) => {
            Err("Enter both a trim start time and a trim end time, or leave both blank.".into())
        }
        (Some(start_raw), Some(end_raw)) => {
            let start_sec = parse_trim_timestamp(start_raw)?;
            let end_sec = parse_trim_timestamp(end_raw)?;
            if end_sec <= start_sec {
                return Err("Trim end time must be after trim start time.".into());
            }
            Ok(Some((start_sec, end_sec)))
        }
    }
}

fn is_safe_policy_selector(raw: &str) -> bool {
    let t = raw.trim();
    !t.is_empty()
        && t.len() <= 140
        && !t.starts_with('-')
        && t.bytes().all(|b| {
            b.is_ascii_alphanumeric()
                || matches!(
                    b,
                    b'*' | b'+' | b'/' | b'[' | b']' | b'^' | b'=' | b'<' | b'>' | b'.' | b'_' | b':' | b'-' | b'{' | b'}'
                )
        })
}

pub fn build_video_format_selector(quality: &str, editor_ready: bool) -> String {
    let filter = match quality {
        "1080p" => obfstring!("[height<=1080]"),
        "720p" => obfstring!("[height<=720]"),
        _ => String::new(),
    };
    if let Some(policy) = crate::license::active_runtime_policy() {
        let tmpl = if editor_ready {
            policy.format_h264.as_str()
        } else {
            policy.format_standard.as_str()
        };
        if is_safe_policy_selector(tmpl) {
            return tmpl.replace("{filter}", &filter);
        }
    }
    if editor_ready {
        format!("bv*[vcodec^=avc1]{filter}+ba[ext=m4a]/b[ext=mp4]{filter}/b{filter}")
    } else {
        format!("bv*{filter}+ba/b{filter}")
    }
}

pub fn reserve_custom_name(folder: &Path, requested: &str) -> Result<(String, Option<PathBuf>), String> {
    if !folder.exists() {
        fs::create_dir_all(folder).map_err(|e| format!("Could not create download folder: {e}"))?;
    }
    for index in 1..=10000 {
        let candidate = if index == 1 { requested.to_string() } else { format!("{requested} ({index})") };
        let conflict = fs::read_dir(folder)
            .map_err(|e| e.to_string())?
            .filter_map(|e| e.ok())
            .any(|entry| {
                let name = entry.file_name().to_string_lossy().to_ascii_lowercase();
                let lower = candidate.to_ascii_lowercase();
                name == lower || name.starts_with(&format!("{lower}."))
            });
        if conflict { continue; }
        let lock_path = folder.join(format!("{candidate}.clip-reserve"));
        match OpenOptions::new().write(true).create_new(true).open(&lock_path) {
            Ok(_) => return Ok((candidate, Some(lock_path))),
            Err(_) => continue,
        }
    }
    Err("Too many files already use this name. Choose another file name.".into())
}

#[allow(dead_code)]
fn runtime_tool_candidates(app: Option<&AppHandle>, file_name: &str) -> Vec<PathBuf> {
    let mut candidates = Vec::new();
    let runtime_dir = obfstring!("runtime");
    let resources_dir = obfstring!("resources");

    if let Some(handle) = app {
        if let Ok(res_dir) = handle.path().resource_dir() {
            candidates.push(res_dir.join(&runtime_dir).join(file_name));
            candidates.push(res_dir.join(&resources_dir).join(&runtime_dir).join(file_name));
            candidates.push(res_dir.join(file_name));
        }
    }

    if let Ok(exe_path) = std::env::current_exe() {
        if let Some(exe_dir) = exe_path.parent() {
            candidates.push(exe_dir.join(&runtime_dir).join(file_name));
            candidates.push(exe_dir.join(&resources_dir).join(&runtime_dir).join(file_name));
            candidates.push(exe_dir.join(file_name));
        }
    }

    let local_app_data = dirs::data_local_dir().unwrap_or_else(|| PathBuf::from("."));
    candidates.push(
        local_app_data
            .join(obfstring!("Clip Downloader"))
            .join(&runtime_dir)
            .join(file_name),
    );
    candidates
}

#[allow(dead_code)]
pub fn resolve_runtime_tool(app: Option<&AppHandle>, file_name: &str) -> Option<PathBuf> {
    runtime_tool_candidates(app, file_name)
        .into_iter()
        .find(|p| p.is_file())
}

pub fn extract_clean_error_detail(last_stderr: Option<&str>) -> String {
    let Some(raw) = last_stderr else {
        return "Download failed. Open Engine details for more information.".into();
    };
    let clean = sanitize_engine_text(raw);
    let trimmed = clean.trim().strip_prefix("ERROR:").unwrap_or(clean.trim()).trim();
    if trimmed.is_empty() {
        return "Download failed. Open Engine details for more information.".into();
    }
    let lower = trimmed.to_ascii_lowercase();
    if lower.contains("confirm you're not a bot")
        || lower.contains("confirm you\u{2019}re not a bot")
        || lower.contains("--cookies-from-browser")
    {
        return "Download failed: YouTube temporarily requested bot verification for this video. Wait a moment and retry, or stay signed into YouTube in Firefox/Edge and try again.".into();
    }
    let truncated: String = trimmed.chars().take(220).collect();
    if trimmed.chars().count() > 220 {
        format!("Download failed: {truncated}…")
    } else {
        format!("Download failed: {truncated}")
    }
}

fn current_iso_utc() -> String {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);
    let days = secs.div_euclid(86_400);
    let rem = secs.rem_euclid(86_400);
    let hour = rem / 3600;
    let minute = (rem % 3600) / 60;
    let second = rem % 60;
    // Howard Hinnant civil-from-days algorithm
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = if m <= 2 { y + 1 } else { y };
    format!("{year:04}-{m:02}-{d:02}T{hour:02}:{minute:02}:{second:02}.000Z")
}

fn detect_platform_name(url: &str) -> String {
    if let Ok(parsed) = reqwest::Url::parse(url) {
        if let Some(host) = parsed.host_str() {
            let lower = host.to_ascii_lowercase();
            if lower.contains("youtube.com") || lower.contains("youtu.be") {
                return "YouTube".into();
            }
            if lower.contains("tiktok.com") {
                return "TikTok".into();
            }
            if lower.contains("instagram.com") {
                return "Instagram".into();
            }
            if lower.contains("x.com") || lower.contains("twitter.com") {
                return "X".into();
            }
            if lower.contains("twitch.tv") {
                return "Twitch".into();
            }
            return lower.trim_start_matches("www.").to_string();
        }
    }
    "Web".into()
}

fn format_resolution_label(width: Option<u32>, height: Option<u32>, audio_only: bool) -> String {
    if audio_only {
        return "Audio only".into();
    }
    match (width, height) {
        (Some(w), Some(h)) if w > 0 && h > 0 => {
            let short_side = w.min(h);
            let tag = if short_side >= 2160 {
                "4K".to_string()
            } else if short_side >= 1440 {
                "1440p".to_string()
            } else if short_side >= 1080 {
                "1080p".to_string()
            } else if short_side >= 720 {
                "720p".to_string()
            } else {
                format!("{short_side}p")
            };
            format!("{w}×{h} ({tag})")
        }
        _ => "Unknown".into(),
    }
}

fn parse_opt_u32(raw: Option<&&str>) -> Option<u32> {
    raw.and_then(|s| {
        let t = s.trim();
        if t.is_empty() || t == "NA" || t == "None" {
            None
        } else {
            t.parse::<f64>().ok().filter(|v| *v > 0.0).map(|v| v.round() as u32)
        }
    })
}

fn parse_opt_duration(raw: Option<&&str>) -> Option<u64> {
    let s = raw?.trim();
    if s.is_empty() || s == "NA" || s == "None" {
        return None;
    }
    if let Ok(secs_f) = s.parse::<f64>() {
        if secs_f.is_finite() && secs_f > 0.0 {
            return Some((secs_f.round() as u64).max(1));
        }
        return None;
    }
    let parts: Vec<&str> = s.split(':').collect();
    if parts.len() == 2 || parts.len() == 3 {
        let mut total: f64 = 0.0;
        for part in parts {
            let v = part.trim().parse::<f64>().ok()?;
            if !v.is_finite() || v < 0.0 {
                return None;
            }
            total = total * 60.0 + v;
        }
        if total > 0.0 {
            return Some((total.round() as u64).max(1));
        }
    }
    None
}

fn parse_opt_u64(raw: Option<&&str>) -> Option<u64> {
    raw.and_then(|s| {
        let t = s.trim();
        if t.is_empty() || t == "NA" || t == "None" {
            None
        } else {
            t.parse::<f64>().ok().filter(|v| *v >= 0.0).map(|v| v.round() as u64)
        }
    })
}

fn parse_opt_str(raw: Option<&&str>) -> Option<String> {
    raw.and_then(|s| {
        let t = s.trim();
        if t.is_empty() || t == "NA" || t == "None" {
            None
        } else {
            Some(t.to_string())
        }
    })
}

fn format_codec_label(vcodec: Option<&str>, acodec: Option<&str>, audio_only: bool) -> String {
    if audio_only {
        return "MP3 Audio".into();
    }
    let vc = vcodec.unwrap_or("").to_ascii_lowercase();
    let v_short = if vc.starts_with("avc1") || vc.contains("h264") {
        "H.264"
    } else if vc.starts_with("av01") {
        "AV1"
    } else if vc.starts_with("vp9") || vc.starts_with("vp09") {
        "VP9"
    } else if vc.starts_with("hev1") || vc.starts_with("hvc1") {
        "HEVC"
    } else {
        ""
    };
    let ac = acodec.unwrap_or("").to_ascii_lowercase();
    let a_short = if ac.starts_with("mp4a") || ac.contains("aac") {
        "AAC"
    } else if ac.contains("opus") {
        "Opus"
    } else if ac.contains("mp3") {
        "MP3"
    } else {
        ""
    };
    match (v_short.is_empty(), a_short.is_empty()) {
        (false, false) => format!("{v_short} / {a_short}"),
        (false, true) => v_short.into(),
        (true, false) => a_short.into(),
        (true, true) => "MP4".into(),
    }
}

fn parse_gui_meta_line(
    rest: &str,
    req: &DownloadRequest,
    clean_url: &str,
    trim_label: Option<String>,
    trim_range: Option<(u32, u32)>,
    ffprobe_path: Option<&Path>,
) -> Option<LibraryVideo> {
    let parts: Vec<&str> = rest.splitn(10, '\t').collect();
    let raw_filepath = parse_opt_str(parts.first())?;
    let resolved_path = library::resolve_existing_media_path(&raw_filepath, Some(&req.folder))
        .unwrap_or_else(|| PathBuf::from(&raw_filepath));
    let filepath = if cfg!(target_os = "windows") {
        library::format_windows_explorer_path(&resolved_path)
    } else {
        resolved_path.to_string_lossy().into_owned()
    };
    let path_obj = Path::new(&filepath);
    let file_name = path_obj
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| filepath.clone());
    let mut width = parse_opt_u32(parts.get(1));
    let mut height = parse_opt_u32(parts.get(2));
    let mut duration_secs = parse_opt_duration(parts.get(3));

    let needs_probe = trim_range.is_some()
        || duration_secs.is_none()
        || (!req.audio_only && (width.is_none() || height.is_none()));
    if needs_probe && path_obj.is_file() {
        let probed = library::probe_media_metadata(path_obj, ffprobe_path);
        if trim_range.is_some() {
            if let Some(actual_secs) = probed.duration_secs {
                duration_secs = Some(actual_secs);
            }
        } else if duration_secs.is_none() {
            duration_secs = probed.duration_secs;
        }
        if width.is_none() {
            width = probed.width;
        }
        if height.is_none() {
            height = probed.height;
        }
    }
    if let Some((start_secs, end_secs)) = trim_range {
        let expected_trim_secs = u64::from(end_secs.saturating_sub(start_secs));
        if duration_secs.is_none() || duration_secs.unwrap_or(0) > expected_trim_secs.saturating_add(5) {
            duration_secs = Some(expected_trim_secs.max(1));
        }
    }

    let reported_size = parse_opt_u64(parts.get(4)).unwrap_or(0);
    let actual_size = fs::metadata(path_obj).map(|m| m.len()).unwrap_or(reported_size);
    let ext = parse_opt_str(parts.get(5))
        .or_else(|| path_obj.extension().map(|e| e.to_string_lossy().into_owned()))
        .unwrap_or_else(|| if req.audio_only { "mp3".into() } else { "mp4".into() })
        .to_ascii_uppercase();
    let thumb = parse_opt_str(parts.get(6)).filter(|u| u.starts_with("https://") || u.starts_with("http://"));
    let vcodec = parse_opt_str(parts.get(7));
    let acodec = parse_opt_str(parts.get(8));
    let title = parse_opt_str(parts.get(9))
        .or_else(|| req.file_name.clone())
        .unwrap_or_else(|| {
            path_obj
                .file_stem()
                .map(|s| s.to_string_lossy().into_owned())
                .unwrap_or_else(|| file_name.clone())
        });

    let slot_index = req.slot_index.unwrap_or(0).min(4);
    let slot_name = req
        .slot_name
        .clone()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| format!("Slot {}", slot_index + 1));

    Some(LibraryVideo {
        id: format!("lib-{}", uuid::Uuid::new_v4()),
        title,
        file_name,
        file_path: filepath,
        folder: req.folder.clone(),
        slot_index,
        slot_name,
        source_url: clean_url.to_string(),
        platform: detect_platform_name(clean_url),
        quality: if req.audio_only { "MP3 Audio".into() } else { req.quality.clone() },
        resolution: format_resolution_label(width, height, req.audio_only),
        width,
        height,
        duration_secs,
        file_size_bytes: actual_size,
        format: ext,
        codec: format_codec_label(vcodec.as_deref(), acodec.as_deref(), req.audio_only),
        audio_only: req.audio_only,
        editor_ready: !req.audio_only && req.editor_ready,
        trim_label,
        thumbnail_url: thumb,
        downloaded_at: current_iso_utc(),
    })
}

pub fn run_download(app: AppHandle, active: Arc<Mutex<HashMap<String, u32>>>, req: DownloadRequest) -> Result<(), String> {
    // Hard security gates: refuse downloads on outdated or tampered binaries even if UI is bypassed
    updater_guard::ensure_not_locked()?;
    crate::security::verify_runtime_integrity()?;

    let download_started_at = std::time::SystemTime::now();
    let url = validate_url(&req.url)?;
    let folder = PathBuf::from(&req.folder);
    let custom = normalize_file_name(req.file_name.as_deref())?;
    let trim_range = validate_trim_range(req.trim_start.as_deref(), req.trim_end.as_deref())?;

    let is_licensed = is_session_verified();
    let _free_guard: Option<FreeDownloadGuard> = if is_licensed {
        None
    } else {
        if req.playlist {
            return Err("Playlist downloads require an active license key. Free clips apply to single videos only.".into());
        }
        if FREE_DOWNLOAD_IN_FLIGHT
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .is_err()
        {
            return Err("Only one free clip download can run at a time.".into());
        }
        let guard = FreeDownloadGuard;
        take_referral_download_permit(&url)?;
        Some(guard)
    };
    let allow_playlist = is_licensed && req.playlist;
    let trim_label = trim_range.map(|(s, e)| {
        let fmt = |v: u32| {
            let h = v / 3600;
            let m = (v % 3600) / 60;
            let sec = v % 60;
            if h > 0 { format!("{h:02}:{m:02}:{sec:02}") } else { format!("{m:02}:{sec:02}") }
        };
        format!("{} - {}", fmt(s), fmt(e))
    });

    if !folder.exists() {
        fs::create_dir_all(&folder).map_err(|e| format!("Could not create download folder: {e}"))?;
    }

    let (template, lock_path) = match custom {
        Some(name) if !allow_playlist => {
            let (reserved, lock) = reserve_custom_name(&folder, &name)?;
            (format!("{}.%(ext)s", reserved.replace('%', "%%")), lock)
        }
        Some(name) => (format!("{} - %(playlist_index)03d [%(id).80B].%(ext)s", name.replace('%', "%%")), None),
        None => ("%(title).180B [%(id)s].%(ext)s".into(), None),
    };

    let active_policy = crate::license::active_runtime_policy();
    let expected_engine_sha = active_policy
        .as_ref()
        .and_then(|p| p.engine_sha256.clone())
        .or_else(updater_guard::signed_engine_sha256);

    let engine_guard = match vault::materialize_engine_for_job(Some(&app), expected_engine_sha.as_deref()) {
        Ok(guard) => guard,
        Err(err) => {
            if let Some(lock) = lock_path { let _ = fs::remove_file(lock); }
            return Err(err);
        }
    };

    let ffmpeg_path = vault::resolve_av_tool(Some(&app), AvTool::Ffmpeg);
    let ffprobe_path = vault::resolve_av_tool(Some(&app), AvTool::Ffprobe);

    let max_fragments = active_policy
        .as_ref()
        .map(|p| p.max_fragments.clamp(1, 8))
        .unwrap_or(4);

    let format_selector = if req.audio_only {
        "bestaudio/best".to_string()
    } else {
        build_video_format_selector(req.quality.as_str(), req.editor_ready)
    };

    let job_payload = CoreJobPayload {
        url: url.clone(),
        folder: req.folder.clone(),
        template,
        audio_only: req.audio_only,
        allow_playlist,
        format_selector,
        max_fragments,
        max_downloads: if is_licensed { None } else { Some(1) },
        playlist_items: if is_licensed { None } else { Some("1".into()) },
        trim_start: trim_range.map(|(s, _)| s),
        trim_end: trim_range.map(|(_, e)| e),
        ffmpeg_dir: ffmpeg_path
            .as_ref()
            .and_then(|p| p.parent())
            .map(|d| d.to_string_lossy().into_owned()),
    };

    let signed_envelope = match vault::build_signed_job_envelope(&job_payload) {
        Ok(env) => env,
        Err(err) => {
            if let Some(lock) = lock_path { let _ = fs::remove_file(lock); }
            return Err(err);
        }
    };

    // Launch with ZERO command-line arguments and private hidden TEMP/TMP directory
    let mut cmd = Command::new(&engine_guard.exe_path);
    cmd.env("TEMP", &engine_guard.private_temp_dir)
        .env("TMP", &engine_guard.private_temp_dir)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }

    let mut child = cmd.spawn().map_err(|e| {
        if let Some(ref lock) = lock_path { let _ = fs::remove_file(lock); }
        format!("Could not start media core: {e}")
    })?;

    if let Some(mut child_stdin) = child.stdin.take() {
        let _ = child_stdin.write_all(signed_envelope.as_bytes());
        let _ = child_stdin.flush();
    }

    let pid = child.id();
    if let Ok(mut map) = active.lock() { map.insert(req.id.clone(), pid); }

    let last_stderr_error: Arc<Mutex<Option<String>>> = Arc::new(Mutex::new(None));
    let stderr_handle = child.stderr.take().map(|stderr| {
        let app_clone = app.clone();
        let req_id = req.id.clone();
        let err_slot = Arc::clone(&last_stderr_error);
        std::thread::spawn(move || {
            let reader = BufReader::new(stderr);
            for line in reader.lines().map_while(Result::ok) {
                let clean = sanitize_engine_text(&line);
                let trimmed = clean.trim();
                if trimmed.is_empty() {
                    continue;
                }
                let _ = app_clone.emit("download-log", serde_json::json!({ "id": req_id, "line": trimmed }));
                if let Ok(mut slot) = err_slot.lock() {
                    if trimmed.starts_with("ERROR:") || slot.is_none() {
                        *slot = Some(trimmed.to_string());
                    }
                }
            }
        })
    });

    let mut last_completed_item: Option<LibraryVideo> = None;
    let mut completed_files_count: u32 = 0;

    if let Some(stdout) = child.stdout.take() {
        let reader = BufReader::new(stdout);
        for line in reader.lines().map_while(Result::ok) {
            if let Some(rest) = line.strip_prefix("GUI_META\t") {
                if !is_licensed && completed_files_count >= 1 {
                    kill_process_tree(pid);
                    break;
                }
                if let Some(video) = parse_gui_meta_line(
                    rest,
                    &req,
                    &url,
                    trim_label.clone(),
                    trim_range,
                    ffprobe_path.as_deref(),
                ) {
                    let _ = library::record_downloaded_video(video.clone());
                    last_completed_item = Some(video);
                    completed_files_count = completed_files_count.saturating_add(1);
                }
                continue;
            }
            let clean = sanitize_engine_text(&line);
            if let Some(rest) = clean.strip_prefix("GUI_PROGRESS|") {
                let parts: Vec<&str> = rest.split('|').collect();
                let pct = parts.first().and_then(|p| p.trim().trim_end_matches('%').parse::<f64>().ok());
                let detail = format!("{}  {}", parts.get(1).unwrap_or(&"").trim(), parts.get(2).unwrap_or(&"").trim()).trim().to_string();
                let _ = app.emit("download-progress", ProgressPayload {
                    id: req.id.clone(),
                    stage: "Downloading".into(),
                    detail,
                    percent: pct,
                    output_path: None,
                    completed_item: None,
                });
            } else {
                let _ = app.emit("download-log", serde_json::json!({ "id": req.id, "line": clean }));
            }
        }
    }

    if let Some(handle) = stderr_handle {
        let _ = handle.join();
    }

    let status = child.wait().map_err(|e| e.to_string())?;
    drop(engine_guard);
    if let Ok(mut map) = active.lock() { map.remove(&req.id); }
    if let Some(lock) = lock_path { let _ = fs::remove_file(lock); }

    let capped_single_free_ok =
        !is_licensed && completed_files_count == 1 && status.code() == Some(101);
    if status.success() || capped_single_free_ok {
        if last_completed_item.is_none() {
            if let Some(recovered) = recover_newest_saved_media(
                &folder,
                download_started_at,
                &req,
                &url,
                trim_label.clone(),
                ffprobe_path.as_deref(),
            ) {
                let _ = library::record_downloaded_video(recovered.clone());
                last_completed_item = Some(recovered);
                completed_files_count = completed_files_count.max(1);
            }
        }
        if is_licensed {
            crate::license::enqueue_licensed_download(completed_files_count.max(1));
        }
        let output_path = last_completed_item
            .as_ref()
            .map(|v| v.file_path.clone())
            .unwrap_or_else(|| req.folder.clone());
        let _ = app.emit("download-progress", ProgressPayload {
            id: req.id.clone(),
            stage: "Completed".into(),
            detail: "Saved to download folder.".into(),
            percent: Some(100.0),
            output_path: Some(output_path),
            completed_item: last_completed_item,
        });
        let sync_payload = library::sync_library_with_disk();
        let _ = app.emit("library-synced", sync_payload);
        Ok(())
    } else {
        if is_licensed && completed_files_count > 0 {
            crate::license::enqueue_licensed_download(completed_files_count);
        }
        let err_detail = last_stderr_error.lock().ok().and_then(|g| g.clone());
        Err(extract_clean_error_detail(err_detail.as_deref()))
    }
}

fn recover_newest_saved_media(
    folder: &Path,
    started_at: std::time::SystemTime,
    req: &DownloadRequest,
    clean_url: &str,
    trim_label: Option<String>,
    ffprobe_path: Option<&Path>,
) -> Option<LibraryVideo> {
    let entries = fs::read_dir(folder).ok()?;
    let threshold = started_at.checked_sub(Duration::from_secs(3)).unwrap_or(started_at);
    let mut best: Option<(std::time::SystemTime, PathBuf, u64)> = None;
    for entry in entries.flatten() {
        let p = entry.path();
        if !p.is_file() {
            continue;
        }
        let ext = p
            .extension()
            .and_then(|e| e.to_str())
            .map(|s| s.to_ascii_lowercase())
            .unwrap_or_default();
        if !matches!(ext.as_str(), "mp4" | "mp3" | "m4a" | "mkv" | "webm" | "mov") {
            continue;
        }
        if let Some(name) = p.file_name().and_then(|n| n.to_str()) {
            if name.starts_with(".clip-trim-") || name.ends_with(".part") || name.ends_with(".ytdl") {
                continue;
            }
        }
        let meta = fs::metadata(&p).ok()?;
        let modified = meta.modified().unwrap_or(std::time::SystemTime::UNIX_EPOCH);
        if modified < threshold {
            continue;
        }
        if best.as_ref().map(|(t, _, _)| modified > *t).unwrap_or(true) {
            best = Some((modified, p, meta.len()));
        }
    }
    let (_, path_buf, size_bytes) = best?;
    let filepath = if cfg!(target_os = "windows") {
        library::format_windows_explorer_path(&path_buf)
    } else {
        path_buf.to_string_lossy().into_owned()
    };
    let file_name = path_buf
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| filepath.clone());
    let title = req.file_name.clone().unwrap_or_else(|| {
        path_buf
            .file_stem()
            .map(|s| s.to_string_lossy().into_owned())
            .unwrap_or_else(|| file_name.clone())
    });
    let probed = library::probe_media_metadata(&path_buf, ffprobe_path);
    let ext = path_buf
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or(if req.audio_only { "mp3" } else { "mp4" })
        .to_ascii_uppercase();
    let slot_index = req.slot_index.unwrap_or(0).min(4);
    let slot_name = req
        .slot_name
        .clone()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| format!("Slot {}", slot_index + 1));

    Some(LibraryVideo {
        id: format!("lib-{}", uuid::Uuid::new_v4()),
        title,
        file_name,
        file_path: filepath,
        folder: req.folder.clone(),
        slot_index,
        slot_name,
        source_url: clean_url.to_string(),
        platform: detect_platform_name(clean_url),
        quality: if req.audio_only { "MP3 Audio".into() } else { req.quality.clone() },
        resolution: format_resolution_label(probed.width, probed.height, req.audio_only),
        width: probed.width,
        height: probed.height,
        duration_secs: probed.duration_secs,
        file_size_bytes: size_bytes,
        format: ext,
        codec: if req.audio_only { "MP3 Audio".into() } else { "H.264 / AAC".into() },
        audio_only: req.audio_only,
        editor_ready: !req.audio_only && req.editor_ready,
        trim_label,
        thumbnail_url: None,
        downloaded_at: current_iso_utc(),
    })
}

fn kill_process_tree(pid: u32) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let _ = Command::new("taskkill")
            .args(["/PID", &pid.to_string(), "/T", "/F"])
            .creation_flags(0x08000000)
            .output();
    }
    #[cfg(not(windows))]
    {
        let _ = pid;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitizes_upstream_strings_and_urls() {
        let cleaned = sanitize_engine_text("ERROR: yt-dlp.exe failed at https://github.com/yt-dlp/yt-dlp/releases");
        assert!(!cleaned.to_ascii_lowercase().contains("yt-dlp"));
        assert!(!cleaned.to_ascii_lowercase().contains("clip-engine"));
        assert!(cleaned.contains("media core"));
        assert!(cleaned.contains("the update server"));
    }

    #[test]
    fn rejects_unsafe_urls_and_reserved_names() {
        assert!(validate_url("file:///C:/Windows/win.ini").is_err());
        assert!(validate_url("--exec calc.exe").is_err());
        assert!(validate_url("https://example.com/watch?v=1").is_ok());
        assert!(normalize_file_name(Some("CON")).is_err());
        assert!(normalize_file_name(Some("my clip")).unwrap().as_deref() == Some("my clip"));
    }

    #[test]
    fn atomic_reservation_prevents_concurrent_collision() {
        let dir = std::env::temp_dir().join(format!("clip-v2-res-{}", uuid::Uuid::new_v4().simple()));
        let (first, lock1) = reserve_custom_name(&dir, "clip").unwrap();
        let (second, lock2) = reserve_custom_name(&dir, "clip").unwrap();
        assert_eq!(first, "clip");
        assert_eq!(second, "clip (2)");
        if let Some(p) = lock1 { let _ = fs::remove_file(p); }
        if let Some(p) = lock2 { let _ = fs::remove_file(p); }
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn validates_trim_timestamps_and_builds_editor_ready_format() {
        assert_eq!(validate_trim_range(None, None).unwrap(), None);
        assert_eq!(validate_trim_range(Some("00:15"), Some("01:45")).unwrap(), Some((15, 105)));
        assert_eq!(validate_trim_range(Some("10"), Some("1:00:05")).unwrap(), Some((10, 3605)));
        assert!(validate_trim_range(Some("01:00"), None).is_err());
        assert!(validate_trim_range(Some("02:00"), Some("01:00")).is_err());
        assert!(validate_trim_range(Some("--exec"), Some("01:00")).is_err());
        assert!(validate_trim_range(Some("00:75"), Some("02:00")).is_err());

        let h264 = build_video_format_selector("1080p", true);
        assert!(h264.contains("vcodec^=avc1"));
        assert!(h264.contains("[height<=1080]"));
        let standard = build_video_format_selector("720p", false);
        assert_eq!(standard, "bv*[height<=720]+ba/b[height<=720]");
    }

    #[test]
    fn formats_clean_error_detail_from_stderr() {
        assert_eq!(
            extract_clean_error_detail(None),
            "Download failed. Open Engine details for more information."
        );
        let msg = extract_clean_error_detail(Some("ERROR: yt-dlp.exe: Video unavailable"));
        assert!(!msg.to_ascii_lowercase().contains("yt-dlp"));
        assert!(msg.contains("media core"));
        assert!(msg.starts_with("Download failed: "));

        let bot_msg = extract_clean_error_detail(Some(
            "ERROR: [youtube] gicEOsFtMxw: Sign in to confirm you're not a bot. Use --cookies-from-browser or --cookies for the authentication.",
        ));
        assert!(!bot_msg.contains("--cookies-from-browser"));
        assert!(!bot_msg.contains("--cookies"));
        assert!(bot_msg.contains("YouTube"));
    }

    #[test]
    fn parses_gui_meta_with_pipes_in_title() {
        let req = DownloadRequest {
            id: "job-1".into(),
            url: "https://www.youtube.com/watch?v=abc123".into(),
            folder: "C:\\Videos".into(),
            slot_index: Some(1),
            slot_name: Some("YouTube".into()),
            quality: "1080p".into(),
            audio_only: false,
            playlist: false,
            file_name: None,
            trim_start: None,
            trim_end: None,
            editor_ready: true,
        };
        let rest = "C:\\Videos\\montage.mp4\t1920\t1080\t185\t42000000\tmp4\thttps://i.ytimg.com/vi/abc123/hqdefault.jpg\tavc1.640028\tmp4a.40.2\tEpic Montage | 4K | Best Clips";
        let item = parse_gui_meta_line(rest, &req, &req.url, None, None, None).expect("meta should parse");
        assert_eq!(item.title, "Epic Montage | 4K | Best Clips");
        assert_eq!(item.width, Some(1920));
        assert_eq!(item.height, Some(1080));
        assert_eq!(item.duration_secs, Some(185));
        assert_eq!(item.codec, "H.264 / AAC");
        assert_eq!(
            item.thumbnail_url.as_deref(),
            Some("https://i.ytimg.com/vi/abc123/hqdefault.jpg")
        );
    }

    #[test]
    fn parses_duration_strings_cleanly() {
        assert_eq!(parse_opt_duration(Some(&"185")), Some(185));
        assert_eq!(parse_opt_duration(Some(&"42.7")), Some(43));
        assert_eq!(parse_opt_duration(Some(&"0.4")), Some(1));
        assert_eq!(parse_opt_duration(Some(&"02:05")), Some(125));
        assert_eq!(parse_opt_duration(Some(&"1:02:05")), Some(3725));
        assert_eq!(parse_opt_duration(Some(&"NA")), None);
    }
}
