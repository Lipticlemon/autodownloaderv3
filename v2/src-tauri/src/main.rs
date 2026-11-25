#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod engine;
mod library;
mod license;
mod preferences;
mod security;
mod settings;
mod updater_guard;
mod vault;

use engine::{ActiveDownloads, DownloadRequest};
use library::{LibrarySyncPayload, LibraryVideo};
use license::{LicenseDetails, LicenseStatus, ReferralRedeemResponse, ReferralStatus, ResetRequestInfo};
use preferences::CloudPreferences;
use settings::AppSettings;
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{
    AppHandle, Emitter, LogicalSize, PhysicalPosition, PhysicalSize, Position, Size, State,
    WebviewWindow,
};
use updater_guard::{MandatoryUpdateInfo, UpdateCleanupReport};

const FLOATING_WIDTH: f64 = 400.0;
const FLOATING_HEIGHT: f64 = 420.0;
const FLOATING_MIN_WIDTH: f64 = 340.0;
const FLOATING_MIN_HEIGHT: f64 = 320.0;
const NORMAL_DEFAULT_WIDTH: f64 = 1080.0;
const NORMAL_DEFAULT_HEIGHT: f64 = 800.0;
const NORMAL_MIN_WIDTH: f64 = 760.0;
const NORMAL_MIN_HEIGHT: f64 = 560.0;

#[derive(Clone, Copy)]
struct SavedWindowBounds {
    size: PhysicalSize<u32>,
    position: PhysicalPosition<i32>,
    was_maximized: bool,
}

struct AppState {
    active_pids: Arc<Mutex<HashMap<String, u32>>>,
    floating_bounds: Mutex<Option<SavedWindowBounds>>,
}

fn compute_floating_position(
    work_x: i32,
    work_y: i32,
    work_w: u32,
    work_h: u32,
    float_w_logical: f64,
    float_h_logical: f64,
    scale_factor: f64,
) -> PhysicalPosition<i32> {
    let scale = if scale_factor.is_finite() && scale_factor > 0.25 {
        scale_factor
    } else {
        1.0
    };
    let float_w = (float_w_logical * scale).round() as i32;
    let float_h = (float_h_logical * scale).round() as i32;
    let margin = (20.0 * scale).round() as i32;
    let max_x = work_x + (work_w as i32) - float_w - margin;
    let max_y = work_y + (work_h as i32) - float_h - margin;
    let x = max_x.max(work_x + margin);
    let y = (work_y + margin).min(max_y.max(work_y + margin));
    PhysicalPosition::new(x, y)
}

#[tauri::command]
async fn auto_validate_saved_license() -> Result<Option<LicenseStatus>, String> {
    if let Some(saved) = license::load_key_dpapi() {
        return Ok(Some(license::validate_online(&saved).await?));
    }
    Ok(None)
}

#[tauri::command]
async fn activate_license(key: String) -> Result<LicenseStatus, String> {
    license::validate_online(&key).await
}

#[tauri::command]
async fn get_license_details(ack_reset_id: Option<String>) -> Result<LicenseDetails, String> {
    let _ = tokio::time::timeout(
        Duration::from_secs(4),
        license::flush_pending_licensed_downloads(),
    )
    .await;
    license::fetch_license_details(ack_reset_id.as_deref()).await
}

#[tauri::command]
async fn request_device_reset(reason: String) -> Result<ResetRequestInfo, String> {
    license::submit_device_reset(&reason).await
}

#[tauri::command]
async fn get_referral_status() -> Result<ReferralStatus, String> {
    license::fetch_referral_status().await
}

#[tauri::command]
async fn redeem_referral_code(code: String) -> Result<ReferralRedeemResponse, String> {
    license::redeem_referral_code(&code).await
}

#[tauri::command]
async fn consume_referral_credit(url: String) -> Result<ReferralStatus, String> {
    updater_guard::ensure_not_locked()?;
    let clean_url = engine::validate_url(&url)?;
    license::consume_referral_credit(&clean_url).await
}

#[tauri::command]
fn load_settings() -> AppSettings {
    let mut loaded = settings::load_or_migrate(&settings::settings_path());
    #[cfg(windows)]
    {
        loaded.ui_preferences.launch_on_startup = settings::get_auto_startup();
    }
    loaded
}

#[tauri::command]
fn save_settings(mut value: AppSettings) -> Result<(), String> {
    settings::normalize(&mut value);
    settings::save_atomic(&settings::settings_path(), &value)
}

#[tauri::command]
fn get_auto_startup() -> bool {
    settings::get_auto_startup()
}

#[tauri::command]
fn set_auto_startup(enabled: bool) -> Result<bool, String> {
    let applied = settings::apply_auto_startup(enabled)?;
    let path = settings::settings_path();
    let mut current = settings::load_or_migrate(&path);
    current.ui_preferences.launch_on_startup = applied;
    let _ = settings::save_atomic(&path, &current);
    Ok(applied)
}

#[tauri::command]
async fn sync_preferences(local: CloudPreferences, write_local: bool) -> Result<CloudPreferences, String> {
    preferences::sync_preferences(&local, write_local).await
}

#[tauri::command]
fn load_library() -> Vec<LibraryVideo> {
    library::sync_library_with_disk().items
}

#[tauri::command]
fn sync_library_with_disk() -> LibrarySyncPayload {
    library::sync_library_with_disk()
}

#[tauri::command]
fn delete_library_video(app: AppHandle, target: String) -> Result<LibrarySyncPayload, String> {
    let current_settings = settings::load_or_migrate(&settings::settings_path());
    let payload = library::delete_library_video(&target, &current_settings)?;
    let _ = app.emit("library-synced", payload.clone());
    Ok(payload)
}

#[tauri::command]
async fn trim_library_video(
    app: AppHandle,
    target: String,
    start_secs: f64,
    end_secs: f64,
    replace_original: bool,
) -> Result<LibraryVideo, String> {
    updater_guard::ensure_not_locked()?;
    let current_settings = settings::load_or_migrate(&settings::settings_path());
    let ffmpeg_path = vault::resolve_av_tool(Some(&app), vault::AvTool::Ffmpeg);
    let ffprobe_path = vault::resolve_av_tool(Some(&app), vault::AvTool::Ffprobe);
    let (updated, payload) = tokio::task::spawn_blocking(move || {
        library::trim_library_video_native(
            &target,
            start_secs,
            end_secs,
            replace_original,
            &current_settings,
            ffmpeg_path.as_deref(),
            ffprobe_path.as_deref(),
        )
    })
    .await
    .map_err(|e| e.to_string())??;
    let _ = app.emit("library-synced", payload);
    Ok(updated)
}

#[tauri::command]
fn ensure_folder_exists(folder: String) -> Result<String, String> {
    library::ensure_folder_exists(&folder)
}

#[tauri::command]
fn open_folder(folder: String) -> Result<(), String> {
    library::open_folder_native(&folder)
}

#[tauri::command]
fn reveal_in_explorer(file_path: String, fallback_folder: Option<String>) -> Result<(), String> {
    library::reveal_in_explorer_native(&file_path, fallback_folder.as_deref())
}

#[tauri::command]
fn open_media_file(file_path: String) -> Result<(), String> {
    let current_settings = settings::load_or_migrate(&settings::settings_path());
    library::open_media_file_native(&file_path, &current_settings)
}

#[tauri::command]
async fn check_mandatory_update(app: AppHandle) -> Result<MandatoryUpdateInfo, String> {
    let info = updater_guard::check_mandatory_update().await?;
    if info.update_required {
        let _ = app.emit("update-lockout", info.clone());
    }
    Ok(info)
}

#[tauri::command]
fn get_update_lockout() -> Option<MandatoryUpdateInfo> {
    updater_guard::current_lockout()
}

#[tauri::command]
fn cleanup_old_update_files() -> UpdateCleanupReport {
    updater_guard::cleanup_old_update_files()
}

#[tauri::command]
async fn start_download(app: AppHandle, state: State<'_, AppState>, req: DownloadRequest) -> Result<(), String> {
    updater_guard::ensure_not_locked()?;
    let pids = Arc::clone(&state.active_pids);
    let result = tokio::task::spawn_blocking(move || engine::run_download(app, pids, req))
        .await
        .map_err(|e| e.to_string())?;
    let _ = tokio::time::timeout(
        Duration::from_secs(6),
        license::flush_pending_licensed_downloads(),
    )
    .await;
    result
}

#[tauri::command]
fn cancel_download(state: State<'_, AppState>, id: String) -> bool {
    ActiveDownloads { pids: Arc::clone(&state.active_pids) }.cancel(&id)
}

#[tauri::command]
fn set_floating_mode(
    window: WebviewWindow,
    state: State<'_, AppState>,
    enabled: bool,
) -> Result<bool, String> {
    if enabled {
        let mut bounds_guard = state
            .floating_bounds
            .lock()
            .map_err(|_| "Could not access window bounds state.".to_string())?;
        if bounds_guard.is_none() {
            let was_maximized = window.is_maximized().unwrap_or(false);
            if was_maximized {
                let _ = window.unmaximize();
            }
            if let (Ok(size), Ok(position)) = (window.inner_size(), window.outer_position()) {
                *bounds_guard = Some(SavedWindowBounds {
                    size,
                    position,
                    was_maximized,
                });
            }
        }
        drop(bounds_guard);

        window
            .set_min_size(Some(Size::Logical(LogicalSize::new(
                FLOATING_MIN_WIDTH,
                FLOATING_MIN_HEIGHT,
            ))))
            .map_err(|e| format!("Could not update floating minimum size: {e}"))?;
        window
            .set_size(Size::Logical(LogicalSize::new(
                FLOATING_WIDTH,
                FLOATING_HEIGHT,
            )))
            .map_err(|e| format!("Could not resize floating window: {e}"))?;

        if let Ok(Some(monitor)) = window.current_monitor() {
            let work = monitor.work_area();
            let scale = window.scale_factor().unwrap_or(1.0);
            let pos = compute_floating_position(
                work.position.x,
                work.position.y,
                work.size.width,
                work.size.height,
                FLOATING_WIDTH,
                FLOATING_HEIGHT,
                scale,
            );
            let _ = window.set_position(Position::Physical(pos));
        }

        window
            .set_always_on_top(true)
            .map_err(|e| format!("Could not pin floating window on top: {e}"))?;
        let _ = window.set_title("Clip Downloader — Floating Quick Paste");
        let _ = window.unminimize();
        let _ = window.set_focus();
        Ok(true)
    } else {
        window
            .set_always_on_top(false)
            .map_err(|e| format!("Could not unpin floating window: {e}"))?;
        let _ = window.set_title("Clip Downloader");
        window
            .set_min_size(Some(Size::Logical(LogicalSize::new(
                NORMAL_MIN_WIDTH,
                NORMAL_MIN_HEIGHT,
            ))))
            .map_err(|e| format!("Could not restore minimum window size: {e}"))?;

        let saved = state
            .floating_bounds
            .lock()
            .ok()
            .and_then(|mut guard| guard.take());

        if let Some(bounds) = saved {
            let _ = window.set_size(Size::Physical(bounds.size));
            let _ = window.set_position(Position::Physical(bounds.position));
            if bounds.was_maximized {
                let _ = window.maximize();
            }
        } else {
            let _ = window.set_size(Size::Logical(LogicalSize::new(
                NORMAL_DEFAULT_WIDTH,
                NORMAL_DEFAULT_HEIGHT,
            )));
        }
        let _ = window.set_focus();
        Ok(false)
    }
}

fn main() {
    security::harden_webview_environment();
    security::initialize_integrity_baseline();

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(AppState {
            active_pids: Arc::new(Mutex::new(HashMap::new())),
            floating_bounds: Mutex::new(None),
        })
        .setup(|app| {
            // Reclaim disk space on launch: purge old unencrypted runtimes, stale update packages, and orphaned ephemeral workspaces
            std::thread::spawn(|| {
                vault::sweep_stale_ephemeral_dirs();
                let _ = updater_guard::cleanup_old_update_files();
            });

            // Keep Windows startup registry entry aligned with the current executable path if enabled
            {
                let loaded = settings::load_or_migrate(&settings::settings_path());
                if loaded.ui_preferences.launch_on_startup {
                    let _ = settings::apply_auto_startup(true);
                }
            }

            // Automatic File-Explorer watcher: keeps Library & History synchronized with disk continuously
            let sync_handle = app.handle().clone();
            std::thread::spawn(move || loop {
                std::thread::sleep(Duration::from_millis(1500));
                let (payload, changed) = library::sync_library_with_disk_tracked();
                if changed || !payload.removed_ids.is_empty() || !payload.removed_paths.is_empty() {
                    let _ = sync_handle.emit("library-synced", payload);
                }
            });

            // Background runtime anti-tamper & integrity watchdog (hidden from debuggers on Windows release)
            let sec_handle = app.handle().clone();
            std::thread::spawn(move || {
                security::hide_current_thread_from_debugger();
                loop {
                    if let Err(msg) = security::verify_runtime_integrity() {
                        let _ = sec_handle.emit("security-alert", msg);
                    }
                    std::thread::sleep(Duration::from_secs(45));
                }
            });

            // Background mandatory security update monitor: checks on launch and every 15 minutes
            let update_handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                loop {
                    if let Ok(info) = updater_guard::check_mandatory_update().await {
                        if info.update_required {
                            let _ = update_handle.emit("update-lockout", info);
                        }
                    }
                    tokio::time::sleep(Duration::from_secs(900)).await;
                }
            });

            // Background signed session heartbeat monitor: renews short-lived session lease every 12 minutes
            let hb_handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                loop {
                    tokio::time::sleep(Duration::from_secs(720)).await;
                    if let Err(err) = license::refresh_session_heartbeat().await {
                        if let Some(lockout) = updater_guard::current_lockout() {
                            let _ = hb_handle.emit("update-lockout", lockout);
                        } else if !err.contains("network check skipped") {
                            let _ = hb_handle.emit("security-alert", err);
                        }
                    }
                }
            });

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            auto_validate_saved_license,
            activate_license,
            get_license_details,
            request_device_reset,
            get_referral_status,
            redeem_referral_code,
            consume_referral_credit,
            load_settings,
            save_settings,
            get_auto_startup,
            set_auto_startup,
            sync_preferences,
            load_library,
            sync_library_with_disk,
            delete_library_video,
            trim_library_video,
            ensure_folder_exists,
            open_folder,
            reveal_in_explorer,
            open_media_file,
            check_mandatory_update,
            get_update_lockout,
            cleanup_old_update_files,
            start_download,
            cancel_download,
            set_floating_mode
        ])
        .build(tauri::generate_context!())
        .expect("error while building Clip Downloader")
        .run(|_app_handle, event| {
            if matches!(event, tauri::RunEvent::Exit) {
                vault::cleanup_all_ephemeral_dirs();
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn computes_top_right_floating_position_with_scale_and_clamping() {
        let pos = compute_floating_position(0, 0, 1920, 1080, 400.0, 420.0, 1.0);
        assert_eq!(pos.x, 1500);
        assert_eq!(pos.y, 20);

        let hidpi = compute_floating_position(0, 0, 2880, 1620, 400.0, 420.0, 1.5);
        assert_eq!(hidpi.x, 2250);
        assert_eq!(hidpi.y, 30);

        let tiny = compute_floating_position(100, 50, 320, 300, 400.0, 420.0, 1.0);
        assert_eq!(tiny.x, 120);
        assert_eq!(tiny.y, 70);
    }
}
