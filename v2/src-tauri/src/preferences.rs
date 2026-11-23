use crate::license::current_credentials;
use obfstr::obfstring;
use serde::{Deserialize, Serialize};

fn prefs_endpoint() -> String {
    obfstring!("https://autodownloader-license.digital-world-9896a4.workers.dev/api/preferences")
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CloudPreferences {
    pub revision: i64,
    pub quality: usize,
    pub names: Vec<String>,
}

#[derive(Debug, Clone, Deserialize)]
struct RawCloudPreferences {
    #[serde(default)]
    revision: i64,
    #[serde(default)]
    quality: Option<usize>,
    #[serde(default)]
    names: Option<Vec<String>>,
}

fn normalize_cloud_preferences(raw: RawCloudPreferences, fallback: &CloudPreferences) -> CloudPreferences {
    let quality = raw.quality.filter(|&q| q <= 2).unwrap_or(fallback.quality);
    let names = raw
        .names
        .filter(|list| !list.is_empty())
        .unwrap_or_else(|| fallback.names.clone());
    CloudPreferences {
        revision: raw.revision.max(0),
        quality,
        names,
    }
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
        let raw = pull.json::<RawCloudPreferences>().await.map_err(|e| e.to_string())?;
        return Ok(normalize_cloud_preferences(raw, local));
    }
    if !resp.status().is_success() {
        return Err(format!("Cloud sync failed (HTTP {}).", resp.status().as_u16()));
    }
    let raw = resp.json::<RawCloudPreferences>().await.map_err(|e| e.to_string())?;
    Ok(normalize_cloud_preferences(raw, local))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn handles_uninitialized_null_cloud_preferences() {
        let local = CloudPreferences {
            revision: 0,
            quality: 1,
            names: vec!["Default".into(), "Work".into()],
        };
        let raw: RawCloudPreferences =
            serde_json::from_str(r#"{"revision":0,"quality":null,"names":null}"#).unwrap();
        let merged = normalize_cloud_preferences(raw, &local);
        assert_eq!(merged, local);
    }

    #[test]
    fn merges_valid_remote_preferences() {
        let local = CloudPreferences {
            revision: 0,
            quality: 0,
            names: vec!["Default".into()],
        };
        let raw: RawCloudPreferences =
            serde_json::from_str(r#"{"revision":4,"quality":2,"names":["Clips","Audio"]}"#).unwrap();
        let merged = normalize_cloud_preferences(raw, &local);
        assert_eq!(merged.revision, 4);
        assert_eq!(merged.quality, 2);
        assert_eq!(merged.names, vec!["Clips".to_string(), "Audio".to_string()]);
    }
}
