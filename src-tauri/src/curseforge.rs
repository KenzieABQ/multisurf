//! CurseForge for the Play side's Discover page: mods, resource packs and shaders.
//! CurseForge's own API needs a key, so this uses MCIM's public mirror of it, which
//! doesn't. Requests go through mirrors::send (the relay when MCIM is blocked), and
//! files are checked against CurseForge's SHA-1s.

use std::collections::HashMap;
use std::path::Path;

use serde::Deserialize;

use crate::content::Kind;
use crate::downloader::{DownloadTask, Downloader};
use crate::error::{Error, Result};
use crate::modrinth::{GalleryImage, License, ProjectDetails, SearchHit, SearchResult, VersionSummary};

const API: &str = "https://mod.mcimirror.top/curseforge/v1";
const GAME: u32 = 432;
const PAGE: u64 = 20;

fn class_id(project_type: &str) -> Result<u32> {
    Ok(match project_type {
        "mod" => 6,
        "resourcepack" => 12,
        "shader" => 6552,
        "modpack" => return Err(Error::msg("Modpacks from CurseForge can’t be installed yet. Try Modrinth.")),
        _ => return Err(Error::msg("Unknown project type")),
    })
}

fn loader_type(loader: &str) -> Option<u32> {
    match loader {
        "forge" => Some(1),
        "fabric" => Some(4),
        "quilt" => Some(5),
        "neoforge" => Some(6),
        _ => None,
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Mod {
    id: u64,
    name: String,
    slug: String,
    #[serde(default)]
    summary: String,
    #[serde(default)]
    download_count: f64,
    logo: Option<Logo>,
    #[serde(default)]
    authors: Vec<Named>,
    links: Option<Links>,
    #[serde(default)]
    screenshots: Vec<Shot>,
    #[serde(default)]
    categories: Vec<Named>,
    date_modified: Option<String>,
    date_released: Option<String>,
    #[serde(default)]
    thumbs_up_count: u64,
    allow_mod_distribution: Option<bool>,
    #[serde(default)]
    latest_files_indexes: Vec<FileIndex>,
    class_id: Option<u32>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Logo {
    url: Option<String>,
    thumbnail_url: Option<String>,
}

#[derive(Deserialize)]
struct Named {
    name: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Links {
    website_url: Option<String>,
    wiki_url: Option<String>,
    issues_url: Option<String>,
    source_url: Option<String>,
}

#[derive(Deserialize)]
struct Shot {
    url: String,
    title: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct FileIndex {
    game_version: String,
    mod_loader: Option<u32>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct File {
    id: u64,
    display_name: String,
    file_name: String,
    file_date: String,
    release_type: u32,
    download_url: Option<String>,
    #[serde(default)]
    hashes: Vec<Hash>,
    #[serde(default)]
    game_versions: Vec<String>,
    #[serde(default)]
    dependencies: Vec<Dependency>,
    #[serde(default)]
    file_length: u64,
    #[serde(default)]
    download_count: u64,
}

#[derive(Deserialize)]
struct Hash {
    value: String,
    algo: u32,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Dependency {
    mod_id: u64,
    relation_type: u32,
}

#[derive(Deserialize)]
struct Data<T> {
    data: T,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Pagination {
    total_count: u64,
}

#[derive(Deserialize)]
struct Page {
    data: Vec<Mod>,
    pagination: Pagination,
}

fn page_url(m: &Mod) -> String {
    m.links.as_ref().and_then(|l| l.website_url.clone()).unwrap_or_else(|| format!("https://www.curseforge.com/minecraft/{}", m.slug))
}

const LOADER_NAMES: &[(u32, &str)] = &[(1, "forge"), (4, "fabric"), (5, "quilt"), (6, "neoforge")];

fn hit(m: Mod, project_type: &str) -> SearchHit {
    let loaders: Vec<String> = m
        .latest_files_indexes
        .iter()
        .filter_map(|f| f.mod_loader.and_then(|l| LOADER_NAMES.iter().find(|(n, _)| *n == l)).map(|(_, s)| s.to_string()))
        .fold(Vec::new(), |mut acc, l| {
            if !acc.contains(&l) {
                acc.push(l);
            }
            acc
        });
    SearchHit {
        page_url: Some(page_url(&m)),
        external: m.allow_mod_distribution == Some(false),
        provider: "curseforge".into(),
        project_id: m.id.to_string(),
        slug: m.slug,
        title: m.name,
        description: m.summary,
        author: m.authors.into_iter().next().map(|a| a.name).unwrap_or_default(),
        downloads: m.download_count as u64,
        icon_url: m.logo.and_then(|l| l.thumbnail_url.or(l.url)),
        categories: loaders.clone(),
        display_categories: loaders,
        versions: Vec::new(),
        project_type: project_type.to_string(),
    }
}

pub async fn search(http: &reqwest::Client, query: &str, project_type: &str, game_version: Option<&str>, loader: Option<&str>, offset: u64) -> Result<SearchResult> {
    let class = class_id(project_type)?;
    let mut params: Vec<(&str, String)> = vec![
        ("gameId", GAME.to_string()),
        ("classId", class.to_string()),
        ("pageSize", PAGE.to_string()),
        // CurseForge serves the first 10,000 results only.
        ("index", offset.min(10_000 - PAGE).to_string()),
        ("sortField", if query.trim().is_empty() { "2" } else { "1" }.to_string()),
        ("sortOrder", "desc".into()),
    ];
    if !query.trim().is_empty() {
        params.push(("searchFilter", query.trim().chars().take(100).collect()));
    }
    if let Some(v) = game_version {
        params.push(("gameVersion", v.to_string()));
    }
    if project_type == "mod" {
        if let Some(t) = loader.and_then(loader_type) {
            params.push(("modLoaderType", t.to_string()));
        }
    }
    let page: Page = crate::mirrors::send(&format!("{API}/mods/search"), |u| http.get(u).query(&params)).await?.json().await?;
    Ok(SearchResult {
        total_hits: page.pagination.total_count.min(10_000),
        offset,
        hits: page.data.into_iter().map(|m| hit(m, project_type)).collect(),
    })
}

fn check_id(id: &str) -> Result<()> {
    if id.is_empty() || id.len() > 12 || !id.chars().all(|c| c.is_ascii_digit()) {
        return Err(Error::msg("That isn’t a CurseForge project"));
    }
    Ok(())
}

async fn files(http: &reqwest::Client, id: &str, game_version: Option<&str>, loader: Option<u32>, size: u32) -> Result<Vec<File>> {
    let mut params: Vec<(&str, String)> = vec![("pageSize", size.to_string())];
    if let Some(v) = game_version {
        params.push(("gameVersion", v.to_string()));
    }
    if let Some(l) = loader {
        params.push(("modLoaderType", l.to_string()));
    }
    let mut list: Vec<File> = crate::mirrors::send(&format!("{API}/mods/{id}/files"), |u| http.get(u).query(&params)).await?.json::<Data<Vec<File>>>().await?.data;
    list.sort_by(|a, b| b.file_date.cmp(&a.file_date));
    Ok(list)
}

pub async fn details(http: &reqwest::Client, id: &str) -> Result<ProjectDetails> {
    check_id(id)?;
    let m: Mod = crate::mirrors::send(&format!("{API}/mods/{id}"), |u| http.get(u)).await?.json::<Data<Mod>>().await?.data;
    let recent = files(http, id, None, None, 8).await.unwrap_or_default();
    let mut game_versions: Vec<String> = m.latest_files_indexes.iter().map(|f| f.game_version.clone()).filter(|v| v.starts_with(|c: char| c.is_ascii_digit())).collect();
    game_versions.sort_by(|a, b| crate::forge::compare_versions(a, b));
    game_versions.dedup();
    let loaders: Vec<String> = m
        .latest_files_indexes
        .iter()
        .filter_map(|f| f.mod_loader.and_then(|l| LOADER_NAMES.iter().find(|(n, _)| *n == l)).map(|(_, s)| s.to_string()))
        .fold(Vec::new(), |mut acc, l| {
            if !acc.contains(&l) {
                acc.push(l);
            }
            acc
        });
    let project_type = match m.class_id {
        Some(12) => "resourcepack",
        Some(6552) => "shader",
        Some(4471) => "modpack",
        _ => "mod",
    };
    let links = m.links.as_ref();
    Ok(ProjectDetails {
        id: m.id.to_string(),
        slug: m.slug.clone(),
        title: m.name.clone(),
        description: m.summary.clone(),
        // MCIM doesn't mirror CurseForge's long descriptions.
        body: m.summary.clone(),
        icon_url: m.logo.as_ref().and_then(|l| l.url.clone().or(l.thumbnail_url.clone())),
        project_type: project_type.into(),
        downloads: m.download_count as u64,
        followers: m.thumbs_up_count,
        categories: m.categories.iter().map(|c| c.name.clone()).collect(),
        loaders,
        game_versions,
        client_side: String::new(),
        server_side: String::new(),
        published: m.date_released.clone().unwrap_or_default(),
        updated: m.date_modified.clone().unwrap_or_default(),
        license: None::<License>,
        source_url: links.and_then(|l| l.source_url.clone()),
        issues_url: links.and_then(|l| l.issues_url.clone()),
        wiki_url: links.and_then(|l| l.wiki_url.clone()),
        discord_url: None,
        gallery: m.screenshots.iter().map(|s| GalleryImage { url: s.url.clone(), featured: false, title: s.title.clone() }).collect(),
        recent_versions: recent
            .iter()
            .map(|f| VersionSummary {
                id: f.id.to_string(),
                name: f.display_name.clone(),
                version_number: f.display_name.clone(),
                game_versions: f.game_versions.iter().filter(|v| v.starts_with(|c: char| c.is_ascii_digit())).cloned().collect(),
                loaders: f.game_versions.iter().filter(|v| !v.starts_with(|c: char| c.is_ascii_digit())).map(|v| v.to_lowercase()).collect(),
                date_published: f.file_date.clone(),
                downloads: f.download_count,
                version_type: match f.release_type {
                    1 => "release",
                    2 => "beta",
                    _ => "alpha",
                }
                .into(),
            })
            .collect(),
        provider: "curseforge".into(),
        page_url: Some(page_url(&m)),
    })
}

/// Installs a project's newest file that fits, and for mods the ones it requires.
pub async fn install(
    http: &reqwest::Client,
    downloader: &Downloader,
    game_dir: &Path,
    kind: Kind,
    project_id: &str,
    minecraft: &str,
    loader: &str,
) -> Result<Vec<String>> {
    check_id(project_id)?;
    if kind == Kind::Mods && loader == "vanilla" {
        return Err(Error::msg("Mods need a mod loader. Make an instance with one first."));
    }
    let dir = crate::content::folder(game_dir, kind);
    std::fs::create_dir_all(&dir)?;
    let loader_filter = if kind == Kind::Mods { loader_type(loader) } else { None };
    let mut queue = vec![(project_id.to_string(), 0)];
    let mut seen: HashMap<String, ()> = HashMap::new();
    let mut installed = Vec::new();
    while let Some((id, depth)) = queue.pop() {
        if seen.insert(id.clone(), ()).is_some() || depth > 4 {
            continue;
        }
        let m: Mod = crate::mirrors::send(&format!("{API}/mods/{id}"), |u| http.get(u)).await?.json::<Data<Mod>>().await?.data;
        let list = files(http, &id, Some(minecraft), loader_filter, 50).await?;
        let Some(file) = list.iter().find(|f| f.release_type == 1).or_else(|| list.first()) else {
            if depth == 0 {
                return Err(Error::msg(format!("{} has no file for Minecraft {minecraft}{}", m.name, if kind == Kind::Mods { format!(" and {loader}") } else { String::new() })));
            }
            continue;
        };
        let name = Path::new(&file.file_name).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        let wanted = match kind {
            Kind::Mods => name.ends_with(".jar"),
            _ => name.ends_with(".zip"),
        };
        if name.is_empty() || name.starts_with('.') || !wanted {
            return Err(Error::msg(format!("{}’s file isn’t one Multisurf can add here", m.name)));
        }
        let url = file
            .download_url
            .clone()
            .ok_or_else(|| Error::msg(format!("{}’s author only allows downloads from the CurseForge website. Open its page to get it.", m.name)))?;
        if !reqwest::Url::parse(&url).ok().and_then(|u| u.host_str().map(|h| h.ends_with("forgecdn.net"))).unwrap_or(false) {
            return Err(Error::msg(format!("{}’s download isn’t hosted on CurseForge", m.name)));
        }
        downloader
            .fetch_one(&DownloadTask {
                url,
                path: dir.join(&name),
                sha1: file.hashes.iter().find(|h| h.algo == 1).map(|h| h.value.clone()),
                size: (file.file_length > 0).then_some(file.file_length),
            })
            .await?;
        installed.push(name);
        if kind == Kind::Mods {
            for d in &file.dependencies {
                if d.relation_type == 3 {
                    queue.push((d.mod_id.to_string(), depth + 1));
                }
            }
        }
    }
    Ok(installed)
}
