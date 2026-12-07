//! Massively parallel, hash-verified downloader.
//!
//! * A `tokio::Semaphore` caps in-flight work (default 48 streams). With HTTP/2 most
//!   of these multiplex over a handful of connections to Mojang's CDN.
//! * Every task is first checked against what is on disk (size, then SHA-1 on the
//!   blocking pool), so a fully installed version "downloads" in well under a second
//!   and works with no network at all.
//! * Downloads stream to `<file>.part` while being hashed, and are renamed into place
//!   only after the SHA-1 matches, so a crash never leaves a corrupt file behind.

use std::collections::HashSet;
use std::ffi::OsString;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::Serialize;
use sha1::{Digest, Sha1};
use tokio::io::AsyncWriteExt;
use tokio::sync::Semaphore;
use tokio::task::JoinSet;

use crate::error::{to_hex, Error, Result};

#[derive(Clone, Debug)]
pub struct DownloadTask {
    pub url: String,
    pub path: PathBuf,
    /// Expected SHA-1. `None` = existence (and size, if known) is enough.
    pub sha1: Option<String>,
    pub size: Option<u64>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub stage: String,
    /// Files verified or downloaded so far.
    pub done: usize,
    pub total: usize,
    /// Files that actually had to be fetched over the network.
    pub downloaded: usize,
    pub bytes: u64,
    pub finished: bool,
}

#[derive(Clone)]
pub struct Downloader {
    client: reqwest::Client,
    concurrency: usize,
}

/// Minimum gap between progress events, so 4,000 asset files don't flood the webview.
const EMIT_INTERVAL: Duration = Duration::from_millis(50);
const RETRIES: u32 = 3;

impl Downloader {
    pub fn new(client: reqwest::Client, concurrency: usize) -> Self {
        Self { client, concurrency: concurrency.max(1) }
    }

    /// Build the shared HTTP client: HTTP/2, a large idle pool, sensible timeouts.
    pub fn http_client() -> reqwest::Client {
        reqwest::Client::builder()
            .user_agent(concat!("Multisurf/", env!("CARGO_PKG_VERSION")))
            .pool_max_idle_per_host(64)
            .connect_timeout(Duration::from_secs(10))
            .read_timeout(Duration::from_secs(30))
            // Gets past networks that block sites by their names (doh.rs).
            .dns_resolver(std::sync::Arc::new(crate::doh::Resolver))
            .build()
            .expect("failed to build HTTP client")
    }

    /// Verify-or-download a single file.
    pub async fn fetch_one(&self, task: &DownloadTask) -> Result<Option<u64>> {
        fetch(&self.client, task).await
    }

    /// Verify-or-download every task concurrently, reporting progress via `on_progress`.
    pub async fn run<F>(&self, stage: &str, tasks: Vec<DownloadTask>, on_progress: F) -> Result<Progress>
    where
        F: Fn(Progress) + Send + Sync + 'static,
    {
        // De-duplicate by destination (several libraries can share a jar).
        let mut seen = HashSet::new();
        let tasks: Vec<DownloadTask> = tasks
            .into_iter()
            .filter(|t| seen.insert(t.path.clone()))
            .collect();

        let total = tasks.len();
        let counters = Arc::new(Counters::default());
        let reporter = Arc::new(Reporter {
            stage: stage.to_string(),
            total,
            counters: counters.clone(),
            last_emit: Mutex::new(Instant::now() - EMIT_INTERVAL),
            on_progress: Box::new(on_progress),
        });
        reporter.emit(false, true);

        let semaphore = Arc::new(Semaphore::new(self.concurrency));
        let mut set = JoinSet::new();
        for task in tasks {
            let permit = semaphore
                .clone()
                .acquire_owned()
                .await
                .map_err(|_| Error::msg("download pool closed"))?;
            let client = self.client.clone();
            let reporter = reporter.clone();
            set.spawn(async move {
                let _permit = permit;
                let result = fetch(&client, &task).await;
                let c = &reporter.counters;
                c.done.fetch_add(1, Ordering::Relaxed);
                if let Ok(Some(bytes)) = result {
                    c.downloaded.fetch_add(1, Ordering::Relaxed);
                    c.bytes.fetch_add(bytes, Ordering::Relaxed);
                }
                reporter.emit(false, false);
                result.map_err(|e| format!("{}: {e}", task.url))
            });
        }

        let mut failures = Vec::new();
        while let Some(joined) = set.join_next().await {
            match joined {
                Ok(Ok(_)) => {}
                Ok(Err(msg)) => failures.push(msg),
                Err(join_err) => failures.push(join_err.to_string()),
            }
        }

        let progress = reporter.emit(true, true);
        if let Some(first) = failures.first() {
            return Err(Error::msg(format!(
                "{} of {total} files failed to download. First error: {first}",
                failures.len()
            )));
        }
        Ok(progress)
    }
}

#[derive(Default)]
struct Counters {
    done: AtomicUsize,
    downloaded: AtomicUsize,
    bytes: AtomicU64,
}

struct Reporter {
    stage: String,
    total: usize,
    counters: Arc<Counters>,
    last_emit: Mutex<Instant>,
    on_progress: Box<dyn Fn(Progress) + Send + Sync>,
}

impl Reporter {
    fn snapshot(&self, finished: bool) -> Progress {
        Progress {
            stage: self.stage.clone(),
            done: self.counters.done.load(Ordering::Relaxed),
            total: self.total,
            downloaded: self.counters.downloaded.load(Ordering::Relaxed),
            bytes: self.counters.bytes.load(Ordering::Relaxed),
            finished,
        }
    }

    /// Throttled emit; `force` bypasses the throttle (first and last event).
    fn emit(&self, finished: bool, force: bool) -> Progress {
        let p = self.snapshot(finished);
        let should = force || {
            match self.last_emit.try_lock() {
                Ok(mut last) if last.elapsed() >= EMIT_INTERVAL => {
                    *last = Instant::now();
                    true
                }
                _ => false,
            }
        };
        if should {
            (self.on_progress)(p.clone());
        }
        p
    }
}

/// Returns `Ok(None)` if the file was already valid, `Ok(Some(bytes))` if fetched.
async fn fetch(client: &reqwest::Client, task: &DownloadTask) -> Result<Option<u64>> {
    if is_valid(task).await {
        return Ok(None);
    }
    if task.url.is_empty() {
        return Err(Error::msg(format!("{} is missing and has no download URL", task.path.display())));
    }
    if let Some(parent) = task.path.parent() {
        tokio::fs::create_dir_all(parent).await?;
    }
    let mut last_err = None;
    for attempt in 0..RETRIES {
        match download(client, task).await {
            Ok(n) => return Ok(Some(n)),
            Err(e) => {
                last_err = Some(e);
                tokio::time::sleep(Duration::from_millis(300 * 2u64.pow(attempt))).await;
            }
        }
    }
    Err(last_err.unwrap_or_else(|| Error::msg("download failed")))
}

async fn is_valid(task: &DownloadTask) -> bool {
    let Ok(meta) = tokio::fs::metadata(&task.path).await else {
        return false;
    };
    if !meta.is_file() {
        return false;
    }
    if let Some(size) = task.size {
        if meta.len() != size {
            return false; // cheap rejection before hashing
        }
    }
    let Some(expected) = task.sha1.clone() else {
        return true;
    };
    let path = task.path.clone();
    tokio::task::spawn_blocking(move || {
        sha1_file(&path).is_ok_and(|h| h.eq_ignore_ascii_case(&expected))
    })
    .await
    .unwrap_or(false)
}

/// Download `task` from the official site, or from a mirror when that fails in any
/// way: no connection, a block page, a download cut off, or a file that doesn't match
/// its SHA-1 or size (some filters answer "200 OK" with their own page).
async fn download(client: &reqwest::Client, task: &DownloadTask) -> Result<u64> {
    let mut errors = Vec::new();
    for url in crate::mirrors::candidates(&task.url) {
        match download_from(client, task, &url).await {
            Ok(n) => {
                crate::mirrors::note_success(&url);
                return Ok(n);
            }
            Err(e) => {
                crate::mirrors::note_failure(&url);
                errors.push(format!("{}: {e}", crate::mirrors::host_of(&url)));
            }
        }
    }
    Err(Error::msg(errors.join("; ")))
}

async fn download_from(client: &reqwest::Client, task: &DownloadTask, url: &str) -> Result<u64> {
    let mut resp = client.get(url).send().await.map_err(|e| Error::msg(crate::mirrors::describe(&e)))?;
    if crate::mirrors::worth_retrying(&resp) || !resp.status().is_success() {
        let blocked = resp.status().is_success();
        return Err(Error::msg(if blocked { "answered with a web page instead of the file".to_string() } else { format!("answered {}", resp.status()) }));
    }

    let tmp = part_path(&task.path);
    let file = tokio::fs::File::create(&tmp).await?;
    let mut writer = tokio::io::BufWriter::with_capacity(256 * 1024, file);
    let mut hasher = Sha1::new();
    let mut written = 0u64;

    let result: Result<()> = async {
        while let Some(chunk) = resp.chunk().await.map_err(|e| Error::msg(crate::mirrors::describe(&e)))? {
            if written == 0 && looks_like_web_page(&chunk) && !expects_markup(&task.path) {
                return Err(Error::msg("answered with a web page instead of the file"));
            }
            hasher.update(&chunk);
            writer.write_all(&chunk).await?;
            written += chunk.len() as u64;
        }
        writer.flush().await?;
        Ok(())
    }
    .await;

    if let Err(e) = result {
        drop(writer);
        let _ = tokio::fs::remove_file(&tmp).await;
        return Err(e);
    }

    if let Some(expected) = &task.sha1 {
        let got = to_hex(&hasher.finalize()[..]);
        if !got.eq_ignore_ascii_case(expected) {
            let _ = tokio::fs::remove_file(&tmp).await;
            return Err(Error::msg("sent a different file (SHA-1 mismatch)"));
        }
    }
    if let Some(size) = task.size {
        if written != size {
            let _ = tokio::fs::remove_file(&tmp).await;
            return Err(Error::msg(format!("sent {written} bytes, expected {size}")));
        }
    }
    tokio::fs::rename(&tmp, &task.path).await?;
    Ok(written)
}

/// A block page served as the file: an HTML document where a jar or an asset belongs.
fn looks_like_web_page(first: &[u8]) -> bool {
    let start: Vec<u8> = first.iter().skip_while(|b| b.is_ascii_whitespace()).take(15).map(|b| b.to_ascii_lowercase()).collect();
    start.starts_with(b"<!doctype html") || start.starts_with(b"<html")
}

fn expects_markup(path: &Path) -> bool {
    path.extension().and_then(|e| e.to_str()).is_some_and(|e| matches!(e, "html" | "htm"))
}

fn part_path(path: &Path) -> PathBuf {
    let mut s: OsString = path.as_os_str().to_owned();
    s.push(".part");
    PathBuf::from(s)
}

/// Stream a file through SHA-1 (hardware-accelerated on Apple Silicon).
pub fn sha1_file(path: &Path) -> std::io::Result<String> {
    let mut file = std::fs::File::open(path)?;
    let mut hasher = Sha1::new();
    let mut buf = vec![0u8; 256 * 1024];
    loop {
        let n = file.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(to_hex(&hasher.finalize()[..]))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sha1_of_known_input() {
        let dir = std::env::temp_dir().join(format!("multisurf-sha1-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let f = dir.join("abc.txt");
        std::fs::write(&f, b"abc").unwrap();
        assert_eq!(sha1_file(&f).unwrap(), "a9993e364706816aba3e25717850c26c9cd0d89d");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn spots_a_block_page() {
        assert!(looks_like_web_page(b"  <!DOCTYPE html><html><body>Blocked by policy"));
        assert!(looks_like_web_page(b"<HTML><head>"));
        assert!(!looks_like_web_page(b"PK\x03\x04"));
        assert!(!looks_like_web_page(b"<?xml version=\"1.0\"?><Configuration>"));
    }
}
