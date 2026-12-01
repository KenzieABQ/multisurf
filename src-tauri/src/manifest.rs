//! Mojang metadata: the version manifest, per-version JSON, asset indexes, and the
//! rule engine that decides which libraries/arguments apply on this Mac.

use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::time::{Duration, SystemTime};

use serde::{Deserialize, Serialize};

use crate::config::Paths;
use crate::downloader::{DownloadTask, Downloader};
use crate::error::{Error, Result};
use crate::java_detector::Arch;

pub const VERSION_MANIFEST_URL: &str =
    "https://piston-meta.mojang.com/mc/game/version_manifest_v2.json";
pub const LIBRARIES_URL: &str = "https://libraries.minecraft.net/";
pub const RESOURCES_URL: &str = "https://resources.download.minecraft.net/";

/// Re-fetch the manifest at most this often unless the user explicitly refreshes.
const MANIFEST_TTL: Duration = Duration::from_secs(60 * 30);

// ───────────────────────────── version manifest ─────────────────────────────

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VersionManifest {
    pub latest: Latest,
    pub versions: Vec<ManifestEntry>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Latest {
    pub release: String,
    pub snapshot: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ManifestEntry {
    pub id: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub url: String,
    pub time: String,
    pub release_time: String,
    pub sha1: String,
    #[serde(default)]
    pub compliance_level: u32,
}

/// What the UI shows in the version list.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VersionSummary {
    pub id: String,
    pub kind: String,
    pub release_time: String,
    pub installed: bool,
    /// Present on disk but not in Mojang's manifest (e.g. a Fabric profile).
    pub local: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VersionList {
    pub latest_release: Option<String>,
    pub latest_snapshot: Option<String>,
    pub versions: Vec<VersionSummary>,
    /// True when Mojang could not be reached and the cached manifest was used.
    pub offline: bool,
}

/// Fetch the manifest, using the on-disk cache when it is fresh or when the network
/// is unavailable. Returns `(manifest, served_from_cache_because_offline)`.
pub async fn load_manifest(
    client: &reqwest::Client,
    paths: &Paths,
    force_refresh: bool,
) -> Result<(VersionManifest, bool)> {
    let cache = &paths.manifest_cache;
    let fresh = std::fs::metadata(cache)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| SystemTime::now().duration_since(t).ok())
        .is_some_and(|age| age < MANIFEST_TTL);

    if fresh && !force_refresh {
        if let Ok(m) = read_json::<VersionManifest>(cache) {
            return Ok((m, false));
        }
    }

    let fetched = async {
        let bytes = client
            .get(VERSION_MANIFEST_URL)
            .timeout(Duration::from_secs(10))
            .send()
            .await?
            .error_for_status()?
            .bytes()
            .await?;
        let manifest: VersionManifest = serde_json::from_slice(&bytes)?;
        let _ = std::fs::write(cache, &bytes);
        Ok::<_, Error>(manifest)
    }
    .await;

    match fetched {
        Ok(m) => Ok((m, false)),
        Err(err) => match read_json::<VersionManifest>(cache) {
            Ok(m) => Ok((m, true)),
            Err(_) => Err(Error::msg(format!(
                "Could not download the version list and no cached copy exists: {err}"
            ))),
        },
    }
}

/// Merge Mojang's manifest with versions already on disk (including modded ones).
pub fn build_version_list(manifest: Option<&VersionManifest>, paths: &Paths, offline: bool) -> VersionList {
    let installed: HashSet<String> = std::fs::read_dir(&paths.versions)
        .map(|rd| {
            rd.filter_map(|e| e.ok())
                .filter_map(|e| e.file_name().into_string().ok())
                .filter(|id| paths.version_json(id).is_file())
                .collect()
        })
        .unwrap_or_default();

    let mut versions: Vec<VersionSummary> = Vec::new();
    let mut known = HashSet::new();
    if let Some(m) = manifest {
        for e in &m.versions {
            known.insert(e.id.clone());
            versions.push(VersionSummary {
                id: e.id.clone(),
                kind: e.kind.clone(),
                release_time: e.release_time.clone(),
                installed: installed.contains(&e.id),
                local: false,
            });
        }
    }

    // Local-only versions (Fabric/Quilt installers, hand-copied versions).
    let mut local: Vec<VersionSummary> = installed
        .iter()
        .filter(|id| !known.contains(*id))
        .filter_map(|id| {
            let v: serde_json::Value = read_json(&paths.version_json(id)).ok()?;
            Some(VersionSummary {
                id: id.clone(),
                kind: v["type"].as_str().unwrap_or("release").to_string(),
                release_time: v["releaseTime"].as_str().unwrap_or("").to_string(),
                installed: true,
                local: true,
            })
        })
        .collect();
    local.sort_by(|a, b| b.release_time.cmp(&a.release_time));
    local.extend(versions);

    VersionList {
        latest_release: manifest.map(|m| m.latest.release.clone()),
        latest_snapshot: manifest.map(|m| m.latest.snapshot.clone()),
        versions: local,
        offline,
    }
}

// ───────────────────────────── version JSON ─────────────────────────────

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VersionJson {
    pub id: String,
    pub inherits_from: Option<String>,
    pub main_class: Option<String>,
    /// Pre-1.13 space-separated game arguments.
    pub minecraft_arguments: Option<String>,
    /// 1.13+ structured arguments with rules.
    pub arguments: Option<Arguments>,
    pub asset_index: Option<AssetIndexRef>,
    pub assets: Option<String>,
    pub downloads: Option<VersionDownloads>,
    #[serde(default)]
    pub libraries: Vec<Library>,
    pub java_version: Option<JavaVersionReq>,
    pub logging: Option<Logging>,
    #[serde(rename = "type")]
    pub kind: Option<String>,
    /// Which version's client jar to use (set for inherited/modded versions).
    pub jar: Option<String>,
}

#[derive(Clone, Debug, Default, Deserialize)]
pub struct Arguments {
    #[serde(default)]
    pub game: Vec<Argument>,
    #[serde(default)]
    pub jvm: Vec<Argument>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(untagged)]
pub enum Argument {
    Plain(String),
    Conditional {
        #[serde(default)]
        rules: Vec<Rule>,
        value: ArgValue,
    },
}

#[derive(Clone, Debug, Deserialize)]
#[serde(untagged)]
pub enum ArgValue {
    One(String),
    Many(Vec<String>),
}

impl ArgValue {
    pub fn values(&self) -> Vec<&str> {
        match self {
            ArgValue::One(s) => vec![s.as_str()],
            ArgValue::Many(v) => v.iter().map(String::as_str).collect(),
        }
    }
}

#[derive(Clone, Debug, Deserialize)]
pub struct Rule {
    pub action: RuleAction,
    pub os: Option<OsRule>,
    pub features: Option<HashMap<String, bool>>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RuleAction {
    Allow,
    Disallow,
}

#[derive(Clone, Debug, Default, Deserialize)]
pub struct OsRule {
    pub name: Option<String>,
    pub version: Option<String>,
    pub arch: Option<String>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssetIndexRef {
    pub id: String,
    pub sha1: String,
    pub size: u64,
    pub url: String,
}

#[derive(Clone, Debug, Default, Deserialize)]
pub struct VersionDownloads {
    pub client: Option<Download>,
}

#[derive(Clone, Debug, Deserialize)]
pub struct Download {
    pub sha1: Option<String>,
    pub size: Option<u64>,
    pub url: String,
}

#[derive(Clone, Debug, Deserialize)]
pub struct Library {
    pub name: String,
    pub downloads: Option<LibraryDownloads>,
    pub rules: Option<Vec<Rule>>,
    /// Legacy natives map, e.g. `{"osx": "natives-osx"}` (may contain `${arch}`).
    pub natives: Option<HashMap<String, String>>,
    pub extract: Option<Extract>,
    /// Maven repository base for loader libraries without a `downloads` block.
    pub url: Option<String>,
    pub sha1: Option<String>,
    pub size: Option<u64>,
}

#[derive(Clone, Debug, Default, Deserialize)]
pub struct LibraryDownloads {
    pub artifact: Option<Artifact>,
    pub classifiers: Option<HashMap<String, Artifact>>,
}

#[derive(Clone, Debug, Deserialize)]
pub struct Artifact {
    pub path: Option<String>,
    pub sha1: Option<String>,
    pub size: Option<u64>,
    #[serde(default)]
    pub url: String,
}

#[derive(Clone, Debug, Default, Deserialize)]
pub struct Extract {
    #[serde(default)]
    pub exclude: Vec<String>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JavaVersionReq {
    pub major_version: u32,
}

#[derive(Clone, Debug, Deserialize)]
pub struct Logging {
    pub client: Option<LoggingConfig>,
}

#[derive(Clone, Debug, Deserialize)]
pub struct LoggingConfig {
    pub argument: String,
    pub file: LogFile,
}

#[derive(Clone, Debug, Deserialize)]
pub struct LogFile {
    pub id: String,
    pub sha1: String,
    pub size: u64,
    pub url: String,
}

#[derive(Clone, Debug, Deserialize)]
pub struct AssetIndex {
    #[serde(default)]
    pub objects: HashMap<String, AssetObject>,
    /// 1.6–1.7.2: assets must be laid out by name under `assets/virtual/<id>`.
    #[serde(default, rename = "virtual")]
    pub is_virtual: bool,
    /// Pre-1.6: assets must be copied into `<gameDir>/resources`.
    #[serde(default)]
    pub map_to_resources: bool,
}

#[derive(Clone, Debug, Deserialize)]
pub struct AssetObject {
    pub hash: String,
    pub size: u64,
}

impl VersionJson {
    pub fn required_java(&self) -> u32 {
        self.java_version.as_ref().map(|j| j.major_version).unwrap_or(8)
    }

    /// Id whose `<id>.jar` is the client jar.
    pub fn jar_id(&self) -> &str {
        self.jar.as_deref().unwrap_or(&self.id)
    }

    pub fn assets_id(&self) -> String {
        self.asset_index
            .as_ref()
            .map(|a| a.id.clone())
            .or_else(|| self.assets.clone())
            .unwrap_or_else(|| "legacy".into())
    }
}

/// Load a version JSON (downloading and SHA-1-verifying it if needed) and resolve
/// `inheritsFrom` chains, so Fabric/Quilt profiles work too.
pub async fn load_version(
    downloader: &Downloader,
    paths: &Paths,
    manifest: Option<&VersionManifest>,
    id: &str,
) -> Result<VersionJson> {
    let mut chain = Vec::new();
    let mut next = Some(id.to_string());
    while let Some(cur) = next.take() {
        if chain.len() > 8 {
            return Err(Error::msg("inheritsFrom chain is too deep"));
        }
        let json = ensure_version_json(downloader, paths, manifest, &cur).await?;
        next = json.inherits_from.clone();
        chain.push(json);
    }
    // chain = [child, parent, grandparent…]; fold from the root down.
    let mut merged = chain.pop().expect("non-empty chain");
    while let Some(child) = chain.pop() {
        merged = merge(merged, child);
    }
    Ok(merged)
}

async fn ensure_version_json(
    downloader: &Downloader,
    paths: &Paths,
    manifest: Option<&VersionManifest>,
    id: &str,
) -> Result<VersionJson> {
    let path = paths.version_json(id);
    if let Some(entry) = manifest.and_then(|m| m.versions.iter().find(|v| v.id == id)) {
        downloader
            .fetch_one(&DownloadTask {
                url: entry.url.clone(),
                path: path.clone(),
                sha1: Some(entry.sha1.clone()),
                size: None,
            })
            .await?;
    } else if !path.is_file() {
        return Err(Error::msg(format!(
            "Version {id} is not installed and Mojang's version list is unavailable"
        )));
    }
    read_json(&path)
}

fn merge(parent: VersionJson, child: VersionJson) -> VersionJson {
    // Child libraries win: drop parent libraries the child overrides (same group:artifact:classifier).
    let child_keys: HashSet<String> = child
        .libraries
        .iter()
        .filter_map(|l| MavenCoord::parse(&l.name).map(|c| c.key()))
        .collect();
    let mut libraries = child.libraries;
    libraries.extend(parent.libraries.into_iter().filter(|l| {
        MavenCoord::parse(&l.name).map_or(true, |c| !child_keys.contains(&c.key()))
    }));

    let arguments = match (parent.arguments, child.arguments) {
        (Some(mut p), Some(c)) => {
            p.game.extend(c.game);
            p.jvm.extend(c.jvm);
            Some(p)
        }
        (p, c) => c.or(p),
    };

    VersionJson {
        id: child.id,
        inherits_from: None,
        main_class: child.main_class.or(parent.main_class),
        minecraft_arguments: child.minecraft_arguments.or(parent.minecraft_arguments),
        arguments,
        asset_index: child.asset_index.or(parent.asset_index),
        assets: child.assets.or(parent.assets),
        downloads: child.downloads.or(parent.downloads),
        libraries,
        java_version: child.java_version.or(parent.java_version),
        logging: child.logging.or(parent.logging),
        kind: child.kind.or(parent.kind),
        jar: child.jar.or(parent.jar).or(Some(parent.id)),
    }
}

pub fn read_json<T: serde::de::DeserializeOwned>(path: &Path) -> Result<T> {
    Ok(serde_json::from_slice(&std::fs::read(path)?)?)
}

// ───────────────────────────── rules ─────────────────────────────

/// The environment rules are evaluated against. `arch` is the architecture of the
/// **JVM that will run the game**, because that is what decides which natives load.
#[derive(Clone, Debug)]
pub struct RuleEnv {
    pub arch: Arch,
    pub features: HashMap<String, bool>,
}

impl RuleEnv {
    pub fn new(arch: Arch) -> Self {
        Self { arch, features: HashMap::new() }
    }

    /// Mojang semantics: no rules → allowed. Otherwise start disallowed and let
    /// every matching rule overwrite the verdict; the last match wins.
    pub fn allows(&self, rules: &[Rule]) -> bool {
        if rules.is_empty() {
            return true;
        }
        let mut allowed = false;
        for rule in rules {
            if self.matches(rule) {
                allowed = rule.action == RuleAction::Allow;
            }
        }
        allowed
    }

    fn matches(&self, rule: &Rule) -> bool {
        if let Some(os) = &rule.os {
            if let Some(name) = &os.name {
                if name != "osx" && name != "macos" {
                    return false;
                }
            }
            if let Some(arch) = &os.arch {
                if !self.arch_matches(arch) {
                    return false;
                }
            }
            // OS version regexes in Mojang JSONs only target ancient OS X (e.g. `^10\.5\.\d$`),
            // which can never be the host on Apple Silicon, so such rules never match.
            if os.version.is_some() {
                return false;
            }
        }
        if let Some(features) = &rule.features {
            for (k, v) in features {
                if self.features.get(k).copied().unwrap_or(false) != *v {
                    return false;
                }
            }
        }
        true
    }

    fn arch_matches(&self, arch: &str) -> bool {
        match arch {
            "arm64" | "aarch64" => self.arch == Arch::Arm64,
            "x86_64" | "amd64" | "x64" => self.arch == Arch::X86_64,
            // "x86" means 32-bit in Mojang JSONs. macOS has no 32-bit JVMs.
            _ => false,
        }
    }
}

// ───────────────────────────── Maven coordinates ─────────────────────────────

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct MavenCoord {
    pub group: String,
    pub artifact: String,
    pub version: String,
    pub classifier: Option<String>,
    pub ext: String,
}

impl MavenCoord {
    /// `group:artifact:version[:classifier][@ext]`
    pub fn parse(name: &str) -> Option<Self> {
        let (coord, ext) = match name.split_once('@') {
            Some((c, e)) => (c, e.to_string()),
            None => (name, "jar".to_string()),
        };
        let parts: Vec<&str> = coord.split(':').collect();
        if parts.len() < 3 {
            return None;
        }
        Some(Self {
            group: parts[0].to_string(),
            artifact: parts[1].to_string(),
            version: parts[2].to_string(),
            classifier: parts.get(3).map(|s| s.to_string()),
            ext,
        })
    }

    pub fn key(&self) -> String {
        format!(
            "{}:{}:{}",
            self.group,
            self.artifact,
            self.classifier.as_deref().unwrap_or("")
        )
    }

    pub fn path(&self) -> String {
        let classifier = self
            .classifier
            .as_ref()
            .map(|c| format!("-{c}"))
            .unwrap_or_default();
        format!(
            "{}/{}/{}/{}-{}{}.{}",
            self.group.replace('.', "/"),
            self.artifact,
            self.version,
            self.artifact,
            self.version,
            classifier,
            self.ext
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rules(json: &str) -> Vec<Rule> {
        serde_json::from_str(json).unwrap()
    }

    #[test]
    fn osx_allow_rule() {
        let env = RuleEnv::new(Arch::Arm64);
        assert!(env.allows(&rules(r#"[{"action":"allow","os":{"name":"osx"}}]"#)));
        assert!(!env.allows(&rules(r#"[{"action":"allow","os":{"name":"linux"}}]"#)));
        assert!(!env.allows(&rules(
            r#"[{"action":"allow"},{"action":"disallow","os":{"name":"osx"}}]"#
        )));
    }

    #[test]
    fn arch_rules_follow_the_jvm() {
        let r = rules(r#"[{"action":"allow","os":{"name":"osx","arch":"arm64"}}]"#);
        assert!(RuleEnv::new(Arch::Arm64).allows(&r));
        assert!(!RuleEnv::new(Arch::X86_64).allows(&r));
        // 32-bit only flags never apply.
        let x86 = rules(r#"[{"action":"allow","os":{"arch":"x86"}}]"#);
        assert!(!RuleEnv::new(Arch::Arm64).allows(&x86));
    }

    #[test]
    fn ancient_osx_version_rule_does_not_match() {
        let r = rules(r#"[{"action":"allow"},{"action":"disallow","os":{"name":"osx","version":"^10\\.5\\.\\d$"}}]"#);
        assert!(RuleEnv::new(Arch::Arm64).allows(&r));
    }

    #[test]
    fn feature_rules() {
        let r = rules(r#"[{"action":"allow","features":{"has_custom_resolution":true}}]"#);
        let mut env = RuleEnv::new(Arch::Arm64);
        assert!(!env.allows(&r));
        env.features.insert("has_custom_resolution".into(), true);
        assert!(env.allows(&r));
    }

    #[test]
    fn maven_paths() {
        let c = MavenCoord::parse("org.lwjgl:lwjgl:3.3.1:natives-macos-arm64").unwrap();
        assert_eq!(c.path(), "org/lwjgl/lwjgl/3.3.1/lwjgl-3.3.1-natives-macos-arm64.jar");
        let c = MavenCoord::parse("net.fabricmc:intermediary:1.21@jar").unwrap();
        assert_eq!(c.path(), "net/fabricmc/intermediary/1.21/intermediary-1.21.jar");
    }

    #[test]
    fn parses_modern_and_legacy_arguments() {
        let a: Arguments = serde_json::from_str(
            r#"{"game":["--username","${auth_player_name}",{"rules":[{"action":"allow","features":{"is_demo_user":true}}],"value":"--demo"}],
                "jvm":[{"rules":[{"action":"allow","os":{"name":"osx"}}],"value":["-XstartOnFirstThread"]}]}"#,
        )
        .unwrap();
        assert_eq!(a.game.len(), 3);
        assert_eq!(a.jvm.len(), 1);
    }
}
