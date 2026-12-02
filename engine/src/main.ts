// Multisurf's server engine: the server code in src/main, running as a background
// process that the Tauri app talks to over stdin/stdout (see engine/PROTOCOL.md).
// The window, menu bar icon and notifications belong to the app (src-tauri).

import { watch, type FSWatcher } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { app, shell } from 'electron'
import { emit, handlers, serve } from './host'
import { AppSettingsService } from '../../src/main/app-settings'
import { BackupService } from '../../src/main/backups'
import { brandIcon, imageType, isBrand } from '../../src/main/brand'
import { registerIpc } from '../../src/main/ipc'
import { JavaManager } from '../../src/main/java'
import { NetworkService } from '../../src/main/network'
import { ICON_FILE, ServerManager } from '../../src/main/server-manager'
import { playerSkin } from '../../src/main/skins'
import { memoryLimits } from '../../src/main/system'
import { TunnelService } from '../../src/main/tunnel'
import { trustSystemCertificates } from '../../src/main/trust'

/** Bumped when methods or events change in a way the host must know about. */
export const PROTOCOL_VERSION = 1

// stdout is the protocol. Anything the server code logs goes to stderr instead.
console.log = console.info = console.debug = (...args: unknown[]) => console.error(...args)

const root = process.env.MULTISURF_ENGINE_DATA
if (!root) {
  console.error('MULTISURF_ENGINE_DATA is not set')
  process.exit(2)
}
app.setPath('userData', root)
trustSystemCertificates()

const java = new JavaManager(join(root, 'java'), join(root, 'downloads'))
const manager = new ServerManager({
  root,
  java,
  maxMemoryMb: memoryLimits().maxMemoryMb,
  trash: (path) => shell.trashItem(path)
})
const backups = new BackupService(manager)
const network = new NetworkService(manager)
const tunnel = new TunnelService(manager, root, (url) => {
  // Only playit.gg's own approval page is opened from here.
  if (url.startsWith('https://playit.gg/claim/')) void shell.openExternal(url)
})
// The menu bar icon belongs to the app; tell it when the setting changes.
const appSettings = new AppSettingsService(manager, { setVisible: (visible) => emit('host:tray', [visible]) })

/** Commands typed in the console change these files, so the Players page follows them. */
function watchPlayerFiles(): void {
  const watchers = new Map<string, FSWatcher>()
  const sync = () => {
    for (const s of manager.list()) {
      if (watchers.has(s.config.id)) continue
      try {
        let timer: NodeJS.Timeout | undefined
        const w = watch(s.folder, (_event, file) => {
          if (!file || !/^(whitelist|ops|banned-players)\.json$/.test(String(file))) return
          clearTimeout(timer)
          timer = setTimeout(() => manager.emitData(s.config.id, 'players'), 200)
        })
        watchers.set(s.config.id, w)
      } catch {
        // Folder not there yet; the next update tries again.
      }
    }
  }
  manager.on('update', sync)
  manager.on('removed', (id) => {
    watchers.get(id)?.close()
    watchers.delete(id)
  })
  sync()
}

let shuttingDown: Promise<void> | null = null
/** Saves every world and stops every server, then releases router ports and the tunnel. */
function shutdown(): Promise<void> {
  shuttingDown ??= manager
    .stopAll()
    .then(() => Promise.all([network.unmapAll(), tunnel.stopAgent()]))
    .then(() => undefined)
  return shuttingDown
}

/** Methods the host app adds on top of the IPC channels. */
function registerHostMethods(): void {
  handlers.set('engine:hello', () => ({ protocol: PROTOCOL_VERSION, engine: 'multisurf-node', version: app.getVersion() }))
  handlers.set('engine:has-running', () => manager.hasRunning())
  handlers.set('engine:shutdown', () => shutdown())
  // What multisurf:// served in Electron: official logos, player skins and server icons, as base64.
  handlers.set('asset:get', async (kind: unknown, name: unknown) => {
    const id = String(name)
    let data: Buffer | null = null
    try {
      if (kind === 'brand' && isBrand(id)) data = await brandIcon(join(root!, 'brand'), id)
      else if (kind === 'skin') data = await playerSkin(join(root!, 'skins'), id)
      else if (kind === 'icon' && /^[a-f0-9]{8}$/.test(id)) data = await readFile(join(manager.folderOf(id), ICON_FILE))
    } catch {
      data = null
    }
    return data && imageType(data) ? { type: imageType(data), base64: data.toString('base64') } : null
  })
}

async function main(): Promise<void> {
  registerHostMethods()
  await manager.load()
  registerIpc({ manager, backups, network, appSettings, tunnel })
  watchPlayerFiles()
  appSettings.apply()
  serve(shutdown)
  emit('engine:ready', [{ protocol: PROTOCOL_VERSION }])
  void tunnel.resume()
  setInterval(() => manager.tickSchedules(), 30_000)
  void manager.autoStartAll()
}

process.on('SIGTERM', () => void shutdown().finally(() => process.exit(0)))
main().catch((err) => {
  console.error(err)
  process.exit(1)
})
