//! Player skins from Mojang, the same place the game and servers get them, served
//! by the app itself so the Play side can show an offline account's skin when its
//! name belongs to a real Minecraft player, without starting the server engine.
//! Cached in `<data>/skins/` for a day, like the engine's `src/main/skins.ts`.

use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, SystemTime};

use serde::Deserialize;

use crate::config::app_data_dir;
use crate::error::{Error, Result};

const DAY: Duration = Duration::from_secs(24 * 60 * 60);

/// Names already looked up: their UUID, or None for names no player has.
static NAMES: Mutex<Option<HashMap<String, (Option<String>, SystemTime)>>> = Mutex::new(None);

fn valid_name(name: &str) -> bool {
    (2..=16).contains(&name.len()) && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
}

fn as_uuid(s: &str) -> Option<String> {
    let hex: String = s.chars().filter(|c| *c != '-').collect();
    (hex.len() == 32 && hex.chars().all(|c| c.is_ascii_hexdigit())).then(|| hex.to_ascii_lowercase())
}

async fn uuid_for(http: &reqwest::Client, player: &str) -> Result<Option<String>> {
    if let Some(uuid) = as_uuid(player) {
        return Ok(Some(uuid));
    }
    if !valid_name(player) {
        return Ok(None);
    }
    let key = player.to_ascii_lowercase();
    if let Some((uuid, at)) = NAMES.lock().unwrap().get_or_insert_with(HashMap::new).get(&key) {
        if at.elapsed().unwrap_or(DAY) < DAY {
            return Ok(uuid.clone());
        }
    }
    #[derive(Deserialize)]
    struct Profile {
        id: String,
    }
    // Through mirrors::send: the relay when Mojang is blocked.
    let url = format!("https://api.mojang.com/users/profiles/minecraft/{player}");
    let uuid = match crate::mirrors::send(&url, |u| http.get(u).timeout(Duration::from_secs(10))).await {
        Ok(res) if res.status().as_u16() == 204 => None,
        Ok(res) => Some(res.json::<Profile>().await?.id.to_ascii_lowercase()),
        Err(e) if e.to_string().contains("404") => None,
        Err(e) => return Err(e),
    };
    NAMES.lock().unwrap().get_or_insert_with(HashMap::new).insert(key, (uuid.clone(), SystemTime::now()));
    Ok(uuid)
}

async fn download(http: &reqwest::Client, uuid: &str) -> Result<Option<Vec<u8>>> {
    use base64::Engine as _;
    #[derive(Deserialize)]
    struct Property {
        name: String,
        value: String,
    }
    #[derive(Deserialize)]
    struct Profile {
        properties: Vec<Property>,
    }
    let url = format!("https://sessionserver.mojang.com/session/minecraft/profile/{uuid}");
    let Ok(res) = crate::mirrors::send(&url, |u| http.get(u).timeout(Duration::from_secs(10))).await else {
        return Ok(None);
    };
    if res.status().as_u16() == 204 {
        return Ok(None);
    }
    let profile: Profile = res.json().await?;
    let Some(textures) = profile.properties.into_iter().find(|p| p.name == "textures") else { return Ok(None) };
    let decoded = base64::engine::general_purpose::STANDARD.decode(textures.value).map_err(|e| Error::msg(e.to_string()))?;
    let value: serde_json::Value = serde_json::from_slice(&decoded)?;
    // Accounts using a default skin have none to fetch.
    let Some(url) = value.pointer("/textures/SKIN/url").and_then(|u| u.as_str()) else { return Ok(None) };
    let url = url.replacen("http://", "https://", 1);
    if !url.starts_with("https://textures.minecraft.net/") {
        return Ok(None);
    }
    let png = crate::mirrors::send(&url, |u| http.get(u).timeout(Duration::from_secs(10))).await?.bytes().await?.to_vec();
    Ok(crate::brand::image_type(&png).filter(|t| *t == "image/png").map(|_| png))
}

/// A player's skin texture as PNG, or None when the name isn't a Minecraft player
/// or they use a default skin.
pub async fn skin(http: &reqwest::Client, player: &str) -> Result<Option<Vec<u8>>> {
    match from_mojang(http, player).await {
        Ok(found) => Ok(found),
        // Mojang refuses or is blocked (it also turns away the relay): mc-heads.net serves
        // the same skin textures, and the relay can reach it.
        Err(e) => from_mirror(http, player).await.map_err(|_| e),
    }
}

async fn from_mirror(http: &reqwest::Client, player: &str) -> Result<Option<Vec<u8>>> {
    let Some(id) = as_uuid(player).or_else(|| valid_name(player).then(|| player.to_string())) else { return Ok(None) };
    let url = format!("https://mc-heads.net/skin/{id}");
    let png = crate::mirrors::send(&url, |u| http.get(u).timeout(Duration::from_secs(10))).await?.bytes().await?.to_vec();
    Ok(crate::brand::image_type(&png).filter(|t| *t == "image/png").map(|_| png))
}

async fn from_mojang(http: &reqwest::Client, player: &str) -> Result<Option<Vec<u8>>> {
    let Some(uuid) = uuid_for(http, player).await? else { return Ok(None) };
    let file = app_data_dir().join("skins").join(format!("{uuid}.png"));
    if let Ok(meta) = tokio::fs::metadata(&file).await {
        if meta.modified().ok().and_then(|m| m.elapsed().ok()).is_some_and(|age| age < DAY) {
            if let Ok(data) = tokio::fs::read(&file).await {
                return Ok(Some(data));
            }
        }
    }
    match download(http, &uuid).await {
        Ok(Some(png)) => {
            if let Some(dir) = file.parent() {
                tokio::fs::create_dir_all(dir).await?;
            }
            tokio::fs::write(&file, &png).await?;
            Ok(Some(png))
        }
        Ok(None) => Ok(None),
        // Offline: an older copy beats nothing.
        Err(e) => tokio::fs::read(&file).await.map(Some).map_err(|_| e),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_and_uuids() {
        assert!(valid_name("Steve"));
        assert!(valid_name("a_b"));
        assert!(!valid_name("x"));
        assert!(!valid_name("has space"));
        assert!(!valid_name("../etc"));
        assert_eq!(as_uuid("069A79F4-44E9-4726-A5BE-FCA90E38AAF5").as_deref(), Some("069a79f444e94726a5befca90e38aaf5"));
        assert_eq!(as_uuid("Notch"), None);
    }
}

#[cfg(test)]
mod live {
    #[tokio::test]
    #[ignore = "network"]
    async fn fetches_a_real_skin() {
        let http = crate::downloader::Downloader::http_client();
        let png = super::skin(&http, "jeb_").await.unwrap().expect("jeb_ has a skin");
        assert_eq!(&png[1..4], b"PNG");
        assert!(super::skin(&http, "zz_no_such_player_").await.unwrap().is_none());
    }
}
