// window.api for the server screens, which were written against Multisurf's Electron
// preload. Here every call goes to the server engine through Tauri
// (`engine_call` → engine/PROTOCOL.md), and engine events come back as Tauri events.
// The method → channel table matches Multisurf's src/preload/index.ts exactly.
//
// The Servers side can show another Mac's servers (lib/remote.ts): calls then go to
// that Mac, and only its events come through. Files move with remote_upload and
// remote_download, with pickers and save panels on this Mac.

import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { open } from '@tauri-apps/plugin-dialog'
import type { Api, AppCommand } from '@shared/types'
import { getTarget, remote } from './remote'
import { bundledBrand } from './brand'

/** Settings and accounts that belong to this Mac, whichever Mac the Servers side shows. */
const LOCAL = new Set(['app:settings', 'app:settings:set', 'app:info', 'app:show-data', 'app:copy', 'app:open-external', 'app:appearance', 'downloads:source', 'tunnel:link', 'tunnel:cancel', 'tunnel:unlink'])
/** The Play side's game folders (src/main/game-files.ts) are always this Mac's. */
const isGameScope = (v: unknown) => typeof v === 'string' && v.startsWith('game:')

const targetFor = (channel: string, args: unknown[]) => (LOCAL.has(channel) || isGameScope(args[0]) ? null : getTarget())
const call = <T>(channel: string, ...args: unknown[]): Promise<T> => {
  // A missing argument would arrive as null (JSON has no undefined), which the engine
  // reads as a value it then refuses with "Invalid request.". Leave it out instead.
  while (args.length && args[args.length - 1] === undefined) args.pop()
  return invoke<T>('engine_call', { method: channel, args, target: targetFor(channel, args) })
}

const HOST_ONLY = 'That only works on the host Mac.'
/** Runs `remoteFn` when another Mac's server is showing (and the scope isn't a game folder). */
function either<A extends unknown[], R>(local: (...a: A) => Promise<R>, remoteFn: (target: string, ...a: NoInfer<A>) => Promise<NoInfer<R>>) {
  return (...a: A): Promise<R> => {
    const t = getTarget()
    return t && !isGameScope(a[0]) ? remoteFn(t, ...a) : local(...a)
  }
}
const hostOnly = () => Promise.reject(new Error(HOST_ONLY))

async function pick(options: { title: string; extensions?: string[]; multiple?: boolean; directory?: boolean }): Promise<string[]> {
  const picked = await open({
    title: options.title,
    multiple: options.multiple ?? false,
    directory: options.directory ?? false,
    filters: options.extensions ? [{ name: options.title, extensions: options.extensions }] : undefined
  })
  return picked === null ? [] : Array.isArray(picked) ? picked : [picked]
}

// ---------------------------------------------------------------- events

type Listener = (...args: unknown[]) => void
const subscribers = new Map<string, Set<Listener>>()
let listening = false

function subscribe<A extends unknown[]>(channel: string, cb: (...args: A) => void): () => void {
  if (!listening) {
    listening = true
    void listen<{ channel: string; args: unknown[]; target: string | null }>('engine-event', (e) => {
      const args = e.payload.args ?? []
      // Only the showing Mac's events, plus the Play side's own game folders.
      if ((e.payload.target ?? null) !== getTarget() && !(e.payload.target === null && isGameScope(args[0]))) return
      subscribers.get(e.payload.channel)?.forEach((l) => l(...args))
    })
  }
  if (!subscribers.has(channel)) subscribers.set(channel, new Set())
  subscribers.get(channel)!.add(cb as Listener)
  return () => subscribers.get(channel)?.delete(cb as Listener)
}

// Menu commands come from the app's own shortcuts rather than a native menu.
const menuListeners = new Set<(c: AppCommand) => void>()
export function dispatchMenuCommand(command: AppCommand): void {
  menuListeners.forEach((l) => l(command))
}

/** Engine-served images. On macOS Tauri's custom schemes take the form scheme://localhost/path. */
export const assetUrl = (kind: 'brand' | 'skin' | 'icon', name: string) => {
  const t = kind === 'icon' ? getTarget() : null
  return t ? `multisurf://localhost/remote/${t}/icon/${encodeURIComponent(name)}` : `multisurf://localhost/${kind}/${encodeURIComponent(name)}`
}

/** Events about the connection to another Mac itself (remote/client.rs). */
export const onRemoteEvent = (channel: 'remote:connected' | 'remote:access', cb: () => void) => subscribe(channel, cb)

// ---------------------------------------------------------------- the api

export function installEngineBridge(): void {
  const api: Api = {
    listServers: () => call('servers:list'),
    getSystemInfo: () => call('system:info'),
    listVersions: (kind) => call('versions:list', kind),
    createServer: (input) => call('servers:create', input),
    startServer: (id) => call('servers:start', id),
    stopServer: (id) => call('servers:stop', id),
    restartServer: (id) => call('servers:restart', id),
    cancelInstall: (id) => call('servers:cancel-install', id),
    sendCommand: (id, command) => call('servers:command', id, command),
    getLog: (id) => call('servers:log', id),
    applyFix: (id, action) => call('servers:fix', id, action),
    showFolder: either((id) => call('servers:show-folder', id), hostOnly),
    deleteServer: either((id, options) => call('servers:delete', id, options), () => Promise.reject(new Error('Only the host Mac can delete its servers.'))),
    setProtected: either((id, value) => call('servers:protect', id, value), hostOnly),

    getSettings: (id) => call('settings:get', id),
    saveSettings: (id, patch) => call('settings:save', id, patch),
    getGameRules: (id) => call('gamerules:get', id),
    setGameRule: (id, key, value) => call('gamerules:set', id, key, value),
    changeVersion: (id, version) => call('servers:change-version', id, version),
    quickAction: (id, action) => call('servers:quick', id, action),
    getStats: (id) => call('servers:stats', id),

    getNetwork: (id) => call('network:get', id),
    setUpnp: (id, enabled) => call('network:upnp', id, enabled),
    checkReachability: (id, via) => call('network:check', id, via),
    getTunnel: (id) => call('tunnel:get', id),
    linkTunnel: () => call('tunnel:link'),
    cancelTunnelLink: () => call('tunnel:cancel'),
    unlinkTunnel: () => call('tunnel:unlink'),
    setTunnelEnabled: (id, enabled) => call('tunnel:enable', id, enabled),
    openRouterPage: either((id) => call('network:router', id), hostOnly),

    searchModrinth: (id, query, offset) => call('modrinth:search', id, query, offset),
    installModrinth: (id, project) => call('modrinth:install', id, project),
    addonProviders: (id) => call('addons:providers', id),
    searchAddons: (id, provider, query, offset) => call('addons:search', id, provider, query, offset),
    installAddon: (id, provider, project) => call('addons:install', id, provider, project),
    addonProject: (id, provider, project) => call('addons:project', id, provider, project),

    listFiles: (id, dir) => call('files:list', id, dir),
    readTextFile: (id, path) => call('files:read', id, path),
    writeTextFile: (id, path, text, expected) => call('files:write', id, path, text, expected),
    readImageFile: (id, path) => call('files:image', id, path),
    createFile: (id, dir, name, kind) => call('files:create', id, dir, name, kind),
    renameFile: (id, path, name) => call('files:rename', id, path, name),
    duplicateFile: (id, path) => call('files:duplicate', id, path),
    trashFiles: (id, paths) => call('files:trash', id, paths),
    uploadFiles: either(
      (id, dir, sources) => call('files:upload', id, dir, sources),
      async (t, id, dir, sources) => {
        const paths = sources?.length ? sources : await pick({ title: 'Add files', multiple: true })
        return paths.length ? remote.upload(t, id, 'files', paths, dir) : 0
      }
    ),
    exportFiles: either(
      (id, paths) => call('files:export', id, paths),
      (t, id, paths) => remote.download(t, id, 'files', { paths })
    ),
    compressFiles: (id, paths) => call('files:compress', id, paths),
    extractZip: (id, path) => call('files:extract', id, path),
    openFile: either((id, path) => call('files:open', id, path), hostOnly),
    revealFile: either((id, path) => call('files:reveal', id, path), hostOnly),
    filePath: either((id, path) => call('files:path', id, path), hostOnly),
    getAppSettings: () => call('app:settings'),
    getAppInfo: () => call('app:info'),
    showDataFolder: () => call('app:show-data'),
    setAppSettings: (patch) => call('app:settings:set', patch),
    brandIconUrl: (kind) => bundledBrand(kind) ?? assetUrl('brand', kind),
    skinUrl: (player) => assetUrl('skin', player),
    chooseServerIcon: either(
      (id) => call('icon:choose', id),
      async (t, id) => {
        const [path] = await pick({ title: 'Choose a server icon', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'heic'] })
        if (!path) return false
        await remote.upload(t, id, 'icon', [path])
        return true
      }
    ),
    setServerIcon: either(
      (id, path) => call('icon:set', id, path),
      async (t, id, path) => void (await remote.upload(t, id, 'icon', [path]))
    ),
    removeServerIcon: (id) => call('icon:remove', id),

    getPlayers: (id) => call('players:get', id),
    playerAction: (id, action) => call('players:action', id, action),

    getWorld: (id) => call('world:get', id),
    exportWorld: either(
      (id) => call('world:export', id),
      (t, id) => remote.download(t, id, 'world')
    ),
    importWorld: either(
      (id, path) => call('world:import', id, path),
      async (t, id, path) => {
        // Saved worlds are folders; a .zip can be dropped on the page instead.
        const paths = path ? [path] : await pick({ title: 'Choose a world folder', directory: true })
        return paths.length ? (await remote.upload(t, id, 'world', paths.slice(0, 1))) > 0 : false
      }
    ),
    resetWorld: (id, options) => call('world:reset', id, options),

    listBackups: (id) => call('backups:list', id),
    createBackup: (id) => call('backups:create', id),
    restoreBackup: (id, file) => call('backups:restore', id, file),
    deleteBackup: (id, file) => call('backups:delete', id, file),
    // Remotely, "show" saves a copy here.
    showBackup: either(
      (id, file) => call('backups:show', id, file),
      async (t, id, file) => void (await remote.download(t, id, 'backup', { file }))
    ),
    setBackupSchedule: (id, schedule) => call('backups:schedule', id, schedule),

    listAddons: (id) => call('addons:list', id),
    addAddons: either(
      (id, paths) => call('addons:add', id, paths),
      async (t, id, paths) => {
        const files = paths?.length ? paths : await pick({ title: 'Add mods or plugins', extensions: ['jar'], multiple: true })
        return files.length ? remote.upload(t, id, 'addons', files) : 0
      }
    ),
    setAddonEnabled: (id, file, enabled) => call('addons:enable', id, file, enabled),
    removeAddon: (id, file) => call('addons:remove', id, file),
    showAddonsFolder: either((id) => call('addons:show', id), hostOnly),

    copyText: async (text) => {
      // The webview's clipboard first; the engine's pbcopy if that's refused.
      await navigator.clipboard.writeText(text).catch(() => call('app:copy', text))
    },
    openExternal: (url) => call('app:open-external', url),
    // Dropped files arrive as paths through Tauri's drag-and-drop events (see useFileDrop).
    pathForFile: () => '',

    onServerUpdate: (cb) => subscribe('servers:update', cb),
    onServerRemoved: (cb) => subscribe('servers:removed', cb),
    onLog: (cb) => subscribe('servers:log', cb),
    onDataChanged: (cb) => subscribe('servers:data', cb),
    onStats: (cb) => subscribe('servers:stats', cb),
    onMenuCommand: (cb) => {
      menuListeners.add(cb)
      return () => menuListeners.delete(cb)
    },
    onFullScreenChange: (cb) => {
      const win = getCurrentWindow()
      const check = () => void win.isFullscreen().then(cb)
      check()
      const un = win.onResized(check)
      return () => void un.then((f) => f())
    },
    applyAppearance: async ({ zoom }) => {
      await getCurrentWebview().setZoom(Math.min(1.3, Math.max(0.8, zoom || 1)))
    }
  }
  window.api = api
}
