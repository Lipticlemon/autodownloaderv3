use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UiPreferences {
    #[serde(default = "default_true")]
    pub show_platform_tabs: bool,
    #[serde(default = "default_true")]
    pub show_trim_controls: bool,
    #[serde(default = "default_true")]
    pub show_folder_slots: bool,
    #[serde(default = "default_true")]
    pub show_history_tab: bool,
    #[serde(default = "default_true")]
    pub show_thumbnails: bool,
    #[serde(default = "default_true")]
    pub show_referral_actions: bool,
    #[serde(default = "default_true")]
    pub show_engine_logs: bool,
    #[serde(default = "default_true")]
    pub confirm_before_delete: bool,
    #[serde(default = "default_true")]
    pub auto_sync_explorer: bool,
    #[serde(default)]
    pub compact_layout: bool,
    #[serde(default = "default_true")]
    pub show_floating_guide: bool,
    #[serde(default = "default_true")]
    pub floating_auto_download: bool,
}

impl Default for UiPreferences {
    fn default() -> Self {
        Self {
            show_platform_tabs: true,
            show_trim_controls: true,
            show_folder_slots: true,
            show_history_tab: true,
            show_thumbnails: true,
            show_referral_actions: true,
            show_engine_logs: true,
            confirm_before_delete: true,
            auto_sync_explorer: true,
            compact_layout: false,
            show_floating_guide: true,
            floating_auto_download: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "PascalCase")]
pub struct AppSettings {
    #[serde(default = "default_true")]
    pub auto_update: bool,
    #[serde(default = "default_true")]
    pub auto_update_app: bool,
    #[serde(default)]
    pub download_folder: String,
    #[serde(default = "default_slots")]
    pub folder_slots: Vec<String>,
    #[serde(default = "default_slot_names")]
    pub folder_slot_names: Vec<String>,
    #[serde(default)]
    pub selected_folder_slot: usize,
    #[serde(default)]
    pub quality_index: usize,
    #[serde(default)]
    pub cloud_revision: i64,
    #[serde(default)]
    pub cloud_dirty_mask: i32,
    #[serde(default = "default_theme")]
    pub theme: String,
    #[serde(default)]
    pub ui_preferences: UiPreferences,
}

fn default_true() -> bool { true }
fn default_theme() -> String { "dark".to_string() }
fn default_slots() -> Vec<String> { vec![String::new(); 5] }
fn default_slot_names() -> Vec<String> {
    vec![
        "Slot 1".into(), "Slot 2".into(), "Slot 3".into(), "Slot 4".into(), "Slot 5".into(),
    ]
}

impl Default for AppSettings {
    fn default() -> Self {
        let folder = default_download_folder();
        let mut slots = default_slots();
        slots[0] = folder.clone();
        Self {
            auto_update: true,
            auto_update_app: true,
            download_folder: folder,
            folder_slots: slots,
            folder_slot_names: default_slot_names(),
            selected_folder_slot: 0,
            quality_index: 0,
            cloud_revision: 0,
            cloud_dirty_mask: 0,
            theme: default_theme(),
            ui_preferences: UiPreferences::default(),
        }
    }
}

pub fn default_download_folder() -> String {
    dirs::download_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join("Clip Downloader")
        .to_string_lossy()
        .into_owned()
}

pub fn settings_path() -> PathBuf {
    dirs::data_local_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join("Clip Downloader")
        .join("settings.json")
}

pub fn load_or_migrate(path: &Path) -> AppSettings {
    if let Ok(raw) = fs::read_to_string(path) {
        if let Ok(mut parsed) = serde_json::from_str::<AppSettings>(&raw) {
            normalize(&mut parsed);
            return parsed;
        }
    }
    AppSettings::default()
}

pub fn normalize(s: &mut AppSettings) {
    if s.folder_slots.len() != 5 {
        s.folder_slots.resize(5, String::new());
    }
    if s.folder_slot_names.len() != 5 {
        s.folder_slot_names = default_slot_names();
    } else {
        for (idx, name) in s.folder_slot_names.iter_mut().enumerate() {
            let cleaned: String = name
                .chars()
                .filter(|c| !c.is_control())
                .collect::<String>()
                .trim()
                .chars()
                .take(40)
                .collect();
            if cleaned.is_empty() {
                *name = format!("Slot {}", idx + 1);
            } else {
                *name = cleaned;
            }
        }
    }
    if s.selected_folder_slot >= 5 {
        s.selected_folder_slot = 0;
    }
    if s.download_folder.trim().is_empty() {
        s.download_folder = default_download_folder();
    }
    if s.folder_slots[s.selected_folder_slot].trim().is_empty() {
        s.folder_slots[s.selected_folder_slot] = s.download_folder.clone();
    }
    if s.theme != "light" && s.theme != "dark" {
        s.theme = "dark".into();
    }
}

pub fn save_atomic(path: &Path, settings: &AppSettings) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Could not create settings folder: {e}"))?;
    }
    let json = serde_json::to_string_pretty(settings).map_err(|e| e.to_string())?;
    let tmp = path.with_extension(format!("json.{}.tmp", uuid::Uuid::new_v4().simple()));
    fs::write(&tmp, json).map_err(|e| format!("Could not write temporary settings: {e}"))?;
    fs::rename(&tmp, path).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        format!("Could not save settings: {e}")
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn migrates_v1_settings_and_handles_corrupt_json() {
        let dir = std::env::temp_dir().join(format!("clip-v2-set-{}", uuid::Uuid::new_v4().simple()));
        fs::create_dir_all(&dir).unwrap();
        let file = dir.join("settings.json");

        fs::write(&file, "{broken json").unwrap();
        let fallback = load_or_migrate(&file);
        assert_eq!(fallback.folder_slots.len(), 5);
        assert_eq!(fallback.theme, "dark");
        assert!(fallback.ui_preferences.show_thumbnails);
        assert!(fallback.ui_preferences.auto_sync_explorer);
        assert!(fallback.ui_preferences.show_floating_guide);
        assert!(fallback.ui_preferences.floating_auto_download);

        fs::write(&file, r#"{"DownloadFolder":"D:\\Clips","QualityIndex":1,"SelectedFolderSlot":2,"FolderSlotNames":["A","B","C","D","E"]}"#).unwrap();
        let migrated = load_or_migrate(&file);
        assert_eq!(migrated.download_folder, r"D:\Clips");
        assert_eq!(migrated.quality_index, 1);
        assert_eq!(migrated.folder_slot_names[2], "C");
        assert!(migrated.ui_preferences.show_floating_guide);
        assert!(migrated.ui_preferences.floating_auto_download);
        let _ = fs::remove_dir_all(&dir);
    }
}
