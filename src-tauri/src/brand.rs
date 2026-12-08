//! Official icons (Minecraft's grass block and snapshot crafting table, the PaperMC,
//! Fabric, Quilt, Forge, NeoForge, Modrinth and playit.gg marks), fetched from their
//! owners the first time and kept in `<data>/brand/`, the same cache, file names and
//! sources as the server engine's `src/main/brand.ts`. Serving them from here means the
//! Play side never has to start the engine just to draw an icon.

use std::path::PathBuf;

use serde::Deserialize;
use sha1::{Digest, Sha1};

use crate::config::app_data_dir;
use crate::error::{to_hex, Error, Result};

const MANIFEST: &str = "https://piston-meta.mojang.com/mc/game/version_manifest_v2.json";

pub fn is_brand(name: &str) -> bool {
    url_for(name).is_some() || matches!(name, "vanilla" | "snapshot")
}

fn url_for(name: &str) -> Option<&'static str> {
    Some(match name {
        "paper" | "folia" | "hangar" => "https://assets.papermc.io/brand/papermc_logo.512.png",
        "purpur" => "https://github.com/PurpurMC.png?size=256",
        "spigot" => "https://github.com/SpigotMC.png?size=256",
        "curseforge" => "https://github.com/curseforge.png?size=256",
        "fabric" => "https://fabricmc.net/assets/logo.png",
        "quilt" => "https://github.com/QuiltMC.png?size=256",
        "forge" => "https://avatars.githubusercontent.com/u/1390178?s=256&v=4",
        "neoforge" => "https://neoforged.net/img/authors/neoforged.png",
        "modrinth" => "https://avatars.githubusercontent.com/u/67560307?s=128&v=4",
        "playit" => "https://raw.githubusercontent.com/playit-cloud/playit-agent/v2.0.2/packages/playit-gui/assets/images/logo-wordmark@2x.png",
        _ => return None,
    })
}

/// PNG or JPEG only: anything else is refused rather than shown.
pub fn image_type(data: &[u8]) -> Option<&'static str> {
    if data.len() > 4 && &data[1..4] == b"PNG" {
        Some("image/png")
    } else if data.len() > 3 && data[..3] == [0xff, 0xd8, 0xff] {
        Some("image/jpeg")
    } else {
        None
    }
}

fn cache_file(name: &str) -> PathBuf {
    app_data_dir().join("brand").join(format!("{name}.img"))
}

/// The icon's bytes, from the cache or its owner.
pub async fn icon(http: &reqwest::Client, name: &str) -> Result<Vec<u8>> {
    if !is_brand(name) {
        return Err(Error::msg("unknown icon"));
    }
    let file = cache_file(name);
    if let Ok(data) = tokio::fs::read(&file).await {
        if image_type(&data).is_some() {
            return Ok(data);
        }
    }
    let data = match name {
        "vanilla" => mojang_icon(http, "icons/icon_256x256.png").await?,
        "snapshot" => mojang_icon(http, "icons/snapshot/icon_256x256.png").await?,
        other => http.get(url_for(other).unwrap()).send().await?.error_for_status()?.bytes().await?.to_vec(),
    };
    if image_type(&data).is_none() {
        return Err(Error::msg("not an image"));
    }
    if let Some(dir) = file.parent() {
        tokio::fs::create_dir_all(dir).await?;
    }
    tokio::fs::write(&file, &data).await?;
    Ok(data)
}

/// An icon from Mojang's asset server, checked against the SHA-1 in the asset index.
async fn mojang_icon(http: &reqwest::Client, key: &str) -> Result<Vec<u8>> {
    #[derive(Deserialize)]
    struct Manifest {
        latest: Latest,
        versions: Vec<Entry>,
    }
    #[derive(Deserialize)]
    struct Latest {
        release: String,
    }
    #[derive(Deserialize)]
    struct Entry {
        id: String,
        url: String,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Version {
        asset_index: Url,
    }
    #[derive(Deserialize)]
    struct Url {
        url: String,
    }
    #[derive(Deserialize)]
    struct Index {
        objects: std::collections::HashMap<String, Object>,
    }
    #[derive(Deserialize)]
    struct Object {
        hash: String,
    }

    let manifest: Manifest = crate::mirrors::send(MANIFEST, |u| http.get(u)).await?.json().await?;
    let latest = manifest
        .versions
        .iter()
        .find(|v| v.id == manifest.latest.release)
        .ok_or_else(|| Error::msg("no latest release"))?;
    let version: Version = crate::mirrors::send(&latest.url, |u| http.get(u)).await?.json().await?;
    let index: Index = crate::mirrors::send(&version.asset_index.url, |u| http.get(u)).await?.json().await?;
    let hash = &index.objects.get(key).ok_or_else(|| Error::msg("icon not in the asset index"))?.hash;
    let url = format!("https://resources.download.minecraft.net/{}/{hash}", &hash[..2]);
    let data = crate::mirrors::send(&url, |u| http.get(u)).await?.bytes().await?.to_vec();
    if to_hex(&Sha1::digest(&data)[..]) != *hash {
        return Err(Error::msg("Minecraft icon was damaged"));
    }
    Ok(data)
}
