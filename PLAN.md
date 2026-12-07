# Multisurf: plan

## 1. Product

A Mac app for creating and running Minecraft Java servers. A beginner goes from nothing to a friend joining, without a terminal, a config file or router jargon.

**Target user:** someone hosting for 2–10 friends.

**Assumption:** servers run on the user's own Mac.

**Success test:** a first-time user gets a friend into their server in under 5 minutes, excluding download time.

**Out of scope:** game launcher, rented or cloud servers, online user accounts, billing, Bedrock, Windows and Linux. Other Macs can control the host with a role each (README › Remote access), but the servers still run on the host.

## 2. Principles

1. **The invite address is the hero.** It can be copied whenever the server runs.
2. **One obvious action per screen.**
3. **Plain language first**, technical name second.
4. **Every error comes with a fix.**
5. **Safe by default.** Back up before version changes, add-on installs, restores and deletes.

### Compared with the references

| Reference problem | Our answer |
|---|---|
| Multicraft: one long admin form | Grouped plain-language settings, rest under Advanced |
| Multicraft: Start, Stop and Restart look alike | One main button that changes with state |
| Multicraft: hosting-business menu items | Left out |
| Shockbyte: busy overview, unlabeled icons | Fewer cards, every action labeled |
| Shockbyte: vague error and storage warnings | Cause in plain words plus a fix button |

## 3. Screens

```
Sidebar: server list, New server, App settings
Server: Home, Console, Players, Add-ons, Backups, Settings
```

| Screen | Contents |
|---|---|
| Home | Status, start/stop, restart, invite address, online players, memory and CPU graphs, performance in words, last backup, activity feed, quick actions, problem cards |
| New server wizard | Name → play style (Plain, Plugins, Mods) → version → memory → EULA → create |
| Console | Live log, search, level filter, highlighted errors, command suggestions and history |
| Players | Online, whitelist, operators, bans; kick, ban, make operator |
| Add-ons | Installed list, Modrinth search, compatible versions only; hidden for Plain servers |
| Backups | Back up now, schedule, how many to keep, restore |
| Settings | Game, World, Performance, Network, Advanced; marks changes that need a restart |
| App settings | Servers folder, Java versions, start at login, updates |

- **Quick actions:** save world, back up now, send announcement, set time and weather.
- **Activity feed:** joins, leaves, backups, restarts and warnings.
- **Server states:** downloading, stopped, starting, running, stopping, crashed. Home covers each, plus a "no servers yet" screen.

## 4. Visual style

- shadcn/ui, OLED dark: `#000` background, `#09090b` cards, `#27272a` borders
- Inter for the interface, JetBrains Mono for the console, both bundled
- Color only for status and log level: green running, yellow warning, red error
- Hidden title bar with inset traffic lights

## 5. Architecture

Electron, Vite, React, TypeScript, Tailwind, shadcn/ui.

| Part | Responsibility |
|---|---|
| Renderer | UI only, no Node access |
| Preload | Small typed API, context isolation on |
| Process manager | Spawn servers, track state, stream logs, send commands, stop safely |
| Installer | Download server files and Java, verify checksums |
| Config store | App data as JSON; edit `server.properties` without losing unknown keys |
| Backup service | Pause saving, flush, zip the world, resume |
| Network service | Port check, local and public address, tunnel |
| Add-on service | Search, install, update and remove |

**Per server, the app stores:** ID, name, folder, type, game version, memory, port, backup schedule.

**Data sources:** Mojang version manifest (also gives the Java version needed), PaperMC downloads API, Fabric Meta API, Modrinth API.

**Rules**
- Quitting with a server running asks first, sends `stop` and waits.
- Closing the window keeps servers running, with a menu bar icon.
- Block idle sleep while a server runs, and warn that closing the lid still sleeps the Mac.
- Treat server logs and add-on descriptions as untrusted text.

## 6. Milestones

Estimates assume part-time work and are rough: 13–17 weeks in total.

### Milestone 1: Make and run a server (4–5 weeks)

- App shell, theme, sidebar
- Process manager with safe stop and leftover-process detection
- New server wizard for Plain and Plugins
- Automatic Java download
- Home with start, stop, restart and status
- Console with commands
- Early trial of a tunnel service, including its terms for use inside an app

**Done when:** on a Mac without Java, a new user creates a server, starts it, joins from the same network and stops it with the world intact.

**Status (2026-11-26):** built except the tunnel trial. The automated end-to-end test passes on a Mac without Java. Still to do: join from a real Minecraft game on another device, and the tunnel trial.

**Pulled forward (2026-11-26), after design feedback:** sidebar navigation with a server switcher; Players, Settings, World (import, export, new world), Backups (manual, automatic, restore) and Plugins/Mods (local jars, no Modrinth yet); Fabric servers; native menus, context menus, dialogs and notifications. Left in milestone 2: connection options and the reachability check, graphs, activity feed, quick actions, menu bar icon and sleep prevention. Left in milestone 3: Modrinth browsing, version upgrades, importing a server folder, signing and release.

**Milestone 2 status (2026-11-26):** built. Network page with UPnP, the reachability check and a port-forwarding guide; Overview graphs, activity and quick actions; menu bar icon; sleep prevention; complete settings with game rules through Minecraft's management API; auto-start, crash restart and daily restart. Also pulled from milestone 3: Modrinth browsing with dependencies, and version changes with a backup first. Not verified: UPnP against a real router (this network's router didn't answer), and a friend joining from outside. Still open: importing an existing server folder, signing and release.

**playit.gg tunnel (2026-11-26):** built. Uses playit's 2.0 agent and API: link through playit.gg's approval page, one Minecraft tunnel per server, agent runs only while needed. Tested against a simulated API and playit's live claim API, plus a verified agent download. Not yet tested end to end: approving a real account, the agent running, and a friend joining through the address.

### Milestone 2: Manage and invite (5–6 weeks)

- Full Home: invite address, players, graphs, activity feed, quick actions
- Players screen
- Settings screen
- Connection options: local, port forwarding guide, tunnel, with a reachability check
- Manual and scheduled backups, restore
- Crash and problem cards with fixes
- Menu bar icon and sleep prevention

**Done when:** a friend outside the home network joins, and a backup restores correctly.

### Milestone 3: Add-ons and release (4–6 weeks)

- Mods play style (Fabric)
- Add-ons screen with Modrinth
- Game version upgrade with automatic backup
- Import an existing server folder
- Signing, notarization, auto-update
- Testing with beginners, then fixes

**Done when:** the signed app installs without security warnings and passes the success test.

## 7. Testing

- Unit tests: config editing, log parsing, state changes
- Integration: create, start, stop and restore against a real server
- Manual: clean Mac, port already in use, no internet, full disk, forced quit

## 8. Risks

| Risk | Response |
|---|---|
| Friends can't connect | Trial the tunnel in milestone 1; keep manual options |
| World corruption | Safe stop and backups |
| Milestone 3 grows | Drop import or mods before delaying release |
| Download APIs change | Keep each source in its own module |
| Trademark and EULA problems | Read Mojang's usage guidelines before naming and release |

## 9. Decisions still open

1. App name
2. Free, paid or open source
3. Which tunnel service (decided by the milestone 1 trial)

**Design and features round (2026-11-26):** renamed to Multisurf, with an app icon and data folder move. Larger type, pointer cursors, custom dropdowns, menus, dialogs and steppers, a collapsible sidebar with a breadcrumb title bar, and a pixel-art night sky. Added Forge and NeoForge (tested on real 26.3 servers), Mojang skins, a message-of-the-day editor, protected deletion and ⌘F.
