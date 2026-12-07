# Engine protocol (v1)

The server engine is a separate process that the app (`src-tauri/src/engine.rs`)
starts on first use. Today it is the TypeScript server code in `src/main`, running on Node
through `engine/src`. The UI never talks to it directly: it calls `engine_call` in Tauri,
which forwards here. **Anything that speaks this protocol can replace the engine**,
including a future Rust implementation inside the app itself.

## Transport

- One JSON object per line, UTF-8, on the engine's **stdin** (from the app) and
  **stdout** (to the app). stdout carries nothing else; diagnostics go to stderr.
- Environment: `MULTISURF_ENGINE_DATA` (the data folder, required),
  `MULTISURF_VERSION`, `MULTISURF_ENGINE_PACKAGED` (`1` in the bundled app),
  `MULTISURF_LOGIN_ITEM` (`1` if open at login is on).
- When stdin closes, the engine saves and stops every server, then exits. `SIGTERM`
  does the same.

## Messages

| Direction | Shape | Meaning |
|---|---|---|
| app → engine | `{"id": n, "method": "servers:start", "args": [...]}` | Call a method |
| engine → app | `{"id": n, "result": value}` / `{"id": n, "error": "text"}` | Its reply, in any order |
| engine → app | `{"event": "servers:update", "args": [...]}` | Something changed |
| engine → app | `{"req": n, "method": "dialog:open", "args": [options]}` | The engine needs the app's UI |
| app → engine | `{"req": n, "result": value}` / `{"req": n, "error": "text"}` | Answer to that |

Errors are short sentences meant for people; the UI shows them as they are. Binary
data travels as base64 strings.

## Methods

Every argument shape and result type is in `shared/types.ts` (the `Api` interface);
the method names below are what each `Api` function sends (`src/renderer/src/lib/engine-bridge.ts`).

**Servers:** `servers:list`, `system:info`, `versions:list(kind)`, `servers:create(input)`,
`servers:start(id)`, `servers:stop(id)`, `servers:restart(id)`, `servers:command(id, text)`,
`servers:log(id)`, `servers:fix(id, action)`, `servers:show-folder(id)`,
`servers:delete(id, {keepBackup})`, `servers:protect(id, on)`, `servers:change-version(id, version)`,
`servers:quick(id, action)`, `servers:stats(id)`

**Settings:** `settings:get(id)`, `settings:save(id, patch)`, `gamerules:get(id)`,
`gamerules:set(id, key, value)`, `icon:choose(id)`, `icon:set(id, path)`, `icon:remove(id)`

**Network:** `network:get(id)`, `network:upnp(id, on)`, `network:check(id, via)`, `network:router(id)`,
`tunnel:get(id)`, `tunnel:link`, `tunnel:cancel`, `tunnel:unlink`, `tunnel:enable(id, on)`

**Players and world:** `players:get(id)`, `players:action(id, action)`, `world:get(id)`,
`world:export(id)`, `world:import(id, path?)`, `world:reset(id, options)`

**Backups and add-ons:** `backups:list|create|restore|delete|show|schedule`,
`addons:list|add|enable|remove|show`, `modrinth:search(id, query, offset)`, `modrinth:install(id, project)`

**Files:** `files:list|read|write|image|create|rename|duplicate|trash|upload|export|compress|extract|open|reveal|path`

**App:** `app:settings`, `app:settings:set(patch)`, `app:info`, `app:show-data`, `app:copy(text)`,
`app:open-external(url)`, `app:appearance(prefs)`

**Added for the app:**

| Method | Result |
|---|---|
| `engine:hello` | `{protocol, engine, version}` (used to check compatibility) |
| `engine:has-running` | `boolean` |
| `engine:shutdown` | Saves and stops all servers, releases router ports and the tunnel |
| `asset:get(kind, name)` | `{type, base64}` or `null`. `kind` is `brand` (server type logos), `skin` (player skins) or `icon` (a server's icon) |
| `servers:note(id, text, by)` | `null`. Adds a line to the server's log with `LogLine.by` set, shown in its activity feed. Used for what other Macs do |
| `transfer:upload\|chunk\|finish\|download\|read\|close` | Moves files to and from another Mac in pieces, without it naming paths on this one. See [REMOTE.md](REMOTE.md#files) |

## Events

`engine:ready [{protocol}]`, `servers:update [ServerSummary]`, `servers:removed [id]`,
`servers:log [id, LogLine[]]`, `servers:data [id, DataTopic]`, `servers:stats [id, ResourceSample]`.

The app forwards these to the webview as the Tauri event `engine-event`
(`{channel, args, target}`), and reads `servers:update` itself to know whether quitting
needs to stop servers first. `target` is null for this Mac's engine, or the id of the
paired Mac the event came from ([REMOTE.md](REMOTE.md)). With remote access on, the app
also sends each event to the connected Macs allowed to see it.

## Requests the engine makes

| Method | Options | Reply |
|---|---|---|
| `dialog:open` | Electron's `OpenDialogOptions` (`title`, `defaultPath`, `filters`, `properties`) | `{canceled, filePaths}` |
| `dialog:save` | Electron's `SaveDialogOptions` | `{canceled, filePath}` |

## Events the app acts on itself

| Event | Meaning |
|---|---|
| `host:tray [visible]` | Show or hide the menu bar icon |
| `host:login-item [on]` | Turn open at login on or off |

## Porting the engine to Rust

1. Implement the methods and events above in a Rust module, against the same
   `shared/types.ts` shapes (serde with `rename_all = "camelCase"`).
2. Route `engine_call` to it instead of the child process. The UI, the bridge and
   the event names stay the same.
3. Port by area and keep the rest on Node while you do. `EngineHost::call` can
   send each method to whichever side implements it.
4. `engine/smoke.mjs` exercises the protocol end to end and works with any engine
   that speaks it.
