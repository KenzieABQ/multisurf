//! The client side: stays connected to every paired Mac, routes the interface's calls
//! to the one it's looking at, relays that Mac's events, and moves files both ways.

use std::collections::HashMap;
use std::io::Write as _;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use base64::Engine as _;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager};
use tokio::io::{AsyncReadExt, AsyncWriteExt, BufReader, ReadHalf, WriteHalf};
use tokio::net::TcpStream;
use tokio::sync::{mpsc, oneshot, Notify};
use tokio_rustls::client::TlsStream;
use tokio_rustls::TlsConnector;

use super::gate::{Access, Role};
use super::identity::{self, identity};
use super::relay::{self, BoxIo, RelayError};
use super::{discovery, tls, wire, DEFAULT_PORT, EVENT_HOSTS, EVENT_TRANSFER, PROTOCOL};
use crate::config::LAUNCHER_VERSION;
use crate::engine::{EngineEvent, EVENT};

/// Size of each piece of a file, before base64.
const CHUNK: usize = 1024 * 1024;

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SavedHost {
    /// The host certificate's fingerprint.
    id: String,
    name: String,
    /// Where it was last reached, best first, as host:port.
    addresses: Vec<String>,
    /// An address typed in by hand, such as a Tailscale name. Tried first.
    #[serde(default)]
    manual: Option<String>,
    #[serde(default)]
    access: Option<Access>,
    #[serde(default)]
    version: Option<String>,
    /// The host's room at Multisurf's relay, for when it can't be reached directly.
    #[serde(default)]
    relay: Option<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HostView {
    id: String,
    name: String,
    fingerprint: String,
    /// "online", "connecting" or "offline".
    state: &'static str,
    error: Option<String>,
    role: Option<Role>,
    servers: Option<Vec<String>>,
    /// Where it's connected, host:port. None while offline or through the relay.
    address: Option<String>,
    /// Connected through Multisurf's relay.
    relayed: bool,
    addresses: Vec<String>,
    manual: Option<String>,
    version: Option<String>,
}

#[derive(Clone)]
enum LinkState {
    Connecting,
    /// `address` is None through the relay.
    Online { address: Option<String> },
    Offline { error: String, denied: bool },
}

type Pending = Mutex<HashMap<u64, oneshot::Sender<Result<Value, String>>>>;

struct Link {
    id: String,
    state: Mutex<LinkState>,
    out: Mutex<Option<mpsc::Sender<String>>>,
    pending: Pending,
    next: AtomicU64,
    /// Try again now (a new address, or the user asked).
    wake: Notify,
    /// Disconnect (the Mac was forgotten).
    kill: Notify,
    stopped: AtomicBool,
}

pub struct RemoteClient {
    hosts: Mutex<Vec<SavedHost>>,
    links: Mutex<HashMap<String, Arc<Link>>>,
    found: discovery::Found,
    browsing: AtomicBool,
    app: OnceLock<AppHandle>,
}

fn file_path() -> PathBuf {
    super::data_dir().join("macs.json")
}

impl Default for RemoteClient {
    fn default() -> Self {
        Self::new()
    }
}

impl RemoteClient {
    pub fn new() -> Self {
        let hosts = std::fs::read(file_path()).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        Self {
            hosts: Mutex::new(hosts),
            links: Mutex::new(HashMap::new()),
            found: Default::default(),
            browsing: AtomicBool::new(false),
            app: OnceLock::new(),
        }
    }

    pub fn attach(&self, app: AppHandle) {
        let _ = self.app.set(app);
    }

    fn app(&self) -> &AppHandle {
        self.app.get().expect("remote::start runs at launch")
    }

    /// Connects to every paired Mac.
    pub fn resume(&self) {
        let ids: Vec<String> = self.hosts.lock().unwrap().iter().map(|h| h.id.clone()).collect();
        if ids.is_empty() {
            return;
        }
        self.browse();
        for id in ids {
            self.link(&id);
        }
    }

    fn browse(&self) {
        if self.browsing.swap(true, Ordering::SeqCst) {
            return;
        }
        let app = self.app().clone();
        discovery::browse(self.found.clone(), move |short| {
            // A paired Mac appeared or moved: if it's offline, try it now.
            let client = app.state::<RemoteClient>();
            let links: Vec<Arc<Link>> = client.links.lock().unwrap().values().filter(|l| l.id.starts_with(short)).cloned().collect();
            for l in links {
                if matches!(*l.state.lock().unwrap(), LinkState::Offline { denied: false, .. }) {
                    l.wake.notify_one();
                }
            }
        });
    }

    /// The link to a paired Mac, started if it isn't yet.
    fn link(&self, id: &str) -> Arc<Link> {
        let mut links = self.links.lock().unwrap();
        if let Some(l) = links.get(id) {
            return l.clone();
        }
        let link = Arc::new(Link {
            id: id.to_string(),
            state: Mutex::new(LinkState::Connecting),
            out: Mutex::new(None),
            pending: Mutex::new(HashMap::new()),
            next: AtomicU64::new(1),
            wake: Notify::new(),
            kill: Notify::new(),
            stopped: AtomicBool::new(false),
        });
        links.insert(id.to_string(), link.clone());
        let app = self.app().clone();
        let l = link.clone();
        tauri::async_runtime::spawn(async move { supervise(app, l).await });
        link
    }

    fn saved(&self, id: &str) -> Option<SavedHost> {
        self.hosts.lock().unwrap().iter().find(|h| h.id == id).cloned()
    }

    fn name_of(&self, id: &str) -> String {
        self.saved(id).map(|h| h.name).unwrap_or_else(|| "that Mac".into())
    }

    fn save(&self, hosts: &[SavedHost]) {
        let _ = std::fs::create_dir_all(super::data_dir());
        if let Ok(json) = serde_json::to_vec_pretty(hosts) {
            if let Err(e) = identity::write_private(&file_path(), &json) {
                eprintln!("[remote] couldn’t save paired Macs: {e}");
            }
        }
    }

    fn update(&self, id: &str, f: impl FnOnce(&mut SavedHost)) {
        let mut hosts = self.hosts.lock().unwrap();
        if let Some(h) = hosts.iter_mut().find(|h| h.id == id) {
            f(h);
            self.save(&hosts);
        }
    }

    fn changed(&self) {
        let _ = self.app().emit(EVENT_HOSTS, self.views());
    }

    pub fn views(&self) -> Vec<HostView> {
        let links = self.links.lock().unwrap();
        self.hosts
            .lock()
            .unwrap()
            .iter()
            .map(|h| {
                let state = links.get(&h.id).map(|l| l.state.lock().unwrap().clone()).unwrap_or(LinkState::Connecting);
                let (state, error, address, relayed) = match state {
                    LinkState::Connecting => ("connecting", None, None, false),
                    LinkState::Online { address } => ("online", None, address.clone(), address.is_none()),
                    LinkState::Offline { error, .. } => ("offline", Some(error), None, false),
                };
                HostView {
                    id: h.id.clone(),
                    name: h.name.clone(),
                    fingerprint: identity::short(&h.id),
                    state,
                    error,
                    role: h.access.as_ref().map(|a| a.role),
                    servers: h.access.as_ref().and_then(|a| a.servers.clone()),
                    address,
                    relayed,
                    addresses: h.addresses.clone(),
                    manual: h.manual.clone(),
                    version: h.version.clone(),
                }
            })
            .collect()
    }

    /// Pairs with a host from its invite code.
    pub async fn pair(app: &AppHandle, code: &str) -> Result<HostView, String> {
        let invite = wire::decode_invite(code)?;
        if invite.fingerprint == identity()?.fingerprint {
            return Err("That invite is for this Mac. Paste it on the Mac you want to control it from.".into());
        }
        let client = app.state::<RemoteClient>();
        let existing = client.saved(&invite.fingerprint);
        let mut host = SavedHost {
            id: invite.fingerprint.clone(),
            name: invite.name.clone(),
            addresses: invite.addresses.clone(),
            manual: existing.as_ref().and_then(|h| h.manual.clone()),
            access: None,
            version: None,
            relay: invite.relay.clone().or_else(|| existing.as_ref().and_then(|h| h.relay.clone())),
        };
        if let Some(old) = &existing {
            for a in &old.addresses {
                if !host.addresses.contains(a) {
                    host.addresses.push(a.clone());
                }
            }
        }
        client.browse();
        let conn = connect(app, &host, Some(&invite.secret)).await.map_err(|e| e.message)?;
        apply_welcome(&mut host, &conn.welcome, conn.address.as_deref());
        {
            let mut hosts = client.hosts.lock().unwrap();
            hosts.retain(|h| h.id != host.id);
            hosts.push(host.clone());
            client.save(&hosts);
        }
        drop(conn);
        // Reconnects without the invite, which is used up. An open connection restarts to
        // pick up the new access.
        let existed = client.links.lock().unwrap().contains_key(&host.id);
        let link = client.link(&host.id);
        if existed {
            if matches!(*link.state.lock().unwrap(), LinkState::Online { .. }) {
                link.kill.notify_one();
            } else {
                link.wake.notify_one();
            }
        }
        client.changed();
        Ok(client.views().into_iter().find(|v| v.id == host.id).expect("just saved"))
    }

    pub fn forget(&self, id: &str) {
        {
            let mut hosts = self.hosts.lock().unwrap();
            hosts.retain(|h| h.id != id);
            self.save(&hosts);
        }
        if let Some(link) = self.links.lock().unwrap().remove(id) {
            link.stopped.store(true, Ordering::SeqCst);
            link.kill.notify_one();
            link.wake.notify_one();
        }
        self.changed();
    }

    pub fn set_address(&self, id: &str, address: Option<String>) -> Result<(), String> {
        let address = address.map(|a| a.trim().to_string()).filter(|a| !a.is_empty());
        if let Some(a) = &address {
            if a.len() > 253 || a.contains(char::is_whitespace) || a.contains('/') {
                return Err("Type an address like 192.168.1.20 or my-mac.tailnet.ts.net, with :port if it isn’t the usual one.".into());
            }
        }
        self.update(id, |h| h.manual = address);
        self.reconnect(id);
        Ok(())
    }

    pub fn reconnect(&self, id: &str) {
        if let Some(link) = self.links.lock().unwrap().get(id) {
            if !matches!(*link.state.lock().unwrap(), LinkState::Online { .. }) {
                link.wake.notify_one();
            }
        }
    }

    /// Calls an engine method on another Mac.
    pub async fn call(&self, target: &str, method: &str, args: Vec<Value>) -> Result<Value, String> {
        let link = self.links.lock().unwrap().get(target).cloned().ok_or("That Mac isn’t paired with this one any more.")?;
        let name = self.name_of(target);
        let out = link.out.lock().unwrap().clone().ok_or_else(|| format!("Can’t reach {name} right now."))?;
        let id = link.next.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = oneshot::channel();
        link.pending.lock().unwrap().insert(id, tx);
        if out.send(json!({ "id": id, "method": method, "args": args }).to_string()).await.is_err() {
            link.pending.lock().unwrap().remove(&id);
            return Err(format!("Lost the connection to {name}."));
        }
        rx.await.unwrap_or_else(|_| Err(format!("Lost the connection to {name}.")))
    }
}

/// `address` is where it connected, or None through the relay.
fn apply_welcome(host: &mut SavedHost, welcome: &Value, address: Option<&str>) {
    if let Some(name) = welcome["host"]["name"].as_str() {
        host.name = wire::clean_name(Some(name));
    }
    host.version = welcome["host"]["version"].as_str().map(str::to_string);
    host.access = serde_json::from_value(welcome["access"].clone()).ok();
    // Hosts from before the relay don't say; null means it's switched off there.
    if let Some(room) = welcome.get("relay") {
        host.relay = room.as_str().filter(|r| relay::is_room(r)).map(str::to_string);
    }
    // The address that worked goes first. Typed ones stay where they are.
    if let Some(address) = address {
        if host.manual.as_deref() != Some(address) {
            host.addresses.retain(|a| a != address);
            host.addresses.insert(0, address.to_string());
            host.addresses.truncate(8);
        }
    }
}

impl Link {
    fn set(&self, app: &AppHandle, state: LinkState) {
        *self.state.lock().unwrap() = state;
        app.state::<RemoteClient>().changed();
    }
}

// ───────────────────────────── connecting ─────────────────────────────

type Tls = TlsStream<BoxIo>;

struct Conn {
    reader: BufReader<ReadHalf<Tls>>,
    writer: WriteHalf<Tls>,
    welcome: Value,
    /// None through the relay.
    address: Option<String>,
}

struct ConnectError {
    message: String,
    /// The host refused this Mac, so retrying won't help.
    denied: bool,
}

impl From<String> for ConnectError {
    fn from(message: String) -> Self {
        Self { message, denied: false }
    }
}

/// Where to look for a host: a typed address, then what Bonjour found, then where it was.
fn candidates(app: &AppHandle, host: &SavedHost) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let mut add = |a: String| {
        if !out.contains(&a) {
            out.push(a);
        }
    };
    if let Some(m) = &host.manual {
        // "name" or "name:port"; bare IPv6 addresses need brackets to carry a port.
        let has_port = m.rsplit_once(':').is_some_and(|(h, p)| !h.is_empty() && p.parse::<u16>().is_ok() && (!h.contains(':') || h.ends_with(']')));
        add(if has_port { m.clone() } else { format!("{m}:{DEFAULT_PORT}") });
    }
    let found = app.state::<RemoteClient>().found.lock().unwrap().get(discovery::short_id(&host.id)).cloned().unwrap_or_default();
    for a in found {
        add(a);
    }
    for a in &host.addresses {
        add(a.clone());
    }
    out
}

async fn connect(app: &AppHandle, host: &SavedHost, invite: Option<&str>) -> Result<Conn, ConnectError> {
    let me = identity()?;
    let connector = TlsConnector::from(tls::client_config(&me, &host.id)?);
    let addresses = candidates(app, host);
    if addresses.is_empty() && host.relay.is_none() {
        return Err(format!("There’s no address for {}. Add one in Settings › Remote access.", host.name).into());
    }
    // Every way at once, and the first to finish a TLS handshake with this host wins.
    // The relay starts a moment later, so Macs that can reach each other directly do.
    let mut tries = tokio::task::JoinSet::new();
    let head_start = if addresses.is_empty() { Duration::ZERO } else { Duration::from_millis(1500) };
    for address in addresses {
        tries.spawn(direct(connector.clone(), address));
    }
    if let Some(room) = host.relay.clone() {
        let connector = connector.clone();
        tries.spawn(async move {
            tokio::time::sleep(head_start).await;
            relayed(connector, room).await
        });
    }
    let mut misses = Vec::new();
    let (stream, address) = loop {
        match tries.join_next().await {
            Some(Ok(Ok(won))) => break won,
            Some(Ok(Err(miss))) => misses.push(miss),
            Some(Err(_)) => {}
            None => return Err(explain(&host.name, host.relay.is_some(), &misses).into()),
        }
    };
    tries.abort_all();

    // Only the winner says hello, so an invite is never spent twice.
    let lost = || ConnectError::from(format!("Lost the connection to {} while connecting. Try again.", host.name));
    let (read, mut writer) = tokio::io::split(stream);
    let hello = json!({ "hello": {
        "protocol": PROTOCOL,
        "name": identity::computer_name(),
        "version": LAUNCHER_VERSION,
        "invite": invite,
    }});
    writer.write_all(format!("{hello}\n").as_bytes()).await.map_err(|_| lost())?;
    let mut reader = BufReader::new(read);
    let Ok(Ok(Some(reply))) = tokio::time::timeout(Duration::from_secs(10), wire::read_line(&mut reader, wire::MAX_HELLO)).await else {
        return Err(lost());
    };
    let reply: Value = serde_json::from_str(&reply).map_err(|_| lost())?;
    if let Some(reason) = reply["denied"].as_str() {
        return Err(ConnectError { message: reason.to_string(), denied: true });
    }
    if reply.get("welcome").is_none() {
        return Err(lost());
    }
    Ok(Conn { reader, writer, welcome: reply["welcome"].clone(), address })
}

/// One way of reaching a host that didn't work.
enum Miss {
    /// Something answered there, but with another certificate.
    WrongHost(String),
    /// Nothing takes connections on that port: remote access is off, or it's another port.
    Refused,
    /// No way there. On macOS this is also what an app gets when it isn't allowed to use
    /// the local network.
    NoRoute,
    /// No answer: asleep, another network, or a firewall that drops connections.
    Silent,
    Relay(RelayError),
}

async fn direct(connector: TlsConnector, address: String) -> Result<(Tls, Option<String>), Miss> {
    let tcp = match tokio::time::timeout(Duration::from_secs(4), TcpStream::connect(address.as_str())).await {
        Err(_) => return Err(Miss::Silent),
        Ok(Err(e)) => {
            return Err(match e.kind() {
                std::io::ErrorKind::ConnectionRefused => Miss::Refused,
                std::io::ErrorKind::HostUnreachable | std::io::ErrorKind::NetworkUnreachable => Miss::NoRoute,
                _ => Miss::Silent,
            })
        }
        Ok(Ok(tcp)) => tcp,
    };
    let _ = tcp.set_nodelay(true);
    let io: BoxIo = Box::new(tcp);
    match tokio::time::timeout(Duration::from_secs(10), connector.connect(tls::server_name(), io)).await {
        Ok(Ok(stream)) => Ok((stream, Some(address))),
        Ok(Err(e)) if tls::is_wrong_host(&e) => Err(Miss::WrongHost(address)),
        _ => Err(Miss::Silent),
    }
}

async fn relayed(connector: TlsConnector, room: String) -> Result<(Tls, Option<String>), Miss> {
    let io = relay::visit(&room).await.map_err(Miss::Relay)?;
    match tokio::time::timeout(Duration::from_secs(15), connector.connect(tls::server_name(), io)).await {
        Ok(Ok(stream)) => Ok((stream, None)),
        Ok(Err(e)) if tls::is_wrong_host(&e) => Err(Miss::WrongHost("Multisurf’s relay".into())),
        _ => Err(Miss::Relay(RelayError::NoAnswer)),
    }
}

/// Why a host couldn't be reached, from what each way found.
fn explain(name: &str, has_relay: bool, misses: &[Miss]) -> String {
    if let Some(address) = misses.iter().find_map(|m| if let Miss::WrongHost(a) = m { Some(a) } else { None }) {
        return format!("Something at {address} answered, but it isn’t {name}. If it was set up again, ask for a new invite.");
    }
    match misses.iter().find_map(|m| if let Miss::Relay(e) = m { Some(e) } else { None }) {
        Some(RelayError::NoHost) => return format!("{name} isn’t connected right now. Check that it’s awake, Multisurf is open there, and remote access is on."),
        Some(RelayError::NoAnswer) => return format!("{name} is connected but didn’t answer. Try again in a moment."),
        Some(RelayError::Refused(why)) => return format!("Multisurf’s relay wouldn’t connect to {name} ({why}). Ask for a new invite."),
        Some(RelayError::Unreachable(why)) => {
            return format!("Can’t reach {name} directly, and this Mac couldn’t reach Multisurf’s relay ({why}). Check this Mac’s internet connection.")
        }
        None => {}
    }
    let refused = misses.iter().any(|m| matches!(m, Miss::Refused));
    let no_route = !misses.is_empty() && misses.iter().all(|m| matches!(m, Miss::NoRoute));
    if refused {
        format!("{name} is there, but isn’t taking connections. Check that remote access is on in its Settings.")
    } else if no_route {
        format!("Can’t reach {name}. If macOS asked whether Multisurf may find devices on your network, allow it in System Settings › Privacy & Security › Local Network.")
    } else if has_relay {
        format!("Can’t reach {name}. Check that it’s awake, Multisurf is open there, and remote access is on.")
    } else {
        format!(
            "{name} didn’t answer. It may be asleep or on another network, or its firewall blocks connections, which is common on school and work Macs. \
             Update Multisurf on both Macs and make a new invite, so they can connect through Multisurf’s relay."
        )
    }
}

/// Keeps one paired Mac connected, retrying with a growing pause, until it's forgotten.
async fn supervise(app: AppHandle, link: Arc<Link>) {
    let mut delay = Duration::from_secs(1);
    while !link.stopped.load(Ordering::SeqCst) {
        let Some(host) = app.state::<RemoteClient>().saved(&link.id) else { break };
        link.set(&app, LinkState::Connecting);
        let mut denied = false;
        match connect(&app, &host, None).await {
            Ok(conn) => {
                delay = Duration::from_secs(1);
                let closed = run(&app, &link, conn).await;
                if link.stopped.load(Ordering::SeqCst) {
                    break;
                }
                let error = closed.unwrap_or_else(|| format!("Lost the connection to {}.", host.name));
                link.set(&app, LinkState::Offline { error, denied: false });
            }
            Err(e) => {
                denied = e.denied;
                link.set(&app, LinkState::Offline { error: e.message, denied: e.denied });
            }
        }
        // Refused: wait for a new invite or a manual retry rather than knocking every few seconds.
        let wait = if denied { Duration::from_secs(3600) } else { delay };
        tokio::select! {
            _ = tokio::time::sleep(wait) => {}
            _ = link.wake.notified() => {}
        }
        delay = (delay * 2).min(Duration::from_secs(30));
    }
}

/// Runs a connection until it drops. Returns the host's reason if it closed it.
async fn run(app: &AppHandle, link: &Arc<Link>, conn: Conn) -> Option<String> {
    let client = app.state::<RemoteClient>();
    client.update(&link.id, |h| apply_welcome(h, &conn.welcome, conn.address.as_deref()));
    let name = client.name_of(&link.id);

    let (tx, mut rx) = mpsc::channel::<String>(1024);
    let mut writer = conn.writer;
    let writing = tauri::async_runtime::spawn(async move {
        while let Some(l) = rx.recv().await {
            if writer.write_all(l.as_bytes()).await.is_err() || writer.write_all(b"\n").await.is_err() {
                break;
            }
        }
        let _ = writer.shutdown().await;
    });
    let pinging = {
        let tx = tx.clone();
        tauri::async_runtime::spawn(async move {
            for n in 1u64.. {
                tokio::time::sleep(Duration::from_secs(20)).await;
                if tx.send(json!({ "ping": n }).to_string()).await.is_err() {
                    break;
                }
            }
        })
    };
    *link.out.lock().unwrap() = Some(tx);
    link.set(app, LinkState::Online { address: conn.address.clone() });
    // The interface reloads this Mac's servers when it comes back.
    let _ = app.emit(EVENT, EngineEvent { channel: "remote:connected".into(), args: json!([]), target: Some(link.id.clone()) });

    let mut reader = conn.reader;
    let mut closed = None;
    loop {
        let line = tokio::select! {
            l = tokio::time::timeout(Duration::from_secs(60), wire::read_line(&mut reader, wire::MAX_LINE)) => match l {
                Ok(Ok(Some(l))) => l,
                _ => break,
            },
            _ = link.kill.notified() => break,
        };
        let Ok(msg) = serde_json::from_str::<Value>(&line) else { continue };
        if let Some(id) = msg.get("id").and_then(Value::as_u64) {
            if let Some(tx) = link.pending.lock().unwrap().remove(&id) {
                let _ = tx.send(match msg.get("error").and_then(Value::as_str) {
                    Some(e) => Err(e.to_string()),
                    None => Ok(msg.get("result").cloned().unwrap_or(Value::Null)),
                });
            }
        } else if let Some(channel) = msg.get("event").and_then(Value::as_str) {
            let _ = app.emit(EVENT, EngineEvent { channel: channel.to_string(), args: msg["args"].clone(), target: Some(link.id.clone()) });
        } else if let Some(access) = msg.get("access") {
            let access: Option<Access> = serde_json::from_value(access.clone()).ok();
            client.update(&link.id, |h| h.access = access);
            client.changed();
            let _ = app.emit(EVENT, EngineEvent { channel: "remote:access".into(), args: json!([]), target: Some(link.id.clone()) });
        } else if let Some(reason) = msg.get("closed").and_then(Value::as_str) {
            closed = Some(reason.to_string());
            break;
        }
    }

    *link.out.lock().unwrap() = None;
    pinging.abort();
    writing.abort();
    for (_, tx) in link.pending.lock().unwrap().drain() {
        let _ = tx.send(Err(format!("Lost the connection to {name}.")));
    }
    closed
}

// ───────────────────────────── files ─────────────────────────────

fn progress(app: &AppHandle, id: &str, label: &str, done: u64, total: u64, finished: bool) {
    let _ = app.emit(EVENT_TRANSFER, json!({ "id": id, "label": label, "done": done, "total": total, "finished": finished }));
}

pub async fn upload(app: &AppHandle, target: &str, server: &str, purpose: &str, dir: Option<String>, paths: Vec<String>) -> Result<u32, String> {
    if !matches!(purpose, "files" | "addons" | "world" | "icon") {
        return Err("Invalid request.".into());
    }
    let mut count = 0;
    for path in paths {
        let path = PathBuf::from(path);
        let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).ok_or("Invalid file.")?;
        let meta = tokio::fs::metadata(&path).await.map_err(|e| format!("Couldn’t read {name}: {e}"))?;
        // Folders travel as a zip: a world, or a folder dropped on the Files page.
        let packed = if meta.is_dir() {
            if !matches!(purpose, "files" | "world") {
                return Err(format!("{name} is a folder. Choose files instead."));
            }
            let (from, to) = (path.clone(), std::env::temp_dir().join(format!("multisurf-upload-{}.zip", identity::hex(&identity::random(6)))));
            let zipped = to.clone();
            tauri::async_runtime::spawn_blocking(move || zip_folder(&from, &zipped))
                .await
                .map_err(|e| e.to_string())?
                .map_err(|e| format!("Couldn’t pack {name}: {e}"))?;
            Some(to)
        } else {
            None
        };
        let file = packed.clone().unwrap_or(path.clone());
        let result = send_file(app, target, server, purpose, dir.as_deref(), &name, &file, packed.is_some()).await;
        if let Some(p) = packed {
            let _ = tokio::fs::remove_file(p).await;
        }
        result?;
        count += 1;
    }
    Ok(count)
}

#[allow(clippy::too_many_arguments)]
async fn send_file(app: &AppHandle, target: &str, server: &str, purpose: &str, dir: Option<&str>, name: &str, file: &Path, folder: bool) -> Result<(), String> {
    let client = app.state::<RemoteClient>();
    let size = tokio::fs::metadata(file).await.map_err(|e| e.to_string())?.len();
    // A world folder arrives as the zip the host's world import already understands.
    let upload_name = if folder && purpose == "world" { format!("{name}.zip") } else { name.to_string() };
    let begin = client
        .call(target, "transfer:upload", vec![json!(server), json!({ "purpose": purpose, "name": upload_name, "size": size, "dir": dir, "folder": folder && purpose == "files" })])
        .await?;
    let token = begin["token"].as_str().ok_or("The other Mac didn’t start the transfer.")?.to_string();
    let id = identity::hex(&identity::random(6));
    let label = format!("Sending {name}");
    let sent = async {
        let mut f = tokio::fs::File::open(file).await.map_err(|e| e.to_string())?;
        let mut buf = vec![0u8; CHUNK];
        let mut offset = 0u64;
        progress(app, &id, &label, 0, size, false);
        loop {
            let n = read_full(&mut f, &mut buf).await.map_err(|e| e.to_string())?;
            if n == 0 {
                break;
            }
            let b64 = base64::engine::general_purpose::STANDARD.encode(&buf[..n]);
            client.call(target, "transfer:chunk", vec![json!(token), json!(offset), json!(b64)]).await?;
            offset += n as u64;
            progress(app, &id, &label, offset, size, false);
        }
        client.call(target, "transfer:finish", vec![json!(token)]).await.map(|_| ())
    }
    .await;
    progress(app, &id, &label, size, size, true);
    if sent.is_err() {
        let _ = client.call(target, "transfer:close", vec![json!(token)]).await;
    }
    sent
}

/// Reads until the buffer is full or the file ends.
async fn read_full(f: &mut tokio::fs::File, buf: &mut [u8]) -> std::io::Result<usize> {
    let mut n = 0;
    while n < buf.len() {
        let m = f.read(&mut buf[n..]).await?;
        if m == 0 {
            break;
        }
        n += m;
    }
    Ok(n)
}

pub async fn download(app: &AppHandle, target: &str, server: &str, purpose: &str, options: Value) -> Result<bool, String> {
    if !matches!(purpose, "files" | "world" | "backup") {
        return Err("Invalid request.".into());
    }
    let client = app.state::<RemoteClient>();
    let mut opts = if options.is_object() { options } else { json!({}) };
    opts["purpose"] = json!(purpose);
    let open = client.call(target, "transfer:download", vec![json!(server), opts]).await?;
    let token = open["token"].as_str().ok_or("The other Mac didn’t start the transfer.")?.to_string();
    let name = open["name"].as_str().map(|n| n.replace(['/', ':'], "-")).unwrap_or_else(|| "Download".into());
    let size = open["size"].as_u64().unwrap_or(0);

    let (dialog_app, default_name) = (app.clone(), name.clone());
    let dest = tauri::async_runtime::spawn_blocking(move || {
        use tauri_plugin_dialog::DialogExt;
        let mut d = dialog_app.dialog().file().set_file_name(&default_name);
        if let Some(dir) = dirs::download_dir() {
            d = d.set_directory(dir);
        }
        d.blocking_save_file().and_then(|p| p.into_path().ok())
    })
    .await
    .map_err(|e| e.to_string())?;
    let Some(dest) = dest else {
        let _ = client.call(target, "transfer:close", vec![json!(token)]).await;
        return Ok(false);
    };

    let id = identity::hex(&identity::random(6));
    let label = format!("Downloading {name}");
    let part = dest.with_extension("multisurf-part");
    let received = async {
        let mut f = std::fs::File::create(&part).map_err(|e| e.to_string())?;
        let mut offset = 0u64;
        progress(app, &id, &label, 0, size, false);
        while offset < size {
            let b64 = client.call(target, "transfer:read", vec![json!(token), json!(offset), json!(CHUNK)]).await?;
            let bytes = base64::engine::general_purpose::STANDARD.decode(b64.as_str().unwrap_or_default()).map_err(|e| e.to_string())?;
            if bytes.is_empty() {
                return Err("The download stopped early. Try again.".to_string());
            }
            f.write_all(&bytes).map_err(|e| e.to_string())?;
            offset += bytes.len() as u64;
            progress(app, &id, &label, offset, size, false);
        }
        f.sync_all().map_err(|e| e.to_string())?;
        std::fs::rename(&part, &dest).map_err(|e| e.to_string())
    }
    .await;
    progress(app, &id, &label, size, size, true);
    let _ = client.call(target, "transfer:close", vec![json!(token)]).await;
    match received {
        Ok(()) => {
            let _ = std::process::Command::new("/usr/bin/open").arg("-R").arg(&dest).spawn();
            Ok(true)
        }
        Err(e) => {
            let _ = std::fs::remove_file(&part);
            Err(e)
        }
    }
}

/// Packs a folder's contents (not the folder itself) into a zip. Symlinks are skipped.
fn zip_folder(src: &Path, dest: &Path) -> std::io::Result<()> {
    use zip::write::SimpleFileOptions;
    let file = std::fs::File::create(dest)?;
    let mut zip = zip::ZipWriter::new(std::io::BufWriter::new(file));
    let options = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated).large_file(true);
    let mut stack = vec![src.to_path_buf()];
    while let Some(dir) = stack.pop() {
        for entry in std::fs::read_dir(&dir)? {
            let entry = entry?;
            let kind = entry.file_type()?;
            let path = entry.path();
            let rel = path.strip_prefix(src).map_err(std::io::Error::other)?.to_string_lossy().replace('\\', "/");
            if kind.is_dir() {
                zip.add_directory(format!("{rel}/"), options).map_err(std::io::Error::other)?;
                stack.push(path);
            } else if kind.is_file() {
                zip.start_file(rel, options).map_err(std::io::Error::other)?;
                std::io::copy(&mut std::fs::File::open(&path)?, &mut zip)?;
            }
        }
    }
    zip.finish().map_err(std::io::Error::other)?.flush()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn packs_folder_contents() {
        let root = std::env::temp_dir().join(format!("multisurf-zip-{}", identity::hex(&identity::random(4))));
        let src = root.join("My World");
        std::fs::create_dir_all(src.join("region")).unwrap();
        std::fs::write(src.join("level.dat"), b"level").unwrap();
        std::fs::write(src.join("region/r.0.0.mca"), b"chunks").unwrap();
        let out = root.join("out.zip");
        zip_folder(&src, &out).unwrap();
        let mut archive = zip::ZipArchive::new(std::fs::File::open(&out).unwrap()).unwrap();
        let mut names: Vec<String> = (0..archive.len()).map(|i| archive.by_index(i).unwrap().name().unwrap().to_string()).collect();
        names.sort();
        assert_eq!(names, vec!["level.dat", "region/", "region/r.0.0.mca"]);
        let _ = std::fs::remove_dir_all(root);
    }
}
