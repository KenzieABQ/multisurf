//! Java runtime discovery for macOS, with architecture verification.
//!
//! Each candidate is checked twice:
//! 1. Its Mach-O header is read directly (instant, no process spawn). This tells us
//!    whether the binary is arm64, x86_64 (would run under Rosetta 2) or universal.
//! 2. `java -XshowSettings:properties -version` reports `java.version`,
//!    `java.vendor` and the `os.arch` the JVM actually runs as.
//!
//! All candidates are probed in parallel.

use std::collections::HashSet;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tokio::process::Command;
use tokio::task::JoinSet;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Arch {
    Arm64,
    X86_64,
    Unknown,
}

impl Arch {
    /// Architecture of the machine the launcher itself runs on.
    pub fn host() -> Arch {
        if cfg!(target_arch = "aarch64") {
            Arch::Arm64
        } else if cfg!(target_arch = "x86_64") {
            Arch::X86_64
        } else {
            Arch::Unknown
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JavaInstall {
    pub path: String,
    pub version: String,
    pub major: u32,
    pub arch: Arch,
    pub vendor: String,
    /// True when an x86_64 JVM would run under Rosetta 2 on this Mac.
    pub rosetta: bool,
}

/// Scan every standard location and return verified runtimes, best first
/// (native arch first, then newest).
pub async fn detect() -> Vec<JavaInstall> {
    let candidates = tokio::task::spawn_blocking(candidate_paths)
        .await
        .unwrap_or_default();

    let mut set = JoinSet::new();
    for path in candidates {
        set.spawn(probe(path));
    }
    let mut found = Vec::new();
    while let Some(res) = set.join_next().await {
        if let Ok(Some(java)) = res {
            found.push(java);
        }
    }
    let host = Arch::host();
    found.sort_by(|a, b| {
        (b.arch == host)
            .cmp(&(a.arch == host))
            .then(b.major.cmp(&a.major))
            .then(a.path.cmp(&b.path))
    });
    found
}

/// Probe a single `java` binary. Returns `None` if it is not a working JVM.
pub async fn probe(path: PathBuf) -> Option<JavaInstall> {
    let header_arch = {
        let p = path.clone();
        tokio::task::spawn_blocking(move || macho_arch(&p))
            .await
            .ok()
            .flatten()
    };

    let mut cmd = Command::new(&path);
    cmd.args(["-XshowSettings:properties", "-version"])
        .env_remove("JAVA_TOOL_OPTIONS")
        .env_remove("_JAVA_OPTIONS")
        .kill_on_drop(true);
    let output = tokio::time::timeout(Duration::from_secs(8), cmd.output())
        .await
        .ok()?
        .ok()?;

    // Properties are printed on stderr; be lenient and read both streams.
    let mut text = String::from_utf8_lossy(&output.stderr).into_owned();
    text.push_str(&String::from_utf8_lossy(&output.stdout));

    let prop = |key: &str| -> Option<String> {
        text.lines().find_map(|line| {
            let (k, v) = line.trim().split_once(" = ")?;
            (k == key).then(|| v.trim().to_string())
        })
    };

    let version = prop("java.version")?;
    let major = parse_major(&version)?;
    let vendor = prop("java.vendor")
        .or_else(|| prop("java.vm.vendor"))
        .unwrap_or_else(|| "Unknown".into());
    let arch = match prop("os.arch").as_deref() {
        Some("aarch64") | Some("arm64") => Arch::Arm64,
        Some("x86_64") | Some("amd64") => Arch::X86_64,
        _ => header_arch.unwrap_or(Arch::Unknown),
    };

    Some(JavaInstall {
        path: path.to_string_lossy().into_owned(),
        version,
        major,
        rosetta: Arch::host() == Arch::Arm64 && arch == Arch::X86_64,
        arch,
        vendor,
    })
}

/// `1.8.0_392` → 8, `17.0.9` → 17, `21` → 21, `25-ea` → 25.
pub fn parse_major(version: &str) -> Option<u32> {
    let mut parts = version
        .split(|c: char| !c.is_ascii_digit())
        .filter(|s| !s.is_empty());
    let first: u32 = parts.next()?.parse().ok()?;
    if first == 1 {
        parts.next()?.parse().ok()
    } else {
        Some(first)
    }
}

/// Read a Mach-O header and report its CPU type. Universal (fat) binaries that
/// contain an arm64 slice count as arm64 because macOS will run that slice.
pub fn macho_arch(path: &Path) -> Option<Arch> {
    const CPU_TYPE_X86_64: u32 = 0x0100_0007;
    const CPU_TYPE_ARM64: u32 = 0x0100_000c;
    let cpu = |t: u32| match t {
        CPU_TYPE_ARM64 => Arch::Arm64,
        CPU_TYPE_X86_64 => Arch::X86_64,
        _ => Arch::Unknown,
    };

    let mut buf = [0u8; 4096];
    let mut f = std::fs::File::open(path).ok()?;
    let n = f.read(&mut buf).ok()?;
    let buf = &buf[..n];
    if n < 8 {
        return None;
    }
    let be = |o: usize| u32::from_be_bytes(buf[o..o + 4].try_into().unwrap());
    let le = |o: usize| u32::from_le_bytes(buf[o..o + 4].try_into().unwrap());

    match be(0) {
        // Thin 64-bit Mach-O, little endian (MH_MAGIC_64 = 0xfeedfacf stored LE).
        0xcffa_edfe => Some(cpu(le(4))),
        // Fat / universal binary (FAT_MAGIC or FAT_MAGIC_64), big-endian headers.
        magic @ (0xcafe_babe | 0xcafe_babf) => {
            let count = be(4) as usize;
            let stride = if magic == 0xcafe_babe { 20 } else { 32 };
            let mut archs = HashSet::new();
            for i in 0..count.min(8) {
                let off = 8 + i * stride;
                if off + 4 > n {
                    break;
                }
                archs.insert(cpu(be(off)));
            }
            if archs.contains(&Arch::Arm64) {
                Some(Arch::Arm64)
            } else if archs.contains(&Arch::X86_64) {
                Some(Arch::X86_64)
            } else {
                Some(Arch::Unknown)
            }
        }
        _ => None,
    }
}

/// Collect candidate `java` binaries from all standard macOS locations,
/// canonicalised and de-duplicated (Homebrew's `opt/` entries are symlinks).
fn candidate_paths() -> Vec<PathBuf> {
    let home = dirs::home_dir().unwrap_or_default();
    let mut raw: Vec<PathBuf> = Vec::new();

    // System-wide and per-user JDK bundles (Temurin, Zulu, Oracle, Corretto, IntelliJ downloads…)
    for base in [
        PathBuf::from("/Library/Java/JavaVirtualMachines"),
        home.join("Library/Java/JavaVirtualMachines"),
    ] {
        for dir in subdirs(&base) {
            raw.push(dir.join("Contents/Home/bin/java"));
            raw.push(dir.join("bin/java"));
        }
    }

    // Homebrew: /opt/homebrew is the native arm64 prefix, /usr/local the Intel/Rosetta one.
    for base in ["/opt/homebrew/opt", "/usr/local/opt"] {
        for dir in subdirs(Path::new(base)) {
            let name = dir.file_name().map(|n| n.to_string_lossy().into_owned());
            if name.is_some_and(|n| n.starts_with("openjdk") || n.contains("jdk")) {
                raw.push(dir.join("bin/java"));
                raw.push(dir.join("libexec/openjdk.jdk/Contents/Home/bin/java"));
            }
        }
    }

    // SDKMAN, asdf, jenv
    for base in [
        home.join(".sdkman/candidates/java"),
        home.join(".asdf/installs/java"),
        home.join(".jenv/versions"),
    ] {
        for dir in subdirs(&base) {
            raw.push(dir.join("bin/java"));
        }
    }

    // Runtimes downloaded by the official Minecraft launcher:
    // minecraft/runtime/<component>/<platform>/<component>/jre.bundle/Contents/Home/bin/java
    let mc_runtime = home.join("Library/Application Support/minecraft/runtime");
    for component in subdirs(&mc_runtime) {
        for platform in subdirs(&component) {
            for inner in subdirs(&platform) {
                raw.push(inner.join("jre.bundle/Contents/Home/bin/java"));
            }
        }
    }

    // Java runtimes the server engine downloaded: <data>/java/<major>/Contents/Home/bin/java.
    // The game can use them too.
    for dir in subdirs(&crate::config::app_data_dir().join("java")) {
        raw.push(dir.join("Contents/Home/bin/java"));
    }

    if let Ok(java_home) = std::env::var("JAVA_HOME") {
        raw.push(PathBuf::from(java_home).join("bin/java"));
    }

    // Whatever macOS itself has registered.
    raw.extend(java_home_registry());

    let mut seen = HashSet::new();
    raw.into_iter()
        .filter_map(|p| std::fs::canonicalize(&p).ok())
        .filter(|p| p.is_file())
        .filter(|p| seen.insert(p.clone()))
        .collect()
}

/// Parse `/usr/libexec/java_home -V`, whose lines look like:
/// `    21.0.4 (arm64) "Eclipse Adoptium" - "OpenJDK 21.0.4" /Library/Java/.../Contents/Home`
fn java_home_registry() -> Vec<PathBuf> {
    let Ok(out) = std::process::Command::new("/usr/libexec/java_home")
        .arg("-V")
        .output()
    else {
        return Vec::new();
    };
    let text = String::from_utf8_lossy(&out.stderr).into_owned()
        + &String::from_utf8_lossy(&out.stdout);
    text.lines()
        .filter_map(|line| {
            let idx = line.find(" /")?;
            let home = line[idx + 1..].trim();
            Some(PathBuf::from(home).join("bin/java"))
        })
        .collect()
}

fn subdirs(dir: &Path) -> Vec<PathBuf> {
    std::fs::read_dir(dir)
        .map(|rd| {
            rd.filter_map(|e| e.ok())
                .map(|e| e.path())
                .filter(|p| p.is_dir())
                .collect()
        })
        .unwrap_or_default()
}

/// Pick the best runtime for a Minecraft version.
///
/// * `required_major` comes from the version JSON (`javaVersion.majorVersion`).
/// * `needs_x86` is true for LWJGL 2 versions (≤ 1.12.2): their natives are
///   x86_64-only, so they must run on an x86_64 JVM under Rosetta 2.
///
/// Architecture fit dominates; within an architecture the closest Java version
/// that is not too old wins.
pub fn select(installs: &[JavaInstall], required_major: u32, needs_x86: bool) -> Option<&JavaInstall> {
    let preferred = if needs_x86 { Arch::X86_64 } else { Arch::host() };
    installs
        .iter()
        .filter(|j| j.major >= required_major)
        .min_by_key(|j| {
            let arch_penalty = if j.arch == preferred { 0 } else { 1 };
            (arch_penalty, j.major - required_major)
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn j(major: u32, arch: Arch) -> JavaInstall {
        JavaInstall {
            path: format!("/java{major}-{arch:?}"),
            version: major.to_string(),
            major,
            arch,
            vendor: "test".into(),
            rosetta: arch == Arch::X86_64,
        }
    }

    #[test]
    fn parses_major_versions() {
        assert_eq!(parse_major("1.8.0_392"), Some(8));
        assert_eq!(parse_major("17.0.9"), Some(17));
        assert_eq!(parse_major("21"), Some(21));
        assert_eq!(parse_major("25-ea"), Some(25));
    }

    #[test]
    fn prefers_native_arch_and_closest_version() {
        let all = vec![j(25, Arch::Arm64), j(21, Arch::Arm64), j(21, Arch::X86_64), j(8, Arch::X86_64)];
        if Arch::host() == Arch::Arm64 {
            assert_eq!(select(&all, 21, false).unwrap().path, "/java21-Arm64");
            assert_eq!(select(&all, 17, false).unwrap().path, "/java21-Arm64");
        }
        assert_eq!(select(&all, 8, true).unwrap().path, "/java8-X86_64");
        assert!(select(&all, 26, false).is_none());
    }

    #[test]
    fn reads_this_test_binarys_arch() {
        let exe = std::env::current_exe().unwrap();
        assert_eq!(macho_arch(&exe), Some(Arch::host()));
    }
}
