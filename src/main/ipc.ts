import { mkdir } from 'node:fs/promises'
import { app, BrowserWindow, clipboard, dialog, ipcMain, nativeTheme, shell, type IpcMainInvokeEvent } from 'electron'
import type {
  AppSettings,
  BackupSchedule,
  CreateServerInput,
  FixAction,
  NewWorldOptions,
  PlayerAction,
  QuickAction,
  ServerKind,
  SettingsPatch
} from '@shared/types'
import { ALL_KINDS, isPluginKind, type AddonProvider } from '@shared/types'
import { addAddons, addonsDir, listAddons, removeAddon, setAddonEnabled } from './addons'
import type { AppSettingsService } from './app-settings'
import type { BackupService } from './backups'
import { FileService, serverRoots } from './file-manager'
import { gameRoots, isGameScope } from './game-files'
import { getGameRules, setGameRule } from './gamerules'
import { setDownloadSource } from './mirrors'
import { installModrinth, searchModrinth } from './modrinth'
import { addonProject, installAddon, providersFor, searchAddons } from './addon-providers'
import type { NetworkService } from './network'
import type { TunnelService } from './tunnel'
import { Transfers } from './transfers'
import { getPlayers, playerAction } from './players'
import type { ServerManager } from './server-manager'
import { getSettings, removeServerIcon, saveSettings, setServerIcon } from './settings'
import { systemInfo } from './system'
import { listVersions } from './versions'
import { exportWorld, getWorld, importWorld, levelName, resetWorld, worldFolders } from './world'

export interface Services {
  manager: ServerManager
  backups: BackupService
  network: NetworkService
  appSettings: AppSettingsService
  tunnel: TunnelService
}

/** Every channel the interface can call. Inputs are checked because they cross a trust boundary. */
export function registerIpc({ manager, backups, network, appSettings, tunnel }: Services): void {
  const handle = (channel: string, fn: (win: BrowserWindow | null, ...args: unknown[]) => unknown) =>
    ipcMain.handle(channel, (event: IpcMainInvokeEvent, ...args) => fn(BrowserWindow.fromWebContents(event.sender), ...args))

  const id = (v: unknown) => {
    const s = str(v)
    manager.configOf(s) // Throws for unknown servers.
    return s
  }

  // Servers
  handle('servers:list', () => manager.list())
  handle('system:info', () => systemInfo())
  handle('versions:list', async (_w, kind) => {
    const k = parseKind(kind)
    try {
      return await listVersions(k)
    } catch (err) {
      // Offline: offer the versions there are saved server files for.
      const saved = await manager.kits.versions(k)
      if (saved.length) return saved
      throw err
    }
  })
  handle('servers:create', (_w, input) => manager.create(parseCreateInput(input)))
  handle('servers:start', (_w, sid) => manager.start(id(sid)))
  handle('servers:stop', (_w, sid) => manager.stop(id(sid)))
  handle('servers:restart', (_w, sid) => manager.restart(id(sid)))
  handle('servers:cancel-install', (_w, sid) => manager.cancelInstall(id(sid)))
  handle('servers:command', (_w, sid, command) => manager.sendCommand(id(sid), str(command)))
  handle('servers:log', (_w, sid) => manager.getLog(id(sid)))
  handle('servers:fix', (_w, sid, action) => manager.applyFix(id(sid), parseFix(action)))
  handle('servers:show-folder', (_w, sid) => shell.openPath(manager.folderOf(id(sid))))
  handle('servers:delete', async (_w, sid, options) => {
    const serverId = id(sid)
    if (manager.configOf(serverId).protected) throw new Error('Turn off deletion protection first.')
    manager.assertStopped(serverId, 'delete it')
    const keepBackup = (options as { keepBackup?: unknown } | undefined)?.keepBackup !== false
    // Backups live outside the server folder, so this one survives the deletion.
    if (keepBackup && (await worldFolders(manager, serverId)).length) await backups.create(serverId, 'before-delete')
    await manager.remove(serverId)
  })
  handle('servers:protect', (_w, sid, value) => manager.updateConfig(id(sid), { protected: value === true }))

  // Settings
  handle('settings:get', (_w, sid) => getSettings(manager, id(sid)))
  handle('settings:save', (_w, sid, patch) => saveSettings(manager, id(sid), parseSettingsPatch(patch)))
  handle('icon:choose', async (win, sid) => {
    const path = await pickFile(win, { title: 'Choose a server icon', filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'heic'] }] })
    if (!path) return false
    await setServerIcon(manager, id(sid), path)
    return true
  })
  handle('icon:set', (_w, sid, path) => setServerIcon(manager, id(sid), str(path)))
  handle('gamerules:get', (_w, sid) => getGameRules(manager, id(sid)))
  handle('gamerules:set', (_w, sid, key, value) => {
    if (typeof value !== 'boolean' && typeof value !== 'number') throw new Error('Invalid value.')
    return setGameRule(manager, id(sid), str(key), value)
  })
  handle('servers:change-version', async (_w, sid, version) => {
    const serverId = id(sid)
    manager.assertStopped(serverId, 'change its version')
    if ((await worldFolders(manager, serverId)).length) await backups.create(serverId, 'before-update')
    await manager.changeVersion(serverId, str(version))
  })
  handle('servers:quick', (_w, sid, action) => manager.quickAction(id(sid), parseQuick(action)))
  handle('servers:stats', (_w, sid) => manager.statsOf(id(sid)))

  // Network
  handle('network:get', (_w, sid) => network.info(id(sid)))
  handle('network:upnp', (_w, sid, enabled) => network.setUpnp(id(sid), enabled === true))
  handle('network:check', (_w, sid, via) => network.check(id(sid), via === 'tunnel' ? 'tunnel' : 'direct'))

  // playit.gg tunnel
  handle('tunnel:get', (_w, sid) => tunnel.status(id(sid)))
  handle('tunnel:link', () => tunnel.startLink())
  handle('tunnel:cancel', () => tunnel.cancelLink())
  handle('tunnel:unlink', () => tunnel.unlink())
  handle('tunnel:enable', (_w, sid, enabled) => tunnel.setEnabled(id(sid), enabled === true))
  handle('network:router', async (_w, sid) => {
    id(sid)
    const gateway = await network.openRouter()
    if (!gateway) throw new Error('Couldn’t find your router’s address.')
    // Router pages are plain http on the local network, so only private addresses are allowed.
    if (!/^(10|192\.168|172\.(1[6-9]|2\d|3[01]))\./.test(gateway)) throw new Error('Your router’s address isn’t a local one.')
    await shell.openExternal(`http://${gateway}/`)
  })

  // Modrinth
  handle('modrinth:search', (_w, sid, query, offset) => searchModrinth(manager, id(sid), str(query), Number(offset) || 0))
  handle('modrinth:install', (_w, sid, project) => installModrinth(manager, id(sid), str(project)))
  const provider = (v: unknown): AddonProvider => {
    if (v !== 'modrinth' && v !== 'curseforge' && v !== 'hangar' && v !== 'spigot') throw new Error('Unknown catalog.')
    return v
  }
  handle('addons:providers', (_w, sid) => providersFor(manager.configOf(id(sid)).kind))
  handle('addons:search', (_w, sid, from, query, offset) => searchAddons(manager, id(sid), provider(from), str(query), Number(offset) || 0))
  handle('addons:install', (_w, sid, from, project) => installAddon(manager, id(sid), provider(from), str(project)))
  handle('addons:project', (_w, sid, from, project) => addonProject(manager, id(sid), provider(from), str(project)))

  // Appearance: native parts follow the app's scheme; zoom sets the interface size.
  handle('app:appearance', (win, prefs) => {
    const o = obj(prefs)
    const theme = o.theme === 'light' || o.theme === 'dark' ? o.theme : 'system'
    nativeTheme.themeSource = theme
    const zoom = Math.min(1.3, Math.max(0.8, Number(o.zoom) || 1))
    if (win) {
      win.webContents.setZoomFactor(zoom)
      win.setBackgroundColor(nativeTheme.shouldUseDarkColors ? '#000000' : '#fbfbfc')
    }
  })

  // App settings
  handle('app:settings', () => appSettings.get())
  handle('app:info', () => ({ version: app.getVersion(), electron: process.versions.electron, arch: process.arch, dataDir: app.getPath('userData') }))
  handle('app:show-data', async () => {
    await shell.openPath(app.getPath('userData'))
  })
  handle('app:settings:set', (_w, patch) => appSettings.set(obj(patch) as Partial<AppSettings>))
  handle('downloads:source', (_w, value) => setDownloadSource(value))
  handle('icon:remove', (_w, sid) => removeServerIcon(manager, id(sid)))

  // Players
  handle('players:get', (_w, sid) => getPlayers(manager, id(sid)))
  handle('players:action', (_w, sid, action) => playerAction(manager, id(sid), parsePlayerAction(action)))

  // World
  handle('world:get', (_w, sid) => getWorld(manager, id(sid)))
  handle('world:export', async (win, sid) => {
    const serverId = id(sid)
    const name = `${manager.configOf(serverId).name} ${await levelName(manager, serverId)}.zip`.replace(/[/:\\]/g, '-')
    const options = { title: 'Export world', defaultPath: name, filters: [{ name: 'Zip archive', extensions: ['zip'] }] }
    const result = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
    if (result.canceled || !result.filePath) return false
    await exportWorld(manager, serverId, result.filePath)
    shell.showItemInFolder(result.filePath)
    return true
  })
  handle('world:import', async (win, sid, path) => {
    const source =
      path == null
        ? await pickFile(win, {
            title: 'Choose a world folder or .zip file',
            properties: ['openFile', 'openDirectory'],
            filters: [{ name: 'Worlds', extensions: ['zip'] }]
          })
        : str(path)
    if (!source) return false
    await importWorld(manager, backups, id(sid), source)
    return true
  })
  handle('world:reset', (_w, sid, options) => resetWorld(manager, backups, id(sid), parseWorldOptions(options)))

  // Backups
  handle('backups:list', (_w, sid) => backups.list(id(sid)))
  handle('backups:create', async (_w, sid) => void (await backups.create(id(sid), 'manual')))
  handle('backups:restore', (_w, sid, file) => backups.restore(id(sid), str(file)))
  handle('backups:delete', (_w, sid, file) => backups.remove(id(sid), str(file)))
  handle('backups:show', (_w, sid, file) => shell.showItemInFolder(backups.pathOf(id(sid), str(file))))
  handle('backups:schedule', (_w, sid, schedule) => backups.setSchedule(id(sid), parseSchedule(schedule)))

  // Add-ons
  handle('addons:list', (_w, sid) => listAddons(manager, id(sid)))
  handle('addons:add', async (win, sid, paths) => {
    const serverId = id(sid)
    let files = Array.isArray(paths) ? paths.map(str) : null
    if (!files) {
      const options = {
        title: isPluginKind(manager.configOf(serverId).kind) ? 'Add plugins' : 'Add mods',
        properties: ['openFile', 'multiSelections'] as ('openFile' | 'multiSelections')[],
        filters: [{ name: 'Java archives', extensions: ['jar'] }]
      }
      const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
      if (result.canceled) return 0
      files = result.filePaths
    }
    return addAddons(manager, serverId, files)
  })
  handle('addons:enable', (_w, sid, file, enabled) => setAddonEnabled(manager, id(sid), str(file), enabled === true))
  handle('addons:remove', (_w, sid, file) => removeAddon(manager, id(sid), str(file)))
  handle('addons:show', async (_w, sid) => {
    const dir = addonsDir(manager, id(sid))
    await mkdir(dir, { recursive: true })
    return shell.openPath(dir)
  })

  // Files inside a server's folder, or a game folder on the Play side. FileService
  // keeps every path inside its folder.
  const serverFiles = new FileService(serverRoots(manager))
  const gameFiles = new FileService(gameRoots(manager.opts.root))
  const inScope = <T>(scope: unknown, fn: (files: FileService, at: string) => T): T =>
    isGameScope(scope) ? fn(gameFiles, scope) : fn(serverFiles, id(scope))
  const paths = (v: unknown) => {
    if (!Array.isArray(v) || v.length > 5000) throw new Error('Invalid request.')
    return v.map(str)
  }
  const text = (v: unknown) => {
    if (typeof v !== 'string' || v.length > 8 * 1024 * 1024) throw new Error('That file is too big to save here.')
    return v
  }
  handle('files:list', (_w, sid, dir) => inScope(sid, (f, at) => f.list(at, str(dir))))
  handle('files:read', (_w, sid, path) => inScope(sid, (f, at) => f.read(at, str(path))))
  handle('files:write', (_w, sid, path, body, expected) => inScope(sid, (f, at) => f.write(at, str(path), text(body), typeof expected === 'number' ? expected : undefined)))
  handle('files:image', (_w, sid, path) => inScope(sid, (f, at) => f.readImage(at, str(path))))
  handle('files:create', (_w, sid, dir, name, kind) => inScope(sid, (f, at) => f.create(at, str(dir), str(name), kind === 'folder' ? 'folder' : 'file')))
  handle('files:rename', (_w, sid, path, name) => inScope(sid, (f, at) => f.rename(at, str(path), str(name))))
  handle('files:duplicate', (_w, sid, path) => inScope(sid, (f, at) => f.duplicate(at, str(path))))
  handle('files:trash', (_w, sid, list) => inScope(sid, (f, at) => f.trash(at, paths(list))))
  handle('files:upload', (win, sid, dir, sources) => inScope(sid, (f, at) => f.upload(win, at, str(dir), sources == null ? undefined : paths(sources))))
  handle('files:export', (win, sid, list) => inScope(sid, (f, at) => f.export(win, at, paths(list))))
  handle('files:compress', (_w, sid, list) => inScope(sid, (f, at) => f.compress(at, paths(list))))
  handle('files:extract', (_w, sid, path) => inScope(sid, (f, at) => f.extract(at, str(path))))
  handle('files:open', (_w, sid, path) => inScope(sid, (f, at) => f.open(at, str(path))))
  handle('files:reveal', (_w, sid, path) => inScope(sid, (f, at) => f.reveal(at, str(path))))
  handle('files:path', (_w, sid, path) => inScope(sid, (f, at) => f.absolute(at, str(path))))

  // Another Mac controlling this one (src-tauri/src/remote): files in pieces, and a
  // note in the activity feed for what it did. The app checks the device's role first.
  const transfers = new Transfers(manager, backups, serverFiles)
  handle('transfer:upload', (_w, sid, options) => transfers.beginUpload(id(sid), options))
  handle('transfer:chunk', (_w, token, offset, data) => transfers.chunk(str(token), offset, data))
  handle('transfer:finish', (_w, token) => transfers.finish(str(token)))
  handle('transfer:download', (_w, sid, options) => transfers.beginDownload(id(sid), options))
  handle('transfer:read', (_w, token, offset, length) => transfers.read(str(token), offset, length))
  handle('transfer:close', (_w, token) => transfers.close(str(token)))
  handle('servers:note', (_w, sid, text, by) => manager.note(id(sid), str(text), str(by)))

  // Native helpers
  handle('app:copy', (_w, text) => clipboard.writeText(str(text)))
  handle('app:open-external', (_w, url) => {
    const parsed = new URL(str(url))
    if (parsed.protocol !== 'https:') throw new Error('Only https links can be opened.')
    return shell.openExternal(parsed.toString())
  })

  const broadcast = (channel: string, ...args: unknown[]) => {
    for (const win of BrowserWindow.getAllWindows()) win.webContents.send(channel, ...args)
  }
  manager.on('update', (summary) => broadcast('servers:update', summary))
  manager.on('removed', (sid) => broadcast('servers:removed', sid))
  manager.on('log', (sid, lines) => broadcast('servers:log', sid, lines))
  manager.on('data', (sid, topic) => broadcast('servers:data', sid, topic))
  manager.on('stats', (sid, sample) => broadcast('servers:stats', sid, sample))
}

async function pickFile(win: BrowserWindow | null, options: Electron.OpenDialogOptions): Promise<string | null> {
  const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
  return result.canceled ? null : (result.filePaths[0] ?? null)
}

// ------------------------------------------------------------------ parsing

function str(v: unknown): string {
  if (typeof v !== 'string' || v.length > 10_000) throw new Error('Invalid request.')
  return v
}

function obj(v: unknown): Record<string, unknown> {
  if (!v || typeof v !== 'object') throw new Error('Invalid request.')
  return v as Record<string, unknown>
}

const KINDS: readonly ServerKind[] = ALL_KINDS

function parseKind(v: unknown): ServerKind {
  if (!KINDS.includes(v as ServerKind)) throw new Error('Unknown server type.')
  return v as ServerKind
}

function parseCreateInput(v: unknown): CreateServerInput {
  const o = obj(v)
  if (typeof o.memoryMb !== 'number' || !Number.isFinite(o.memoryMb)) throw new Error('Invalid memory amount.')
  return {
    name: str(o.name),
    kind: parseKind(o.kind),
    version: str(o.version),
    memoryMb: o.memoryMb,
    eulaAccepted: o.eulaAccepted === true,
    startWhenReady: o.startWhenReady === true
  }
}

function parseFix(v: unknown): FixAction {
  const o = obj(v)
  switch (o.type) {
    case 'change-port':
      if (!Number.isInteger(o.port) || (o.port as number) < 1024 || (o.port as number) > 65535) throw new Error('Invalid port.')
      return { type: 'change-port', port: o.port as number }
    case 'set-memory':
      if (!Number.isInteger(o.memoryMb)) throw new Error('Invalid memory amount.')
      return { type: 'set-memory', memoryMb: o.memoryMb as number }
    case 'reinstall-java':
    case 'accept-eula':
    case 'retry-install':
    case 'open-console':
      return { type: o.type }
    default:
      throw new Error('Unknown fix.')
  }
}

function parseSettingsPatch(v: unknown): SettingsPatch {
  const o = obj(v)
  const patch: SettingsPatch = {}
  if (o.name !== undefined) patch.name = str(o.name)
  if (o.memoryMb !== undefined) {
    if (typeof o.memoryMb !== 'number' || !Number.isFinite(o.memoryMb)) throw new Error('Invalid memory amount.')
    patch.memoryMb = o.memoryMb
  }
  if (o.properties !== undefined) {
    const props = obj(o.properties)
    patch.properties = Object.fromEntries(Object.entries(props).map(([k, val]) => [str(k), str(val)]))
  }
  return patch
}

function parseQuick(v: unknown): QuickAction {
  const o = obj(v)
  switch (o.type) {
    case 'save':
      return { type: 'save' }
    case 'announce':
      return { type: 'announce', message: str(o.message) }
    case 'time':
      return { type: 'time', value: o.value === 'night' ? 'night' : 'day' }
    case 'weather':
      return { type: 'weather', value: o.value === 'rain' ? 'rain' : 'clear' }
    default:
      throw new Error('Unknown action.')
  }
}

function parsePlayerAction(v: unknown): PlayerAction {
  const o = obj(v)
  if (o.type === 'whitelist') return { type: 'whitelist', enabled: o.enabled === true }
  const types = ['allow', 'disallow', 'op', 'deop', 'ban', 'unban', 'kick'] as const
  const type = types.find((t) => t === o.type)
  if (!type) throw new Error('Unknown player action.')
  return { type, name: str(o.name) }
}

function parseWorldOptions(v: unknown): NewWorldOptions {
  const o = obj(v)
  return { seed: str(o.seed ?? ''), levelType: str(o.levelType ?? 'minecraft:normal') }
}

function parseSchedule(v: unknown): BackupSchedule {
  const o = obj(v)
  const everyHours = Number(o.everyHours) as BackupSchedule['everyHours']
  const keep = Number(o.keep)
  if (!Number.isFinite(keep)) throw new Error('Invalid number of backups.')
  return { everyHours, keep }
}


