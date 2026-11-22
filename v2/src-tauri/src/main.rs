#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod engine;
mod license;
mod preferences;
mod settings;

use engine::{ActiveDownloads, DownloadRequest};
use license::{LicenseDetails, LicenseStatus, ReferralRedeemResponse, ReferralStatus, ResetRequestInfo};
use preferences::CloudPreferences;
use settings::AppSettings;
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, State};

struct AppState {
    active_pids: Arc<Mutex<HashMap<String, u32>>>,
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
async fn consume_referral_credit() -> Result<ReferralStatus, String> {
    license::consume_referral_credit().await
}

#[tauri::command]
fn load_settings() -> AppSettings {
    settings::load_or_migrate(&settings::settings_path())
}

#[tauri::command]
fn save_settings(mut value: AppSettings) -> Result<(), String> {
    settings::normalize(&mut value);
    settings::save_atomic(&settings::settings_path(), &value)
}

#[tauri::command]
async fn sync_preferences(local: CloudPreferences, write_local: bool) -> Result<CloudPreferences, String> {
    preferences::sync_preferences(&local, write_local).await
}

#[tauri::command]
async fn start_download(app: AppHandle, state: State<'_, AppState>, req: DownloadRequest) -> Result<(), String> {
    let pids = Arc::clone(&state.active_pids);
    tokio::task::spawn_blocking(move || engine::run_download(app, pids, req))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
fn cancel_download(state: State<'_, AppState>, id: String) -> bool {
    ActiveDownloads { pids: Arc::clone(&state.active_pids) }.cancel(&id)
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(AppState { active_pids: Arc::new(Mutex::new(HashMap::new())) })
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
            sync_preferences,
            start_download,
            cancel_download
        ])
        .run(tauri::generate_context!())
        .expect("error while running Clip Downloader");
}
