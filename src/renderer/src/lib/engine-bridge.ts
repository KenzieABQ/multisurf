// window.api for the server screens, which were written against Multisurf's Electron
// preload. Here every call goes to the server engine through Tauri
// (`engine_call` → engine/PROTOCOL.md), and engine events come back as Tauri events.
// The method → channel table matches Multisurf's src/preload/index.ts exactly.

import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import { getCurrentWindow } from '@tauri-apps/api/window'
import type { Api, AppCommand } from '@shared/types'

const call = <T>(channel: string, ...args: unknown[]): Promise<T> => invoke<T>('engine_call', { method: channel, args })

// ---------------------------------------------------------------- events

type Listener = (...args: unknown[]) => void
const subscribers = new Map<string, Set<Listener>>()
let listening = false

function subscribe<A extends unknown[]>(channel: string, cb: (...args: A) => void): () => void {
  if (!listening) {
    listening = true
    void listen<{ channel: string; args: unknown[] }>('engine-event', (e) => {
      subscribers.get(e.payload.channel)?.forEach((l) => l(...(e.payload.args ?? [])))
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
export const assetUrl = (kind: 'brand' | 'skin' | 'icon', name: string) => `multisurf://localhost/${kind}/${encodeURIComponent(name)}`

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
    showFolder: (id) => call('servers:show-folder', id),
    deleteServer: (id, options) => call('servers:delete', id, options),
    setProtected: (id, value) => call('servers:protect', id, value),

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
    openRouterPage: (id) => call('network:router', id),

    searchModrinth: (id, query, offset) => call('modrinth:search', id, query, offset),
    installModrinth: (id, project) => call('modrinth:install', id, project),

    listFiles: (id, dir) => call('files:list', id, dir),
    readTextFile: (id, path) => call('files:read', id, path),
    writeTextFile: (id, path, text, expected) => call('files:write', id, path, text, expected),
    readImageFile: (id, path) => call('files:image', id, path),
    createFile: (id, dir, name, kind) => call('files:create', id, dir, name, kind),
    renameFile: (id, path, name) => call('files:rename', id, path, name),
    duplicateFile: (id, path) => call('files:duplicate', id, path),
    trashFiles: (id, paths) => call('files:trash', id, paths),
    uploadFiles: (id, dir, sources) => call('files:upload', id, dir, sources),
    exportFiles: (id, paths) => call('files:export', id, paths),
    compressFiles: (id, paths) => call('files:compress', id, paths),
    extractZip: (id, path) => call('files:extract', id, path),
    openFile: (id, path) => call('files:open', id, path),
    revealFile: (id, path) => call('files:reveal', id, path),
    filePath: (id, path) => call('files:path', id, path),
    getAppSettings: () => call('app:settings'),
    getAppInfo: () => call('app:info'),
    showDataFolder: () => call('app:show-data'),
    setAppSettings: (patch) => call('app:settings:set', patch),
    brandIconUrl: (kind) => assetUrl('brand', kind),
    skinUrl: (player) => assetUrl('skin', player),
    chooseServerIcon: (id) => call('icon:choose', id),
    setServerIcon: (id, path) => call('icon:set', id, path),
    removeServerIcon: (id) => call('icon:remove', id),

    getPlayers: (id) => call('players:get', id),
    playerAction: (id, action) => call('players:action', id, action),

    getWorld: (id) => call('world:get', id),
    exportWorld: (id) => call('world:export', id),
    importWorld: (id, path) => call('world:import', id, path),
    resetWorld: (id, options) => call('world:reset', id, options),

    listBackups: (id) => call('backups:list', id),
    createBackup: (id) => call('backups:create', id),
    restoreBackup: (id, file) => call('backups:restore', id, file),
    deleteBackup: (id, file) => call('backups:delete', id, file),
    showBackup: (id, file) => call('backups:show', id, file),
    setBackupSchedule: (id, schedule) => call('backups:schedule', id, schedule),

    listAddons: (id) => call('addons:list', id),
    addAddons: (id, paths) => call('addons:add', id, paths),
    setAddonEnabled: (id, file, enabled) => call('addons:enable', id, file, enabled),
    removeAddon: (id, file) => call('addons:remove', id, file),
    showAddonsFolder: (id) => call('addons:show', id),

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
