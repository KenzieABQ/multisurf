<p align="center"><img src="resources/icon.png" width="128" alt="" /></p>

<h1 align="center">Multisurf</h1>

<p align="center">Minecraft Java servers on your Mac, without the hassle, and a native launcher to play on them.<br/>
<a href="https://kenzieabq.github.io/multisurf/">Website</a> · <a href="https://github.com/KenzieABQ/multisurf/releases/latest/download/Multisurf-arm64.dmg">Download for Apple silicon</a> · <a href="https://github.com/KenzieABQ/multisurf/releases/latest/download/Multisurf-x64.dmg">Download for Intel</a></p>

![The Multisurf window](site/assets/screenshot.png)

## Install

1. Download the disk image above, open it, and drag **Multisurf** into **Applications**.
2. Multisurf isn't notarized by Apple yet, so the first time macOS won't open it. Open **System Settings → Privacy & Security**, scroll down and click **Open Anyway**. This happens once.

Or install from Terminal, which skips that step:

```bash
curl -fsSL https://kenzieabq.github.io/multisurf/install.sh | bash
```

Needs macOS 12.3 or later. Free and open source under the [MIT License](LICENSE).

## Develop

See [PLAN.md](PLAN.md) for the product plan.

You need Rust (`curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh`), Node 22 or later, and Xcode's command line tools.

```bash
npm install
npm run dev
```

| Command | What it does |
|---|---|
| `npm run dev` | Opens the app with live reload (builds the server engine first) |
| `npm run ui` | Opens only the interface in a browser at localhost:1420, with fake servers and a fake launcher, for design work |
| `npm run typecheck` | Checks types (interface, server code and engine) |
| `npm run dist` | Builds `dist/Multisurf-arm64.dmg` and `dist/Multisurf-x64.dmg` (ad-hoc signed). Needs `rustup target add x86_64-apple-darwin` once |
| `npm test` | Unit tests for the server code |
| `cd src-tauri && cargo test` | Unit tests for the launcher; `cargo test -- --include-ignored` also checks against Mojang's live metadata |
| `MULTISURF_ENGINE_DATA=/tmp/x npm run engine:smoke` | Talks to a real engine over its protocol. Add `-- --accept-eula` (you agree to the [Minecraft EULA](https://aka.ms/MinecraftEULA)) to create, start, stop and delete a real server |
| `SMOKE_ROOT=/tmp/sm npm run test:smoke` | Runs real Paper and Fabric servers end to end: install, busy port, commands, app restart, backups while running, players, settings, world import/export/reset, plugins, the management API, game rules, Modrinth installs and a version change (about 4 minutes, needs internet; uses ports from 25700) |
| `MULTISURF_DATA=/tmp/x npm run dev` | Runs a second copy with its own data folder, beside your real one (development only) |

### Releasing and updates

Multisurf updates itself from GitHub Releases (Tauri's updater). Each copy checks `releases/latest/download/latest.json` when it opens and every six hours. When there's a newer version, the sidebar offers **Update to x.y.z**, and Settings › About has **Check for updates**. Updating downloads the new app, saves and stops running servers, and restarts. Copies from before 0.3.0 can't update themselves and need one manual install.

Updates are signed. The private key is `~/.tauri/multisurf.key`, and the public key is in `src-tauri/tauri.conf.json`. **Keep a backup of the private key somewhere safe, and never commit it.** Without it, new versions can't update existing installs.

To release:

1. Bump the version in `package.json`, `src-tauri/Cargo.toml` and `src-tauri/tauri.conf.json`.
2. Run `RELEASE_NOTES=notes.txt npm run dist`. It signs with the key above and writes `dist/`: both disk images, both `.app.tar.gz` updates and `latest.json`.
3. Run `cd src-tauri && cargo test release_signatures_verify -- --ignored` to check every signature the way the updater will.
4. Create a GitHub release `v<version>` with all five files in `dist/`.

### How it's built

Multisurf is a [Tauri](https://tauri.app) app: a Rust shell around the system's WKWebView, so there's no bundled browser.

- **The launcher** is Rust (`src-tauri/src`): Mojang's version metadata, parallel downloads checked by SHA-1, Java detection that prefers native arm64 runtimes, and starting the game.
- **The servers** run on the same TypeScript code as 0.1 (`src/main`), as a background **engine** process the app starts when you have servers. It talks to the app over a small JSON-lines protocol, described in [engine/PROTOCOL.md](engine/PROTOCOL.md). A Node runtime is packed into the app (`engine/sea.mjs`), so nothing else needs installing. The protocol is written so the engine can be ported to Rust piece by piece later.
- **The interface** is React (`src/renderer`). The server pages are the 0.1 ones, and call the engine through `src/renderer/src/lib/engine-bridge.ts`.

## What it does

The sidebar switches between **Play** and **Servers** (⌥⌘1, ⌥⌘2).

### Play

- **Launcher:** every Minecraft release, snapshot, beta and alpha. Files are downloaded in parallel and checked by SHA-1, so later launches take a second and work offline.
- **Offline accounts:** a username and the same UUID offline-mode servers give it. For single-player, LAN and your own servers. Servers that check accounts with Mojang won't accept them.
- **Apple silicon:** picks a native arm64 Java that fits each version. 1.13 to 1.18 run natively with Mojang's arm64 LWJGL, and 1.12.2 and older use x86_64 Java under Rosetta 2.
- **Play on this server:** opens Minecraft straight into one of your servers, at the server's version. If the server is stopped, **Start and play** starts it first. It's on each server's Overview, on the Play page and in the menu bar.
- **Host:** any release or snapshot in Versions opens the new-server wizard with that version picked.
- **Library:** instances, each a Minecraft version (plain, Fabric or Quilt) with its own game folder. Browse an instance's mods, resource packs, shader packs, worlds and screenshots. Turn them on and off, move them to the Trash, drop files in, or get more from Discover.
- **Discover:** modpacks, mods, resource packs and shaders from Modrinth. Modpacks (Fabric and Quilt, such as Fabulously Optimized) install as new instances. Mods come with their required dependencies, and ones you already have aren't added twice.
- **Export / Import for offline use:** in the Library, pack chosen versions, instances (with their mods and worlds) and Java into one `.multisurf` file. Import it on another Mac and they launch with no internet: every file is already there and passes its SHA-1 check.
- **Java when you need it:** if no Java fits, Play downloads Temurin by itself. Settings › Java also has one-click downloads, including Intel Java 8 for 1.12.2 and older.
- Settings for memory, Java and its arguments, the game folder and window size. A console with the game's output, and the Java runtimes downloaded for servers are used for the game too.

### Servers

- **Create:** a wizard picks the play style (Plain/Vanilla, Plugins/Paper, or Mods with Fabric, NeoForge or Forge), version and memory, then downloads Java and the server. Forge and NeoForge run their own official installers.
- **Stop setup:** a server that's still downloading or installing can be stopped from its Overview or title bar.
- **Overview:** status, the join address, players online, recent messages, and problems with a one-click fix.
- **Console:** live log, search, warnings filter, command history.
- **Players:** who's online, allowed players (whitelist), operators and bans, with each player's face from their Mojang skin. Uses console commands while running and edits the files directly while stopped.
- **World:** export as .zip, import from a folder or .zip (drag and drop works), or make a new world with a seed and type. The old world is always backed up first.
- **Plugins or Mods:** add jars by dropping them, turn them on and off, read their names and versions from inside the jar.
- **Backups:** back up now (players keep playing), automatic backups while running, restore.
- **Settings:** every `server.properties` key in plain language (only the ones the server's version has), all game rules, startup options (start with the app, restart after a crash, daily restart, Java arguments) and version changes with an automatic backup.
- **Network:** a public playit.gg address with no router changes, addresses for Wi-Fi and the internet, automatic router setup (UPnP), a check from outside through mcsrvstat.us, and step-by-step port forwarding.
- **Overview:** live player, processor and memory graphs, an activity feed (joins, chat, deaths, advancements), and quick actions (announce, save, back up, day, clear weather).
- **Modrinth:** search plugins or mods that support the server's version and install them, with required dependencies, in one click.
- **Menu bar icon:** every server's status, with start, stop and copy address. The app also keeps the Mac awake while servers run.

Interface: everything is drawn by the app (dropdowns, right-click menus, dialogs, number steppers, time pickers), except file pickers and the macOS menu bar. The sidebar collapses fully (⌃⌘S), ⌘F jumps to the page's search, and deleting a server needs its protection switched off and its name typed. Keyboard shortcuts (in Servers: ⌘R start, ⌘. stop, ⇧⌘R restart, ⌘1–8 sections, ⌘, server settings, ⇧⌘, Settings, ⌘N new server; in Play: ⌘R play, ⌘. quit the game, ⌘1–4 sections, ⌘N new account), right-click menus, macOS confirmation and file dialogs, notifications when a server is ready or crashes in the background, tooltips, and the window reopens where you left it.

## How the app talks to servers

Minecraft 1.21.9 and later include an official management API (JSON-RPC over a WebSocket). Before each start the app turns it on in `server.properties`, bound to localhost with a fresh random secret, then connects once the server is ready. Game rules, players, live settings, announcements and saves go through it; join and leave events come from it. Older versions fall back to console commands and reading the log.

A running server keeps `server.properties` in memory and rewrites it, so settings the API can't change live are saved in `.server-maker/pending.json` and written to the file just before the next start. Game rules changed while stopped wait there too.

## playit.gg tunnels

Turning on "Use a playit.gg address" downloads playit's official agent (`playitd`, open source under BSD-2) from its latest GitHub release, checked against the SHA-256 GitHub publishes, into `playit/bin/`. The app then opens playit.gg's own approval page, where you sign in and approve this Mac; the key playit.gg returns is saved in `playit/secret` (owner-only permissions), the same as playit's own apps do. Each server gets one `minecraft-java` tunnel named `servermaker-<id>` pointing at its port. The agent runs as a child of the app only while a server with a tunnel is running, and stops with it. Unlinking deletes the key; tunnels stay in your playit.gg account until you delete them there.

Icons come from their owners at first use and are cached in `brand/`: Minecraft's grass block from Mojang's asset server, and the PaperMC and Fabric logos from their sites. The app doesn't ship them.

## Where things live

App data is in `~/Library/Application Support/Multisurf` (moved there automatically from the old `Server Maker` folder on first launch, once no servers are running):

- `servers.json`: the server list
- `servers/<id>/`: each server's folder, world included
- `backups/<id>/`: world backups as .zip files
- `java/<version>/`: Java runtimes the app downloaded
- `brand/`: the official icons, cached
- `app-settings.json`: app preferences
- `launcher/`: the launcher's own files: settings, offline accounts, Minecraft versions, libraries, assets, the default game folder `launcher/minecraft/`, and `launcher/instances/<id>/` (each instance's settings and game folder)

## Code map

| Path | Responsibility |
|---|---|
| `src/main/server-manager.ts` | Create, install, start, stop, crash diagnosis, leftover-process detection, pausing saves for safe copies |
| `src/main/settings.ts` | Settings and the server icon |
| `src/main/players.ts` | Whitelist, operators, bans |
| `src/main/world.ts` | World export, import and reset |
| `src/main/backups.ts` | Backups and their schedule |
| `src/main/addons.ts`, `modrinth.ts` | Plugins and mods, and installing them from Modrinth |
| `src/main/mgmt.ts`, `gamerules.ts` | The management API client, and game rules |
| `src/main/network.ts`, `upnp.ts` | Addresses, router port forwarding, the reachability check |
| `src/main/app-settings.ts` | Open at login, menu bar icon and keeping the Mac awake (the app carries out the first two) |
| `src/main/brand.ts`, `skins.ts` | Official icons; player skins from Mojang |
| `src/main/tunnel.ts` | playit.gg: agent download, account linking, tunnels, running the agent |
| `src/main/java.ts` | Downloads Eclipse Temurin Java per major version |
| `src/main/versions.ts` | Mojang, Paper and Fabric version lists and downloads |
| `src/main/files.ts`, `http.ts` | Zip, sizes, downloads with checksums |
| `src/main/ipc.ts` | Every method the interface can call; inputs are validated |
| `engine/` | Runs `src/main` as the app's background engine: protocol, Electron stand-in, packaging |
| `src-tauri/src/engine.rs` | Starts the engine, forwards calls and events, answers its file dialogs, serves icons and skins |
| `src-tauri/src/shell.rs` | Menu bar icon, notifications, open at login |
| `src-tauri/src/launcher.rs`, `manifest.rs`, `downloader.rs`, `java_detector.rs` | The game launcher |
| `src-tauri/src/profiles.rs` | Offline accounts |
| `src-tauri/src/instances.rs`, `content.rs`, `modrinth.rs`, `library.rs` | Instances and modpacks, what's in a game folder, Modrinth |
| `src-tauri/src/java_install.rs`, `brand.rs` | Downloading Java for the game; the official icons |
| `src/renderer/src/components/` | Sidebar (Play and Servers), switchers, block icons, controls |
| `src/renderer/src/screens/` | Play pages; `screens/servers/` has one file per server page, plus the wizard |

## Safety rules the code follows

- Servers stop with `stop` and get 60 seconds to save before anything harsher.
- Quitting with servers running asks first, then stops them all.
- Backups and exports of a running server switch saving off, flush to disk, copy, then switch saving back on.
- Replacing or resetting a world backs it up first and moves the old files to the Trash.
- Each server's process ID is recorded, so a server left running after a crash is found on next launch instead of started twice.
- Deleting moves things to the Trash.
- The interface has no Node or file access of its own; links open only in the browser and only over https.
- Closing the window keeps running servers going; the Dock icon or the menu bar brings it back.

## Website

The landing page is plain HTML in [`site/`](site/), published to GitHub Pages by [`.github/workflows/pages.yml`](.github/workflows/pages.yml) whenever it changes. Preview it with `python3 -m http.server --directory site`.

---

Not an official Minecraft product. Not approved by or associated with Mojang or Microsoft.
