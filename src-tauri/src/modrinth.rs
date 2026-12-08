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
    /// Which catalog it's from: "modrinth" or "curseforge".
    #[serde(default = "modrinth_provider")]
    pub provider: String,
    #[serde(default)]
    pub page_url: Option<String>,
    /// Only downloadable from the catalog's website.
    #[serde(default)]
    pub external: bool,
}

fn modrinth_provider() -> String {
    "modrinth".into()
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
    #[serde(default)]
    pub date_published: String,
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

/// Everything a project page shows: Modrinth's own fields, passed through.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectDetails {
    pub id: String,
    pub slug: String,
    pub title: String,
    pub description: String,
    #[serde(default)]
    pub body: String,
    #[serde(alias = "icon_url", default)]
    pub icon_url: Option<String>,
    #[serde(alias = "project_type", default)]
    pub project_type: String,
    #[serde(default)]
    pub downloads: u64,
    #[serde(default)]
    pub followers: u64,
    #[serde(default)]
    pub categories: Vec<String>,
    #[serde(default)]
    pub loaders: Vec<String>,
    #[serde(alias = "game_versions", default)]
    pub game_versions: Vec<String>,
    #[serde(alias = "client_side", default)]
    pub client_side: String,
    #[serde(alias = "server_side", default)]
    pub server_side: String,
    #[serde(default)]
    pub published: String,
    #[serde(default)]
    pub updated: String,
    #[serde(default)]
    pub license: Option<License>,
    #[serde(alias = "source_url", default)]
    pub source_url: Option<String>,
    #[serde(alias = "issues_url", default)]
    pub issues_url: Option<String>,
    #[serde(alias = "wiki_url", default)]
    pub wiki_url: Option<String>,
    #[serde(alias = "discord_url", default)]
    pub discord_url: Option<String>,
    #[serde(default)]
    pub gallery: Vec<GalleryImage>,
    /// Filled in separately: the newest few releases.
    #[serde(default)]
    pub recent_versions: Vec<VersionSummary>,
    #[serde(default = "modrinth_provider")]
    pub provider: String,
    #[serde(default)]
    pub page_url: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct License {
    pub id: String,
    #[serde(default)]
    pub name: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GalleryImage {
    pub url: String,
    #[serde(default)]
    pub featured: bool,
    #[serde(default)]
    pub title: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VersionSummary {
    pub id: String,
    #[serde(default)]
    pub name: String,
    #[serde(alias = "version_number")]
    pub version_number: String,
    #[serde(alias = "game_versions", default)]
    pub game_versions: Vec<String>,
    #[serde(default)]
    pub loaders: Vec<String>,
    #[serde(alias = "date_published", default)]
    pub date_published: String,
    #[serde(default)]
    pub downloads: u64,
    #[serde(alias = "version_type", default)]
    pub version_type: String,
}

/// A project's page, with its eight newest releases.
pub async fn project_details(http: &reqwest::Client, id: &str) -> Result<ProjectDetails> {
    check_id(id)?;
    let project_url = format!("{API}/project/{id}");
    let versions_url = format!("{API}/project/{id}/version");
    let project = crate::mirrors::send(&project_url, |u| http.get(u));
    let versions = crate::mirrors::send(&versions_url, |u| http.get(u));
    let (project, versions) = tokio::join!(project, versions);
    let mut details: ProjectDetails = project?.json().await?;
    if let Ok(resp) = versions {
        let mut list: Vec<VersionSummary> = resp.json().await.unwrap_or_default();
        // Newest first: a mirror can list them in another order.
        list.sort_by(|a, b| b.date_published.cmp(&a.date_published));
        list.truncate(8);
        details.recent_versions = list;
    }
    details.page_url = Some(format!("https://modrinth.com/{}/{}", details.project_type, details.slug));
    Ok(details)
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
    let params = [("query", query), ("facets", facets.as_str()), ("index", index), ("limit", "20"), ("offset", offset_s.as_str())];
    let resp = crate::mirrors::send(&format!("{API}/search"), |u| http.get(u).query(&params)).await?;
    Ok(resp.json().await?)
}

pub async fn project(http: &reqwest::Client, id: &str) -> Result<Project> {
    check_id(id)?;
    Ok(crate::mirrors::send(&format!("{API}/project/{id}"), |u| http.get(u)).await?.json().await?)
}

pub async fn version(http: &reqwest::Client, id: &str) -> Result<Version> {
    check_id(id)?;
    Ok(crate::mirrors::send(&format!("{API}/version/{id}"), |u| http.get(u)).await?.json().await?)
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
    let mut list: Vec<Version> = crate::mirrors::send(&format!("{API}/project/{project_id}/version"), |u| http.get(u).query(&query)).await?.json().await?;
    // Modrinth sends them newest first; a mirror (MCIM) may not. The dates are RFC 3339 in UTC, so they sort as text.
    list.sort_by(|a, b| b.date_published.cmp(&a.date_published));
    Ok(list)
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
    let body = serde_json::json!({ "hashes": hashes, "algorithm": "sha1" });
    let found: HashMap<String, Hit> = crate::mirrors::send(&format!("{API}/version_files"), |u| http.post(u).json(&body)).await?.json().await?;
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
