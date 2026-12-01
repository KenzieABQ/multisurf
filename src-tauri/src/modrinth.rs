//! A small client for Modrinth's public API (https://docs.modrinth.com/api): search,
//! project versions, and downloading a version's files with their published hashes.

use std::collections::HashMap;

use serde::{Deserialize, Serialize};

use crate::error::{Error, Result};

const API: &str = "https://api.modrinth.com/v2";

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchHit {
    #[serde(alias = "project_id")]
    pub project_id: String,
    pub slug: String,
    pub title: String,
    pub description: String,
    #[serde(default)]
    pub author: String,
    #[serde(default)]
    pub downloads: u64,
    #[serde(alias = "icon_url", default)]
    pub icon_url: Option<String>,
    #[serde(default)]
    pub categories: Vec<String>,
    #[serde(alias = "display_categories", default)]
    pub display_categories: Vec<String>,
    #[serde(default)]
    pub versions: Vec<String>,
    #[serde(alias = "project_type", default)]
    pub project_type: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchResult {
    pub hits: Vec<SearchHit>,
    #[serde(alias = "total_hits")]
    pub total_hits: u64,
    pub offset: u64,
}

#[derive(Clone, Debug, Deserialize)]
pub struct Version {
    pub id: String,
    pub version_number: String,
    #[serde(default)]
    pub loaders: Vec<String>,
    pub files: Vec<VersionFile>,
    #[serde(default)]
    pub dependencies: Vec<Dependency>,
}

#[derive(Clone, Debug, Deserialize)]
pub struct VersionFile {
    pub url: String,
    pub filename: String,
    #[serde(default)]
    pub primary: bool,
    #[serde(default)]
    pub hashes: HashMap<String, String>,
    #[serde(default)]
    pub size: u64,
}

#[derive(Clone, Debug, Deserialize)]
pub struct Dependency {
    pub project_id: Option<String>,
    pub dependency_type: String,
}

#[derive(Clone, Debug, Deserialize)]
pub struct Project {
    pub id: String,
    pub title: String,
    pub icon_url: Option<String>,
    pub project_type: String,
}

impl Version {
    /// The file to download: the one marked primary, else the first.
    pub fn primary_file(&self) -> Option<&VersionFile> {
        self.files.iter().find(|f| f.primary).or_else(|| self.files.first())
    }
}

/// Search projects. `project_type` is modpack, mod, resourcepack or shader.
pub async fn search(
    http: &reqwest::Client,
    query: &str,
    project_type: &str,
    game_version: Option<&str>,
    loaders: &[&str],
    offset: u64,
) -> Result<SearchResult> {
    let mut facets: Vec<Vec<String>> = vec![vec![format!("project_type:{project_type}")]];
    if !loaders.is_empty() {
        facets.push(loaders.iter().map(|l| format!("categories:{l}")).collect());
    }
    if let Some(v) = game_version {
        facets.push(vec![format!("versions:{v}")]);
    }
    let facets = serde_json::to_string(&facets)?;
    let index = if query.trim().is_empty() { "downloads" } else { "relevance" };
    let offset_s = offset.to_string();
    let resp = http
        .get(format!("{API}/search"))
        .query(&[("query", query), ("facets", facets.as_str()), ("index", index), ("limit", "20"), ("offset", offset_s.as_str())])
        .send()
        .await?
        .error_for_status()?;
    Ok(resp.json().await?)
}

pub async fn project(http: &reqwest::Client, id: &str) -> Result<Project> {
    check_id(id)?;
    Ok(http.get(format!("{API}/project/{id}")).send().await?.error_for_status()?.json().await?)
}

pub async fn version(http: &reqwest::Client, id: &str) -> Result<Version> {
    check_id(id)?;
    Ok(http.get(format!("{API}/version/{id}")).send().await?.error_for_status()?.json().await?)
}

/// A project's versions, newest first, filtered by loader and game version when given.
pub async fn versions(http: &reqwest::Client, project_id: &str, loaders: &[&str], game_version: Option<&str>) -> Result<Vec<Version>> {
    check_id(project_id)?;
    let mut query: Vec<(&str, String)> = Vec::new();
    if !loaders.is_empty() {
        query.push(("loaders", serde_json::to_string(loaders)?));
    }
    if let Some(v) = game_version {
        query.push(("game_versions", serde_json::to_string(&[v])?));
    }
    Ok(http
        .get(format!("{API}/project/{project_id}/version"))
        .query(&query)
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?)
}

/// The Modrinth projects that files with these SHA-1s belong to (files Modrinth doesn't
/// know are left out).
pub async fn projects_by_sha1(http: &reqwest::Client, hashes: &[String]) -> Result<std::collections::HashSet<String>> {
    if hashes.is_empty() {
        return Ok(Default::default());
    }
    #[derive(Deserialize)]
    struct Hit {
        project_id: String,
    }
    let found: HashMap<String, Hit> = http
        .post(format!("{API}/version_files"))
        .json(&serde_json::json!({ "hashes": hashes, "algorithm": "sha1" }))
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;
    Ok(found.into_values().map(|h| h.project_id).collect())
}

/// Project and version ids are short base62 strings or slugs; refuse anything else
/// before it goes into a URL.
fn check_id(id: &str) -> Result<()> {
    if id.is_empty() || id.len() > 64 || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return Err(Error::msg("That isn’t a Modrinth project"));
    }
    Ok(())
}

/// Hosts Modrinth allows modpack files to come from (the .mrpack spec's allow-list).
pub fn allowed_download(url: &str) -> bool {
    let Ok(u) = reqwest::Url::parse(url) else { return false };
    u.scheme() == "https"
        && matches!(
            u.host_str(),
            Some("cdn.modrinth.com" | "github.com" | "raw.githubusercontent.com" | "gitlab.com")
        )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn download_allow_list() {
        assert!(allowed_download("https://cdn.modrinth.com/data/AANobbMI/versions/x/sodium.jar"));
        assert!(allowed_download("https://github.com/a/b/releases/download/1/x.jar"));
        assert!(!allowed_download("http://cdn.modrinth.com/x.jar"));
        assert!(!allowed_download("https://evil.example.com/x.jar"));
    }

    #[test]
    fn ids_are_checked() {
        assert!(check_id("AANobbMI").is_ok());
        assert!(check_id("fabulously-optimized").is_ok());
        assert!(check_id("../etc").is_err());
    }
}
