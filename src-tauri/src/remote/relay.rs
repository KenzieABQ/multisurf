//! Reaching a host through the relay (relay/remote.js) when a direct connection can't
//! get through: a school or work Mac whose firewall blocks incoming connections, or two
//! Macs on different networks. Both Macs connect out to the relay over a WebSocket and
//! it pairs them. What passes through is the same TLS 1.3 stream as a direct
//! connection, pinned to both Macs' certificates, so the relay can't read or change it.

use std::time::Duration;

use futures_util::{SinkExt, StreamExt};
use sha2::{Digest, Sha256};
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};
use tokio::net::TcpStream;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::{http, Error as WsError, Message};
use tokio_tungstenite::{MaybeTlsStream, WebSocketStream};

use super::identity;
use crate::config::LAUNCHER_VERSION;

/// A connection to another Mac, direct (TCP) or through the relay.
pub trait Io: AsyncRead + AsyncWrite + Unpin + Send {}
impl<T: AsyncRead + AsyncWrite + Unpin + Send> Io for T {}
pub type BoxIo = Box<dyn Io>;

type Ws = WebSocketStream<MaybeTlsStream<TcpStream>>;

/// The host's keepalive. The relay answers "pong" without waking up.
const PING: Duration = Duration::from_secs(30);
/// A host that hears nothing for this long reconnects.
const SILENCE: Duration = Duration::from_secs(95);

#[derive(Debug)]
pub enum RelayError {
    /// The host isn't waiting at the relay: asleep, Multisurf closed, remote access off.
    NoHost,
    /// The host is there but didn't take the connection.
    NoAnswer,
    /// The relay refused: wrong key, too many connections.
    Refused(String),
    /// The relay couldn't be reached at all.
    Unreachable(String),
}

impl std::fmt::Display for RelayError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            RelayError::NoHost => write!(f, "isn’t connected to Multisurf’s relay"),
            RelayError::NoAnswer => write!(f, "didn’t answer through Multisurf’s relay"),
            RelayError::Refused(why) => write!(f, "Multisurf’s relay refused the connection ({why})"),
            RelayError::Unreachable(why) => write!(f, "couldn’t reach Multisurf’s relay ({why})"),
        }
    }
}

/// The relay's address, as ws(s)://. Development copies can use a local one
/// (`MULTISURF_RELAY=http://127.0.0.1:8787`, from `npx wrangler dev` in relay/).
fn base() -> String {
    let url = if cfg!(debug_assertions) {
        std::env::var("MULTISURF_RELAY").ok().filter(|u| !u.is_empty()).unwrap_or_else(|| crate::mirrors::RELAY.to_string())
    } else {
        crate::mirrors::RELAY.to_string()
    };
    websocket_url(&url)
}

fn websocket_url(url: &str) -> String {
    let url = url.trim_end_matches('/');
    if let Some(rest) = url.strip_prefix("https://") {
        format!("wss://{rest}")
    } else if let Some(rest) = url.strip_prefix("http://") {
        format!("ws://{rest}")
    } else {
        url.to_string()
    }
}

/// A host's room at the relay: the SHA-256 of its key. Invites carry the room, never the key.
pub fn room_of(key: &str) -> String {
    identity::hex(&Sha256::digest(key.as_bytes()))
}

/// A new key for a host's room.
pub fn new_key() -> String {
    base64::Engine::encode(&base64::engine::general_purpose::URL_SAFE_NO_PAD, identity::random(24))
}

pub fn is_room(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

async fn open(url: String) -> Result<Ws, RelayError> {
    let mut request = url.into_client_request().map_err(|e| RelayError::Unreachable(e.to_string()))?;
    if let Ok(agent) = http::HeaderValue::from_str(&format!("Multisurf/{LAUNCHER_VERSION}")) {
        request.headers_mut().insert(http::header::USER_AGENT, agent);
    }
    match tokio::time::timeout(Duration::from_secs(10), tokio_tungstenite::connect_async(request)).await {
        Err(_) => Err(RelayError::Unreachable("it took too long".into())),
        Ok(Ok((ws, _))) => Ok(ws),
        Ok(Err(WsError::Http(response))) => Err(match response.status().as_u16() {
            503 => RelayError::NoHost,
            404 => RelayError::NoAnswer,
            403 => RelayError::Refused("wrong key".into()),
            429 => RelayError::Refused("too many connections".into()),
            status => RelayError::Unreachable(format!("it answered {status}")),
        }),
        Ok(Err(e)) => Err(RelayError::Unreachable(e.to_string())),
    }
}

/// Turns a WebSocket into a byte stream: what's written goes out as binary messages,
/// and binary messages that come in are what's read. Closing either side closes both.
fn pump(ws: Ws) -> BoxIo {
    let (mine, theirs) = tokio::io::duplex(256 * 1024);
    let (mut from_app, mut to_app) = tokio::io::split(theirs);
    let (mut sink, mut stream) = ws.split();
    tauri::async_runtime::spawn(async move {
        let up = async {
            // Whatever is waiting goes in one message, so small writes don't each cost one.
            let mut buf = vec![0u8; 64 * 1024];
            loop {
                match from_app.read(&mut buf).await {
                    Ok(0) | Err(_) => break,
                    Ok(n) => {
                        if sink.send(Message::binary(buf[..n].to_vec())).await.is_err() {
                            break;
                        }
                    }
                }
            }
            let _ = sink.close().await;
        };
        let down = async {
            while let Some(Ok(message)) = stream.next().await {
                match message {
                    Message::Binary(bytes) => {
                        if to_app.write_all(&bytes).await.is_err() {
                            break;
                        }
                    }
                    Message::Close(_) => break,
                    _ => {}
                }
            }
            let _ = to_app.shutdown().await;
        };
        tokio::select! {
            _ = up => {}
            _ = down => {}
        }
    });
    Box::new(mine)
}

/// Asks the relay for a host and waits until the host takes the connection.
pub async fn visit(room: &str) -> Result<BoxIo, RelayError> {
    let mut ws = open(format!("{}/remote/{room}/connect", base())).await?;
    let ready = tokio::time::timeout(Duration::from_secs(10), async {
        while let Some(message) = ws.next().await {
            match message {
                Ok(Message::Text(t)) if t.as_str() == "ready" => return true,
                Ok(Message::Close(_)) | Err(_) => return false,
                _ => {}
            }
        }
        false
    })
    .await;
    match ready {
        Ok(true) => Ok(pump(ws)),
        _ => Err(RelayError::NoAnswer),
    }
}

/// What the host's wait at the relay is doing, for Settings.
#[derive(Clone, Debug, PartialEq)]
pub enum HostState {
    Connecting,
    Online,
    Offline(String),
}

/// Keeps this Mac waiting at the relay for as long as it runs (it's stopped by aborting
/// its task), reconnecting with a growing pause. Each visitor is handed to `visitor`.
pub async fn host<V, S>(key: String, visitor: V, state: S)
where
    V: Fn(BoxIo) + Clone + Send + Sync + 'static,
    S: Fn(HostState) + Send + Sync,
{
    let room = room_of(&key);
    let mut delay = Duration::from_secs(1);
    loop {
        state(HostState::Connecting);
        let lost = match open(format!("{}/remote/{room}/host?key={key}", base())).await {
            Ok(ws) => {
                state(HostState::Online);
                delay = Duration::from_secs(1);
                wait(ws, &room, &key, visitor.clone()).await
            }
            Err(e) => format!("Couldn’t reach Multisurf’s relay: {}", e.to_string().trim_start_matches("couldn’t reach Multisurf’s relay ")),
        };
        state(HostState::Offline(lost));
        tokio::time::sleep(delay).await;
        delay = (delay * 2).min(Duration::from_secs(60));
    }
}

/// Waits in the room until the connection drops. Returns why.
async fn wait<V>(ws: Ws, room: &str, key: &str, visitor: V) -> String
where
    V: Fn(BoxIo) + Clone + Send + Sync + 'static,
{
    let (mut sink, mut stream) = ws.split();
    let mut tick = tokio::time::interval(PING);
    tick.tick().await;
    loop {
        tokio::select! {
            _ = tick.tick() => {
                if sink.send(Message::text("ping")).await.is_err() {
                    return "Lost the connection to Multisurf’s relay.".into();
                }
            }
            message = tokio::time::timeout(SILENCE, stream.next()) => match message {
                Ok(Some(Ok(Message::Text(t)))) => {
                    let Some(visit) = serde_json::from_str::<serde_json::Value>(t.as_str()).ok().and_then(|v| v["open"].as_str().map(str::to_string)) else { continue };
                    if visit.len() != 16 || !visit.bytes().all(|b| b.is_ascii_hexdigit()) {
                        continue;
                    }
                    let (url, visitor) = (format!("{}/remote/{room}/accept/{visit}?key={key}", base()), visitor.clone());
                    tauri::async_runtime::spawn(async move {
                        match open(url).await {
                            Ok(ws) => visitor(pump(ws)),
                            Err(e) => eprintln!("[remote] couldn’t take a visitor from the relay: {e}"),
                        }
                    });
                }
                Ok(Some(Ok(Message::Close(_)))) | Ok(Some(Err(_))) | Ok(None) => return "Lost the connection to Multisurf’s relay.".into(),
                Ok(Some(Ok(_))) => {}
                Err(_) => return "Multisurf’s relay stopped answering.".into(),
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rooms_hide_their_key() {
        let key = new_key();
        let room = room_of(&key);
        assert!(is_room(&room));
        assert!(!room.contains(&key));
        assert_ne!(room_of(&new_key()), room);
        assert!(!is_room("ABC"));
    }

    #[test]
    fn relay_addresses_become_websockets() {
        assert_eq!(websocket_url(crate::mirrors::RELAY), crate::mirrors::RELAY.replacen("https://", "wss://", 1));
        assert_eq!(websocket_url("http://127.0.0.1:8787/"), "ws://127.0.0.1:8787");
    }

    /// A host and a visitor meet at a relay and run TLS through it. Needs the relay running
    /// locally: `cd relay && npx wrangler dev`, then
    /// `MULTISURF_RELAY=http://127.0.0.1:8787 cargo test relay -- --ignored`.
    #[test]
    #[ignore]
    fn host_and_visitor_meet_at_the_relay() {
        use std::sync::{Arc, Mutex};
        use tokio::io::BufReader;

        let rt = tokio::runtime::Runtime::new().unwrap();
        tauri::async_runtime::set(rt.handle().clone());
        rt.block_on(async {
            let host_id = super::super::tls::tests::make();
            let visitor_id = super::super::tls::tests::make();
            let key = new_key();
            let room = room_of(&key);

            // Nobody's there yet.
            assert!(matches!(visit(&room).await, Err(RelayError::NoHost)));

            let acceptor = tokio_rustls::TlsAcceptor::from(super::super::tls::server_config(&host_id).unwrap());
            let states = Arc::new(Mutex::new(Vec::new()));
            let s = states.clone();
            let waiting = tauri::async_runtime::spawn(host(
                key.clone(),
                move |io: BoxIo| {
                    let acceptor = acceptor.clone();
                    tauri::async_runtime::spawn(async move {
                        let tls = acceptor.accept(io).await.unwrap();
                        let (r, mut w) = tokio::io::split(tls);
                        let mut r = BufReader::new(r);
                        let line = super::super::wire::read_line(&mut r, 1 << 20).await.unwrap().unwrap();
                        w.write_all(format!("echo {line}\n").as_bytes()).await.unwrap();
                        w.flush().await.unwrap();
                    });
                },
                move |state| s.lock().unwrap().push(state),
            ));
            for _ in 0..50 {
                if states.lock().unwrap().contains(&HostState::Online) {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(100)).await;
            }
            assert!(states.lock().unwrap().contains(&HostState::Online), "host never reached the relay: {:?}", states.lock().unwrap());

            // Two visitors in turn, each with its own pipe, and a message big enough to
            // cross several WebSocket messages.
            for n in 0..2 {
                let io = visit(&room).await.expect("visit");
                let connector = tokio_rustls::TlsConnector::from(super::super::tls::client_config(&visitor_id, &host_id.fingerprint).unwrap());
                let tls = connector.connect(super::super::tls::server_name(), io).await.expect("TLS through the relay");
                let (r, mut w) = tokio::io::split(tls);
                let big = "x".repeat(300_000 + n);
                w.write_all(format!("{big}\n").as_bytes()).await.unwrap();
                w.flush().await.unwrap();
                let mut r = BufReader::new(r);
                let back = super::super::wire::read_line(&mut r, 1 << 20).await.unwrap().unwrap();
                assert_eq!(back, format!("echo {big}"));
            }

            // Another host can't take the room without its key.
            let other = open(format!("{}/remote/{room}/host?key={}", base(), new_key())).await;
            assert!(matches!(other, Err(RelayError::Refused(_))));
            waiting.abort();
        });
    }
}
