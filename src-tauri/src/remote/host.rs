//! The host side: listens for paired Macs, lets in the ones it knows, passes their
//! calls through the gate to the engine, and sends them the events they may see.

use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock, RwLock};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter, Manager};
use tokio::io::{AsyncWriteExt, BufReader};
use tokio::net::TcpListener;
use tokio::sync::{broadcast, mpsc};
use tokio_rustls::TlsAcceptor;

use super::gate::{self, Access, Role};
use super::identity::{self, identity};
use super::relay::{self, BoxIo};
use super::{discovery, now, tls, wire, DEFAULT_PORT, EVENT_HOST, PROTOCOL};
use crate::config::LAUNCHER_VERSION;
use crate::engine::EngineHost;

/// How long an invite can be redeemed.
const INVITE_SECS: u64 = 24 * 60 * 60;
/// A connection that sends nothing for this long is closed. Clients ping every 20 s.
const IDLE: Duration = Duration::from_secs(90);

#[derive(Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct HostFile {
    #[serde(default)]
    enabled: bool,
    #[serde(default)]
    port: Option<u16>,
    #[serde(default)]
    devices: Vec<Device>,
    #[serde(default)]
    invites: Vec<PendingInvite>,
    /// Paired Macs can't reach this one through Multisurf's relay.
    #[serde(default)]
    no_relay: bool,
    /// This Mac's key for its room at the relay (relay.rs), made when first needed.
    #[serde(default)]
    relay_key: Option<String>,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Device {
    /// The device certificate's fingerprint.
    id: String,
    name: String,
    access: Access,
    paired_at: u64,
    last_seen: u64,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PendingInvite {
    id: String,
    /// SHA-256 of the secret; the secret itself is only in the code.
    secret_hash: String,
    access: Access,
    expires: u64,
}

struct Listening {
    port: u16,
    acceptor: TlsAcceptor,
    /// Taking connections on the port, unless it couldn't be opened.
    task: Option<tauri::async_runtime::JoinHandle<()>>,
    /// Waiting at the relay, unless that's switched off.
    relay: Option<tauri::async_runtime::JoinHandle<()>>,
    _advert: Option<discovery::Advert>,
}

enum Control {
    Access(Access),
    Close(String),
}

struct Session {
    device: String,
    control: mpsc::UnboundedSender<Control>,
    /// Came through the relay rather than straight to the port.
    relayed: bool,
}

struct Event {
    channel: String,
    args: Value,
    line: Arc<str>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HostStatus {
    enabled: bool,
    listening: bool,
    port: u16,
    error: Option<String>,
    name: String,
    /// This Mac's short fingerprint, for comparing with what a paired Mac shows.
    fingerprint: Option<String>,
    addresses: Vec<String>,
    devices: Vec<DeviceView>,
    invites: Vec<InviteView>,
    /// Whether paired Macs may come through the relay.
    relay_on: bool,
    /// "off", "connecting", "online" or "offline".
    relay: &'static str,
    relay_error: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DeviceView {
    id: String,
    name: String,
    role: Role,
    servers: Option<Vec<String>>,
    paired_at: u64,
    last_seen: u64,
    online: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct InviteView {
    id: String,
    role: Role,
    servers: Option<Vec<String>>,
    expires: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InviteOut {
    id: String,
    code: String,
    expires: u64,
    addresses: Vec<String>,
}

pub struct RemoteHost {
    file: Mutex<HostFile>,
    listening: tokio::sync::Mutex<Option<Listening>>,
    error: Mutex<Option<String>>,
    /// The wait at the relay, while it runs.
    relay_state: Mutex<Option<relay::HostState>>,
    sessions: Mutex<HashMap<u64, Session>>,
    next_session: AtomicU64,
    events: broadcast::Sender<Arc<Event>>,
    app: OnceLock<AppHandle>,
    name: OnceLock<String>,
}

fn file_path() -> std::path::PathBuf {
    super::data_dir().join("host.json")
}

fn sha256(s: &str) -> String {
    identity::hex(&Sha256::digest(s.as_bytes()))
}

impl Default for RemoteHost {
    fn default() -> Self {
        Self::new()
    }
}

impl RemoteHost {
    pub fn new() -> Self {
        let file = std::fs::read(file_path()).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        Self {
            file: Mutex::new(file),
            listening: tokio::sync::Mutex::new(None),
            error: Mutex::new(None),
            relay_state: Mutex::new(None),
            sessions: Mutex::new(HashMap::new()),
            next_session: AtomicU64::new(1),
            events: broadcast::channel(4096).0,
            app: OnceLock::new(),
            name: OnceLock::new(),
        }
    }

    pub fn attach(&self, app: AppHandle) {
        let _ = self.app.set(app);
    }

    fn app(&self) -> &AppHandle {
        self.app.get().expect("remote::start runs at launch")
    }

    pub fn name(&self) -> &str {
        self.name.get_or_init(identity::computer_name)
    }

    pub fn enabled(&self) -> bool {
        self.file.lock().unwrap().enabled
    }

    fn port(&self) -> u16 {
        self.file.lock().unwrap().port.unwrap_or(DEFAULT_PORT)
    }

    fn save(&self, f: &HostFile) {
        let dir = super::data_dir();
        let _ = std::fs::create_dir_all(&dir);
        if let Ok(json) = serde_json::to_vec_pretty(f) {
            if let Err(e) = identity::write_private(&file_path(), &json) {
                eprintln!("[remote] couldn’t save devices: {e}");
            }
        }
    }

    fn changed(&self) {
        if let Some(app) = self.app.get() {
            let _ = app.emit(EVENT_HOST, ());
        }
    }

    pub async fn resume(&self) -> Result<(), String> {
        if self.enabled() {
            self.start().await?;
        }
        Ok(())
    }

    pub async fn set_enabled(&self, on: bool) -> Result<(), String> {
        {
            let mut f = self.file.lock().unwrap();
            f.enabled = on;
            self.save(&f);
        }
        let result = if on {
            self.start().await
        } else {
            self.stop(format!("{} turned off remote access.", self.name())).await;
            Ok(())
        };
        self.changed();
        result
    }

    pub async fn set_port(&self, port: u16) -> Result<(), String> {
        if port < 1024 {
            return Err("Choose a port from 1024 to 65535.".into());
        }
        {
            let mut f = self.file.lock().unwrap();
            f.port = Some(port);
            self.save(&f);
        }
        if self.listening.lock().await.is_some() {
            self.stop(format!("{} moved remote access to another port.", self.name())).await;
            let result = self.start().await;
            self.changed();
            return result;
        }
        Ok(())
    }

    async fn start(&self) -> Result<(), String> {
        let mut slot = self.listening.lock().await;
        if slot.is_some() {
            return Ok(());
        }
        let id = identity()?;
        let port = self.port();
        let acceptor = TlsAcceptor::from(tls::server_config(&id)?);
        let (task, error) = match TcpListener::bind(("0.0.0.0", port)).await {
            Ok(listener) => (Some(self.take_direct(listener, acceptor.clone())), None),
            Err(e) if e.kind() == std::io::ErrorKind::AddrInUse => (None, Some(format!("Port {port} is in use by another app. Choose another port."))),
            Err(e) => (None, Some(format!("Couldn’t listen on port {port}: {e}"))),
        };
        *self.error.lock().unwrap() = error.clone();
        // Through the relay, Macs get here even when the port can't be reached: a school
        // or work Mac's firewall, or another network.
        let relay = self.relay_on().then(|| self.take_relayed(acceptor.clone()));
        if let (None, None, Some(error)) = (&task, &relay, error) {
            return Err(error);
        }
        let advert = if task.is_some() {
            discovery::advertise(self.name(), &id.fingerprint, port).map_err(|e| eprintln!("[remote] couldn’t announce this Mac: {e}")).ok()
        } else {
            None
        };
        *slot = Some(Listening { port, acceptor, task, relay, _advert: advert });
        Ok(())
    }

    /// Takes Macs that connect to the port.
    fn take_direct(&self, listener: TcpListener, acceptor: TlsAcceptor) -> tauri::async_runtime::JoinHandle<()> {
        let app = self.app().clone();
        tauri::async_runtime::spawn(async move {
            loop {
                match listener.accept().await {
                    Ok((tcp, peer)) => {
                        let _ = tcp.set_nodelay(true);
                        let (app, acceptor) = (app.clone(), acceptor.clone());
                        tauri::async_runtime::spawn(async move {
                            if let Err(e) = serve(app, acceptor, Box::new(tcp), false).await {
                                eprintln!("[remote] {peer}: {e}");
                            }
                        });
                    }
                    Err(_) => tokio::time::sleep(Duration::from_millis(200)).await,
                }
            }
        })
    }

    /// Waits at the relay and takes the Macs that come through it.
    fn take_relayed(&self, acceptor: TlsAcceptor) -> tauri::async_runtime::JoinHandle<()> {
        let key = self.relay_key();
        let app = self.app().clone();
        let visitor = {
            let app = app.clone();
            move |io: BoxIo| {
                let (app, acceptor) = (app.clone(), acceptor.clone());
                tauri::async_runtime::spawn(async move {
                    if let Err(e) = serve(app, acceptor, io, true).await {
                        eprintln!("[remote] through the relay: {e}");
                    }
                });
            }
        };
        tauri::async_runtime::spawn(async move {
            let state_app = app.clone();
            relay::host(key, visitor, move |state| {
                let host = state_app.state::<RemoteHost>();
                let changed = host.relay_state.lock().unwrap().replace(state.clone()) != Some(state);
                if changed {
                    host.changed();
                }
            })
            .await
        })
    }

    fn relay_on(&self) -> bool {
        !self.file.lock().unwrap().no_relay
    }

    fn relay_key(&self) -> String {
        let mut f = self.file.lock().unwrap();
        if let Some(key) = &f.relay_key {
            return key.clone();
        }
        let key = relay::new_key();
        f.relay_key = Some(key.clone());
        self.save(&f);
        key
    }

    /// Where paired Macs find this one at the relay, while it's on.
    fn room(&self) -> Option<String> {
        self.relay_on().then(|| relay::room_of(&self.relay_key()))
    }

    pub async fn set_relay(&self, on: bool) -> Result<(), String> {
        {
            let mut f = self.file.lock().unwrap();
            f.no_relay = !on;
            self.save(&f);
        }
        if let Some(l) = self.listening.lock().await.as_mut() {
            if let Some(task) = l.relay.take() {
                task.abort();
            }
            *self.relay_state.lock().unwrap() = None;
            if on {
                l.relay = Some(self.take_relayed(l.acceptor.clone()));
            } else {
                // Macs that came through the relay leave with it.
                let reason = format!("{} stopped taking connections through the relay.", self.name());
                for s in self.sessions.lock().unwrap().values().filter(|s| s.relayed) {
                    let _ = s.control.send(Control::Close(reason.clone()));
                }
            }
        }
        self.changed();
        Ok(())
    }

    async fn stop(&self, reason: String) {
        if let Some(l) = self.listening.lock().await.take() {
            if let Some(task) = l.task {
                task.abort();
            }
            if let Some(task) = l.relay {
                task.abort();
            }
        }
        *self.relay_state.lock().unwrap() = None;
        for s in self.sessions.lock().unwrap().values() {
            let _ = s.control.send(Control::Close(reason.clone()));
        }
    }

    pub async fn status(&self) -> HostStatus {
        let (listening, port) = match self.listening.lock().await.as_ref() {
            Some(l) => (l.task.is_some(), l.port),
            None => (false, self.port()),
        };
        let (relay, relay_error) = match self.relay_state.lock().unwrap().clone() {
            None => ("off", None),
            Some(relay::HostState::Connecting) => ("connecting", None),
            Some(relay::HostState::Online) => ("online", None),
            Some(relay::HostState::Offline(e)) => ("offline", Some(e)),
        };
        let online: Vec<String> = self.sessions.lock().unwrap().values().map(|s| s.device.clone()).collect();
        let now = now();
        let f = self.file.lock().unwrap();
        HostStatus {
            enabled: f.enabled,
            listening,
            port,
            error: self.error.lock().unwrap().clone(),
            name: self.name().to_string(),
            fingerprint: identity().ok().map(|i| identity::short(&i.fingerprint)),
            addresses: lan_addresses(),
            devices: f
                .devices
                .iter()
                .map(|d| DeviceView {
                    id: d.id.clone(),
                    name: d.name.clone(),
                    role: d.access.role,
                    servers: d.access.servers.clone(),
                    paired_at: d.paired_at,
                    last_seen: d.last_seen,
                    online: online.contains(&d.id),
                })
                .collect(),
            invites: f
                .invites
                .iter()
                .filter(|i| i.expires > now)
                .map(|i| InviteView { id: i.id.clone(), role: i.access.role, servers: i.access.servers.clone(), expires: i.expires })
                .collect(),
            relay_on: !f.no_relay,
            relay,
            relay_error,
        }
    }

    pub async fn invite(&self, access: Access) -> Result<InviteOut, String> {
        let id = identity()?;
        let port = match self.listening.lock().await.as_ref() {
            Some(l) if l.task.is_some() || l.relay.is_some() => l.task.as_ref().map(|_| l.port),
            _ => return Err("Turn on remote access first.".into()),
        };
        let secret = base64::Engine::encode(&base64::engine::general_purpose::URL_SAFE_NO_PAD, identity::random(18));
        let invite_id = identity::hex(&identity::random(6));
        let expires = now() + INVITE_SECS;
        {
            let mut f = self.file.lock().unwrap();
            let now = now();
            f.invites.retain(|i| i.expires > now);
            f.invites.push(PendingInvite { id: invite_id.clone(), secret_hash: sha256(&secret), access, expires });
            self.save(&f);
        }
        let addresses: Vec<String> = match port {
            Some(port) => lan_addresses().into_iter().map(|ip| format!("{ip}:{port}")).collect(),
            None => Vec::new(),
        };
        let code = wire::encode_invite(&wire::Invite {
            name: self.name().to_string(),
            fingerprint: id.fingerprint.clone(),
            addresses: addresses.clone(),
            secret,
            relay: self.room(),
        });
        self.changed();
        Ok(InviteOut { id: invite_id, code, expires, addresses })
    }

    pub fn cancel_invite(&self, id: &str) {
        let mut f = self.file.lock().unwrap();
        f.invites.retain(|i| i.id != id);
        self.save(&f);
        drop(f);
        self.changed();
    }

    pub fn update_device(&self, id: &str, access: Access) -> Result<(), String> {
        {
            let mut f = self.file.lock().unwrap();
            let device = f.devices.iter_mut().find(|d| d.id == id).ok_or("That Mac isn’t paired any more.")?;
            device.access = access.clone();
            self.save(&f);
        }
        for s in self.sessions.lock().unwrap().values().filter(|s| s.device == id) {
            let _ = s.control.send(Control::Access(access.clone()));
        }
        self.changed();
        Ok(())
    }

    pub fn revoke_device(&self, id: &str) {
        {
            let mut f = self.file.lock().unwrap();
            f.devices.retain(|d| d.id != id);
            self.save(&f);
        }
        let reason = format!("{} removed this Mac’s access.", self.name());
        for s in self.sessions.lock().unwrap().values().filter(|s| s.device == id) {
            let _ = s.control.send(Control::Close(reason.clone()));
        }
        self.changed();
    }

    /// Lets a device in if it's paired, or pairs it if it brings a valid invite.
    fn admit(&self, device: &str, name: &str, invite: Option<&str>) -> Result<Access, String> {
        let host = self.name().to_string();
        let mut f = self.file.lock().unwrap();
        let now = now();
        f.invites.retain(|i| i.expires > now);
        let redeemed = invite.and_then(|secret| {
            let hash = sha256(secret);
            let at = f.invites.iter().position(|i| i.secret_hash == hash)?;
            Some(f.invites.remove(at))
        });
        let result = if let Some(inv) = redeemed {
            // A paired Mac can bring a new invite to change its access.
            match f.devices.iter_mut().find(|d| d.id == device) {
                Some(d) => {
                    d.access = inv.access.clone();
                    d.name = name.to_string();
                    d.last_seen = now;
                }
                None => f.devices.push(Device { id: device.to_string(), name: name.to_string(), access: inv.access.clone(), paired_at: now, last_seen: now }),
            }
            Ok(inv.access)
        } else if let Some(d) = f.devices.iter_mut().find(|d| d.id == device) {
            d.name = name.to_string();
            d.last_seen = now;
            Ok(d.access.clone())
        } else if invite.is_some() {
            Err(format!("That invite has expired or was already used. Ask for a new one on {host}."))
        } else {
            Err(format!("This Mac can’t control {host} any more. Ask for a new invite."))
        };
        self.save(&f);
        result
    }

    fn register(&self, device: &str, control: mpsc::UnboundedSender<Control>, relayed: bool) -> u64 {
        let sid = self.next_session.fetch_add(1, Ordering::Relaxed);
        self.sessions.lock().unwrap().insert(sid, Session { device: device.to_string(), control, relayed });
        self.changed();
        sid
    }

    fn unregister(&self, sid: u64, device: &str) {
        self.sessions.lock().unwrap().remove(&sid);
        let mut f = self.file.lock().unwrap();
        if let Some(d) = f.devices.iter_mut().find(|d| d.id == device) {
            d.last_seen = now();
            self.save(&f);
        }
        drop(f);
        self.changed();
    }

    /// Called for every engine event.
    pub fn publish(&self, channel: &str, args: &Value) {
        if self.events.receiver_count() == 0 {
            return;
        }
        let line: Arc<str> = Arc::from(json!({ "event": channel, "args": args }).to_string());
        let _ = self.events.send(Arc::new(Event { channel: channel.to_string(), args: args.clone(), line }));
    }
}

/// This Mac's IPv4 addresses that another Mac could reach: the local network first,
/// then others (such as a Tailscale address).
pub fn lan_addresses() -> Vec<String> {
    let mut ips: Vec<std::net::Ipv4Addr> = if_addrs::get_if_addrs()
        .unwrap_or_default()
        .into_iter()
        .filter_map(|i| match i.ip() {
            std::net::IpAddr::V4(ip) if !ip.is_loopback() && !ip.is_link_local() && !ip.is_unspecified() => Some(ip),
            _ => None,
        })
        .collect();
    ips.sort_by_key(|ip| (!ip.is_private(), ip.octets()));
    ips.dedup();
    ips.into_iter().map(|ip| ip.to_string()).collect()
}

// ───────────────────────────── one connection ─────────────────────────────

struct Transfer {
    server: String,
    /// What to add to the activity feed when an upload finishes.
    done: Option<String>,
}

struct Ctx {
    app: AppHandle,
    name: String,
    access: Arc<RwLock<Access>>,
    transfers: Mutex<HashMap<String, Transfer>>,
    out: mpsc::Sender<Arc<str>>,
}

fn line(v: Value) -> Arc<str> {
    Arc::from(v.to_string())
}

async fn serve(app: AppHandle, acceptor: TlsAcceptor, io: BoxIo, relayed: bool) -> Result<(), String> {
    let stream = tokio::time::timeout(Duration::from_secs(10), acceptor.accept(io))
        .await
        .map_err(|_| "the handshake timed out".to_string())?
        .map_err(|e| e.to_string())?;
    let device = stream
        .get_ref()
        .1
        .peer_certificates()
        .and_then(|c| c.first())
        .map(|c| identity::fingerprint(c))
        .ok_or("no certificate")?;
    let (read, mut write) = tokio::io::split(stream);
    let mut reader = BufReader::new(read);
    let hello = tokio::time::timeout(Duration::from_secs(10), wire::read_line(&mut reader, wire::MAX_HELLO))
        .await
        .map_err(|_| "no hello".to_string())?
        .map_err(|e| e.to_string())?
        .ok_or("closed before hello")?;
    let hello: Value = serde_json::from_str(&hello).map_err(|e| e.to_string())?;
    let hello = &hello["hello"];

    let host = app.state::<RemoteHost>();
    let name = wire::clean_name(hello["name"].as_str());
    let admitted = match hello["protocol"].as_u64() {
        Some(PROTOCOL) => host.admit(&device, &name, hello["invite"].as_str()),
        Some(p) if p > PROTOCOL => Err(format!("Update Multisurf on {} first.", host.name())),
        _ => Err(format!("Update Multisurf on this Mac to control {}.", host.name())),
    };
    let access = match admitted {
        Ok(a) => a,
        Err(reason) => {
            let _ = write.write_all(format!("{}\n", json!({ "denied": reason })).as_bytes()).await;
            let _ = write.shutdown().await;
            return Ok(());
        }
    };
    let fingerprint = identity()?.fingerprint.clone();
    let welcome = json!({ "welcome": {
        "protocol": PROTOCOL,
        "host": { "id": fingerprint, "name": host.name(), "version": LAUNCHER_VERSION },
        "access": access,
        // Paired Macs learn (or forget) the relay room here, so they can still come
        // back when the port can't be reached.
        "relay": host.room(),
    }});
    write.write_all(format!("{welcome}\n").as_bytes()).await.map_err(|e| e.to_string())?;

    // One writer, so replies and events never interleave mid-line.
    let (out, mut out_rx) = mpsc::channel::<Arc<str>>(4096);
    let writer = tauri::async_runtime::spawn(async move {
        while let Some(l) = out_rx.recv().await {
            if write.write_all(l.as_bytes()).await.is_err() || write.write_all(b"\n").await.is_err() {
                break;
            }
        }
        let _ = write.shutdown().await;
    });
    // Reading in its own task: a half-read line is never dropped by the select below.
    let (lines_tx, mut lines) = mpsc::channel::<String>(64);
    let reading = tauri::async_runtime::spawn(async move {
        while let Ok(Ok(Some(l))) = tokio::time::timeout(IDLE, wire::read_line(&mut reader, wire::MAX_LINE)).await {
            if lines_tx.send(l).await.is_err() {
                break;
            }
        }
    });

    let (control_tx, mut control) = mpsc::unbounded_channel();
    let sid = host.register(&device, control_tx, relayed);
    let access = Arc::new(RwLock::new(access));

    let forwarding = {
        let mut rx = host.events.subscribe();
        let (access, out) = (access.clone(), out.clone());
        tauri::async_runtime::spawn(async move {
            loop {
                match rx.recv().await {
                    Ok(ev) => {
                        let visible = gate::event_visible(&access.read().unwrap(), &ev.channel, &ev.args);
                        // A Mac that can't keep up misses some console lines rather than
                        // making this one hold them all.
                        if visible && out.try_send(ev.line.clone()).is_err() && out.is_closed() {
                            break;
                        }
                    }
                    Err(broadcast::error::RecvError::Lagged(_)) => continue,
                    Err(broadcast::error::RecvError::Closed) => break,
                }
            }
        })
    };

    let ctx = Arc::new(Ctx { app: app.clone(), name, access: access.clone(), transfers: Mutex::new(HashMap::new()), out: out.clone() });
    loop {
        tokio::select! {
            l = lines.recv() => {
                let Some(l) = l else { break };
                let Ok(msg) = serde_json::from_str::<Value>(&l) else { continue };
                if let Some(n) = msg.get("ping") {
                    let _ = out.send(line(json!({ "pong": n }))).await;
                    continue;
                }
                let Some(id) = msg["id"].as_u64() else { continue };
                let method = msg["method"].as_str().unwrap_or_default().to_string();
                let args = msg["args"].as_array().cloned().unwrap_or_default();
                let ctx = ctx.clone();
                tauri::async_runtime::spawn(async move { ctx.call(id, method, args).await });
            }
            c = control.recv() => match c {
                Some(Control::Access(a)) => {
                    *access.write().unwrap() = a.clone();
                    let _ = out.send(line(json!({ "access": a }))).await;
                }
                Some(Control::Close(reason)) => {
                    let _ = out.send(line(json!({ "closed": reason }))).await;
                    break;
                }
                None => break,
            }
        }
    }

    forwarding.abort();
    reading.abort();
    host.unregister(sid, &device);
    // Files half-sent by this Mac are of no use to anyone.
    let left: Vec<String> = ctx.transfers.lock().unwrap().drain().map(|(t, _)| t).collect();
    for token in left {
        let _ = app.state::<EngineHost>().call(&app, "transfer:close", vec![json!(token)]).await;
    }
    drop(ctx);
    drop(out);
    let _ = writer.await;
    Ok(())
}

impl Ctx {
    async fn call(self: Arc<Self>, id: u64, method: String, args: Vec<Value>) {
        let access = self.access.read().unwrap().clone();
        let allowed = gate::check(&access, &method, &args, |t| self.transfers.lock().unwrap().contains_key(t));
        let allowed = match allowed {
            Ok(()) => self.side_effects_ok(&method, &args).await,
            e => e,
        };
        let reply = match allowed {
            Err(e) => json!({ "id": id, "error": e }),
            Ok(()) => {
                let engine = self.app.state::<EngineHost>();
                match engine.call(&self.app, &method, args.clone()).await {
                    Ok(result) => {
                        let result = gate::filter_result(&access, &method, result);
                        if let Some((server, text)) = self.after(&method, &args, &result) {
                            let note = format!("{} {text}", self.name);
                            let _ = engine.call(&self.app, "servers:note", vec![json!(server), json!(note), json!(self.name)]).await;
                        }
                        json!({ "id": id, "result": result })
                    }
                    Err(e) => json!({ "id": id, "error": e }),
                }
            }
        };
        let _ = self.out.send(line(reply)).await;
    }

    /// Refuses calls that would open something on this Mac's screen for someone elsewhere.
    async fn side_effects_ok(&self, method: &str, args: &[Value]) -> Result<(), String> {
        // Turning on playit.gg before this Mac is linked opens playit.gg's approval page here.
        if method == "tunnel:enable" && args.get(1) == Some(&Value::Bool(true)) {
            let engine = self.app.state::<EngineHost>();
            let status = engine.call(&self.app, "tunnel:get", vec![args[0].clone()]).await?;
            if status["linked"] != Value::Bool(true) {
                let host = self.app.state::<RemoteHost>().name().to_string();
                return Err(format!("Link a playit.gg account on {host} first, in its Settings › playit.gg."));
            }
        }
        Ok(())
    }

    /// Keeps track of transfers, and says what to add to the server's activity feed.
    fn after(&self, method: &str, args: &[Value], result: &Value) -> Option<(String, String)> {
        let server = args.first().and_then(Value::as_str).unwrap_or_default().to_string();
        let opts = args.get(1).cloned().unwrap_or(Value::Null);
        let purpose = opts["purpose"].as_str().unwrap_or_default();
        match method {
            "transfer:upload" => {
                let token = result["token"].as_str()?.to_string();
                let name = opts["name"].as_str().unwrap_or("a file");
                let done = match purpose {
                    "files" => format!("uploaded {name}"),
                    "addons" => format!("added {name}"),
                    "world" => "imported a world".to_string(),
                    _ => "changed the server icon".to_string(),
                };
                self.transfers.lock().unwrap().insert(token, Transfer { server, done: Some(done) });
                None
            }
            "transfer:download" => {
                let token = result["token"].as_str()?.to_string();
                self.transfers.lock().unwrap().insert(token, Transfer { server: server.clone(), done: None });
                let text = match purpose {
                    "world" => "downloaded the world",
                    "backup" => "downloaded a backup",
                    _ => "downloaded files",
                };
                Some((server, text.to_string()))
            }
            "transfer:finish" => {
                let t = self.transfers.lock().unwrap().remove(args.first()?.as_str()?)?;
                Some((t.server, t.done?))
            }
            "transfer:close" => {
                self.transfers.lock().unwrap().remove(args.first()?.as_str()?);
                None
            }
            "servers:create" => Some((result["config"]["id"].as_str()?.to_string(), "created this server".to_string())),
            _ => gate::describe(method, args).map(|t| (server, t)),
        }
    }
}
