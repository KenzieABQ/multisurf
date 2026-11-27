import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron'
import type { Api, AppCommand, DataTopic, LogLine, ResourceSample, ServerSummary } from '@shared/types'

// The only door between the interface and the Mac. Keep it small.

function subscribe<A extends unknown[]>(channel: string, cb: (...args: A) => void): () => void {
  const listener = (_event: IpcRendererEvent, ...args: unknown[]) => cb(...(args as A))
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

const call = (channel: string, ...args: unknown[]) => ipcRenderer.invoke(channel, ...args)

const api: Api = {
  listServers: () => call('servers:list'),
  getSystemInfo: () => call('system:info'),
  listVersions: (kind) => call('versions:list', kind),
  createServer: (input) => call('servers:create', input),
  startServer: (id) => call('servers:start', id),
  stopServer: (id) => call('servers:stop', id),
  restartServer: (id) => call('servers:restart', id),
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
  brandIconUrl: (kind) => `multisurf://brand/${kind}`,
  skinUrl: (player) => `multisurf://skin/${encodeURIComponent(player)}`,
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

  copyText: (text) => call('app:copy', text),
  openExternal: (url) => call('app:open-external', url),
  // Files dropped on the window carry their path only through this helper.
  pathForFile: (file) => webUtils.getPathForFile(file),

  onServerUpdate: (cb) => subscribe<[ServerSummary]>('servers:update', cb),
  onServerRemoved: (cb) => subscribe<[string]>('servers:removed', cb),
  onLog: (cb) => subscribe<[string, LogLine[]]>('servers:log', cb),
  onDataChanged: (cb) => subscribe<[string, DataTopic]>('servers:data', cb),
  onMenuCommand: (cb) => subscribe<[AppCommand]>('menu:command', cb),
  onStats: (cb) => subscribe<[string, ResourceSample]>('servers:stats', cb),
  onFullScreenChange: (cb) => subscribe<[boolean]>('window:fullscreen', cb),
  applyAppearance: (prefs) => call('app:appearance', prefs)
}

contextBridge.exposeInMainWorld('api', api)
