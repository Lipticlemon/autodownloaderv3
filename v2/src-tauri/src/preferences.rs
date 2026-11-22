use crate::license::current_credentials;
use obfstr::obfstring;
use serde::{Deserialize, Serialize};

fn prefs_endpoint() -> String {
    obfstring!("https://autodownloader-license.digital-world-9896a4.workers.dev/api/preferences")
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CloudPreferences {
    pub revision: i64,
    pub quality: usize,
    pub names: Vec<String>,
}

pub async fn sync_preferences(local: &CloudPreferences, write_local: bool) -> Result<CloudPreferences, String> {
    let (key, device_id) = current_credentials().ok_or_else(|| "License session not verified.".to_string())?;
    let endpoint = prefs_endpoint();
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(12))
        .build()
        .map_err(|e| e.to_string())?;

    let payload = if write_local {
        serde_json::json!({
            "key": key,
            "deviceId": device_id,
            "action": "write",
            "revision": local.revision,
            "quality": local.quality,
            "names": local.names,
        })
    } else {
        serde_json::json!({ "key": key, "deviceId": device_id, "action": "read" })
    };

    let resp = client.post(&endpoint).json(&payload).send().await.map_err(|e| e.to_string())?;
    if resp.status().as_u16() == 409 {
        // Optimistic concurrency conflict: pull latest from server
        let pull = client
            .post(&endpoint)
            .json(&serde_json::json!({ "key": key, "deviceId": device_id, "action": "read" }))
            .send()
            .await
            .map_err(|e| e.to_string())?;
        return pull.json::<CloudPreferences>().await.map_err(|e| e.to_string());
    }
    if !resp.status().is_success() {
        return Err(format!("Cloud sync failed (HTTP {}).", resp.status().as_u16()));
    }
    resp.json::<CloudPreferences>().await.map_err(|e| e.to_string())
}
