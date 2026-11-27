<p align="center"><img src="resources/icon.png" width="128" alt="" /></p>

<h1 align="center">Multisurf</h1>

<p align="center">Minecraft Java servers on your Mac, without the hassle.<br/>
<a href="https://kenzieabq.github.io/multisurf/">Website</a> · <a href="https://github.com/KenzieABQ/multisurf/releases/latest/download/Multisurf-arm64.dmg">Download for Apple silicon</a> · <a href="https://github.com/KenzieABQ/multisurf/releases/latest/download/Multisurf-x64.dmg">Download for Intel</a></p>

![The Multisurf window](site/assets/screenshot.png)

## Install

1. Download the disk image above, open it, and drag **Multisurf** into **Applications**.
2. Multisurf isn't notarized by Apple yet, so the first time macOS won't open it. Open **System Settings → Privacy & Security**, scroll down and click **Open Anyway**. This happens once.

Or install from Terminal, which skips that step:

```bash
curl -fsSL https://kenzieabq.github.io/multisurf/install.sh | bash
```

Needs macOS 12 or later. Free and open source under the [MIT License](LICENSE).

## Develop

See [PLAN.md](PLAN.md) for the product plan.

```bash
npm install
npm run dev
```

The first `npm install` downloads Electron. If `npm run dev` says "Electron uninstall", run `node node_modules/electron/install.js`.

| Command | What it does |
|---|---|
| `npm run dev` | Opens the app with live reload |
| `npm run ui` | Opens only the interface in a browser at localhost:5174, with fake servers, for design work. ⌘1–6, ⌘, and ⌘N work there too |
| `npm run typecheck` | Checks types |
| `npm run icon` | Re-renders `resources/icon.png` and `build/icon.icns` |
| `npm run dist` | Builds `dist/Multisurf-arm64.dmg` and `dist/Multisurf-x64.dmg` (ad-hoc signed) |
| `npm run dmg-background` | Re-renders the install window's background |
| `npm run screenshots` | With `npm run ui` running, captures the website's screenshot |
| `npm test` | Unit tests |
| `SMOKE_ROOT=/tmp/sm npm run test:smoke` | Runs real Paper and Fabric servers end to end: install, busy port, commands, app restart, backups while running, players, settings, world import/export/reset, plugins, the management API, game rules, Modrinth installs and a version change (about 4 minutes, needs internet; uses ports from 25700) |
| `MULTISURF_DATA=/tmp/x npm run dev` | Runs a second copy with its own data folder, beside your real one (development only) |

## What it does

- **Create:** a wizard picks the play style (Plain/Vanilla, Plugins/Paper, or Mods with Fabric, NeoForge or Forge), version and memory, then downloads Java and the server. Forge and NeoForge run their own official installers.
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

Interface: everything is drawn by the app (dropdowns, right-click menus, dialogs, number steppers, time pickers), except file pickers and the macOS menu bar. The sidebar collapses fully (⌃⌘S), ⌘F jumps to the page's search, and deleting a server needs its protection switched off and its name typed. Menu bar commands with shortcuts (⌘R start, ⌘. stop, ⇧⌘R restart, ⌘1–7 sections, ⌘, settings, ⇧⌘, app settings, ⌘N new server), right-click menus, macOS confirmation and file dialogs, notifications when a server is ready or crashes in the background, tooltips, and the window reopens where you left it.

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
- `app-settings.json`, `window.json`: app preferences and window position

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
| `src/main/tray.ts`, `app-settings.ts` | Menu bar icon, open at login, keeping the Mac awake |
| `src/main/brand.ts`, `skins.ts` | Official icons; player skins from Mojang |
| `src/main/tunnel.ts` | playit.gg: agent download, account linking, tunnels, running the agent |
| `src/main/java.ts` | Downloads Eclipse Temurin Java per major version |
| `src/main/versions.ts` | Mojang, Paper and Fabric version lists and downloads |
| `src/main/files.ts`, `http.ts` | Zip, sizes, downloads with checksums |
| `src/main/menu.ts`, `window-state.ts` | Menu bar, context menus, window position |
| `src/main/ipc.ts`, `src/preload/` | The typed bridge to the interface; inputs are validated |
| `src/renderer/src/components/` | Sidebar, server switcher, block icons, controls |
| `src/renderer/src/screens/` | One file per page, plus the wizard |

## Safety rules the code follows

- Servers stop with `stop` and get 60 seconds to save before anything harsher.
- Quitting with servers running asks first, then stops them all.
- Backups and exports of a running server switch saving off, flush to disk, copy, then switch saving back on.
- Replacing or resetting a world backs it up first and moves the old files to the Trash.
- Each server's process ID is recorded, so a server left running after a crash is found on next launch instead of started twice.
- Deleting moves things to the Trash.
- The interface has no Node access; links open only in the browser and only over https.

## Website

The landing page is plain HTML in [`site/`](site/), published to GitHub Pages by [`.github/workflows/pages.yml`](.github/workflows/pages.yml) whenever it changes. Preview it with `python3 -m http.server --directory site`.

---

Not an official Minecraft product. Not approved by or associated with Mojang or Microsoft.
