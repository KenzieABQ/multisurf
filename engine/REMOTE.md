# Remote control protocol (v1)

One Mac (the **host**) runs the servers. Other Macs (**devices**) show and control
them from their own copy of Multisurf. The code is in `src-tauri/src/remote/`.

## Pairing

1. On the host, Settings › Remote access › **Invite a Mac** picks a role and, optionally,
   which servers. The host makes an invite and shows its code:

   ```
   MS1-<base64url of {"n": host name, "f": host fingerprint, "a": ["192.168.1.20:47615", …], "s": secret, "r": relay room}>
   ```

   `r` is missing when the host has the relay switched off, and in codes from before it.

   The secret is 18 random bytes. The host keeps only its SHA-256 and forgets the
   invite after one use or 24 hours. Codes survive chat apps adding spaces, quotes or
   line breaks.
2. On the device, **Connect to a Mac** takes the code, connects to one of its
   addresses, a Bonjour result for the same host or its relay room (see below), checks
   the host's certificate against `f`, and sends the secret in its hello.
3. The host checks the secret, saves the device's certificate fingerprint with the
   invite's access, and replies `welcome`. From then on the device connects with its
   certificate alone. Redeeming another invite later replaces its access.

Each Mac's identity is a self-signed ECDSA P-256 certificate in
`~/Library/Application Support/Multisurf/remote/identity.crt` and `identity.key`
(owner-only). Its SHA-256 is the Mac's id; the first 8 hex digits, in two groups,
are shown on both sides so people can compare them.

## Connection

- TCP to port **47615** (changeable on the host, 1024 to 65535), then **TLS 1.3**
  with both certificates. The device pins the host's fingerprint. The host accepts any
  certificate in the handshake and decides after it, by fingerprint, so unknown Macs
  get a readable `denied` instead of a TLS error.
- Then newline-delimited JSON, one message per line, at most 64 KiB before the
  welcome and 32 MiB after it.
- The host advertises `_multisurf._tcp` over Bonjour with TXT `id` = the first 16 hex
  digits of its fingerprint, so devices on the same network find it after its address
  changes. Elsewhere (Tailscale, a VPN, port forwarding) a device can be given an
  address by hand.
- A device tries every way at once: a typed address, Bonjour results, the addresses it
  last used, and, 1.5 seconds later, the relay. The first to finish a TLS handshake
  with the host wins, and only it sends the hello, so an invite is never spent twice.

### The relay

Many Macs can't take connections: school and work Macs whose firewall is locked by
their organisation, networks that keep devices apart, or a host on another network.
For those, both Macs connect out to Multisurf's relay, a Cloudflare Worker
(`relay/remote.js`), over a WebSocket on port 443, and it passes bytes between them.
The bytes are the same TLS 1.3 stream as a direct connection, pinned to both
certificates, so the relay can't read or change them.

- The host keeps a random key in `host.json` (`relayKey`). Its **room** is the key's
  SHA-256 in hex. Invites and the welcome carry the room, never the key.
- The host waits at `wss://…/remote/<room>/host?key=<key>`, sending `ping` every
  30 seconds (the relay answers `pong`). Only the key's owner can wait there.
- A device opens `wss://…/remote/<room>/connect`. The relay answers 503 if the host
  isn't waiting, or tells the host `{"open": "<id>"}`.
- The host opens `wss://…/remote/<room>/accept/<id>?key=<key>`. The relay then sends the
  device the text `ready`, and from there passes binary messages both ways. When either
  side closes, so does the other.
- Settings › Remote access › **Connect through Multisurf's relay** switches it off;
  Macs connected through it are then disconnected, and the welcome tells paired Macs
  to forget the room.

### Handshake

| Direction | Message |
|---|---|
| device → host | `{"hello": {"protocol": 1, "name": "Kim’s MacBook Air", "version": "0.3.11", "invite": "<secret>"?}}` |
| host → device | `{"welcome": {"protocol": 1, "host": {"id", "name", "version"}, "access": {"role", "servers"}}}` |
| host → device | `{"denied": "Readable reason"}`, then the host closes |

A device on a newer protocol is told to update the host, and the reverse.

### After the welcome

| Direction | Message | Meaning |
|---|---|---|
| device → host | `{"id": 1, "method": "servers:start", "args": ["3fa9c201"]}` | An engine call ([PROTOCOL.md](PROTOCOL.md)) |
| host → device | `{"id": 1, "result": …}` or `{"id": 1, "error": "…"}` | Its reply |
| host → device | `{"event": "servers:update", "args": [...]}` | An engine event this device may see |
| device → host | `{"ping": n}` every 20 s | Keeps the link alive |
| host → device | `{"pong": n}` | |
| host → device | `{"access": {"role", "servers"}}` | The owner changed this device's access |
| host → device | `{"closed": "Readable reason"}` | The host is closing: access removed, remote access switched off, port changed or the app quitting |

The host drops a device that sends nothing for 90 seconds, and the device reconnects
when it hears nothing for 60. Reconnecting backs off from 1 to 30 seconds. After a
`denied` it waits for **Try again** or a new invite instead.

## Roles

Access is `{"role": "viewer" | "moderator" | "admin", "servers": null | ["<id>", …]}`.
`servers: null` means every server, including ones made later. Every call is checked
in `gate.rs` before it reaches the engine, and anything not listed there is refused.

| Role | Can |
|---|---|
| Viewer | `servers:list` (only servers it may see), `system:info`, and reading each server: log, stats, network, tunnel, players, world, backups, add-ons, game rules |
| Moderator | Also start, stop and restart, console commands, quick actions, player actions, backups now, the reachability check |
| Admin | Also settings, game rules, version changes, fixes, router setup, the server's playit tunnel, Modrinth installs, files, world import and reset, restoring and deleting backups, add-ons, and uploads and downloads. With every server, it can also create servers |

Admin can install mods and plugins, which run on the host, so the interface warns
that it means trusting that person with the host Mac.

Never available remotely, whatever the role:

- Anything that opens something on the host: Finder, file dialogs, the router page,
  playit.gg's approval page (`tunnel:link`, and `tunnel:enable(id, true)` while the host
  isn't linked to playit.gg).
- Methods that take or show a path on the host: `files:path`, `files:open`,
  `files:reveal`, `files:upload`, `files:export`, `world:import`, `world:export`,
  `icon:choose`, `icon:set`, `addons:add`, `addons:show`, `backups:show`. Devices use
  the transfer methods below instead.
- App settings and the host's playit.gg account (`app:*`, `tunnel:unlink`, `tunnel:cancel`).
- Deleting a server or changing its protection.

Results are filtered too: `servers:list` returns only visible servers, and
`tunnel:get` never includes playit.gg's approval link. Events for servers a device
can't see aren't sent to it.

## Files

Uploads and downloads go through the engine's transfer methods so the device never
names a path on the host:

| Method | Arguments | Result |
|---|---|---|
| `transfer:upload` | `id, {purpose: "files" \| "addons" \| "world" \| "icon", name, size, dir?, folder?}` | `{token}` |
| `transfer:chunk` | `token, offset, base64` | `null` |
| `transfer:finish` | `token` | Whatever the matching engine method returns |
| `transfer:download` | `id, {purpose: "world" \| "backup" \| "files", file?, paths?}` | `{token, name, size}` |
| `transfer:read` | `token, offset, length` (at most 4 MiB) | base64 |
| `transfer:close` | `token` | `null` |

Chunks must arrive in order and add up to `size` exactly. A folder is zipped on the
device and unpacked on the host (`folder: true`). Tokens belong to the connection that
opened them, are closed when it drops, and are swept after 30 idle minutes. Uploads
are limited to 64 GiB, or 16 MiB for an icon. The device saves downloads through a
save dialog, writing to a `.multisurf-part` file until it's complete.

## Activity

After each successful call that changes something, the host calls
`servers:note(id, "<device name> <what it did>", "<device name>")`. That adds a log
line with `by` set, which the Overview's activity feed shows with a laptop icon, for
example "Kim’s MacBook Air stopped the server".

## Files on disk

`~/Library/Application Support/Multisurf/remote/`:

- `identity.crt`, `identity.key`: this Mac's certificate and key
- `host.json`: whether remote access is on, its port, the relay key, the devices allowed in and open invites
- `macs.json`: Macs this one controls, with their last known addresses and relay rooms
