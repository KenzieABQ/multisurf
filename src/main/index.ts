import { execFileSync } from 'node:child_process'
import { existsSync, renameSync, watch, type FSWatcher } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { app, BrowserWindow, dialog, nativeImage, net, Notification, protocol, shell } from 'electron'
import type { ServerStatus } from '@shared/types'
import { AppSettingsService } from './app-settings'
import { BackupService } from './backups'
import { brandIcon, imageType, isBrand } from './brand'
import { registerIpc } from './ipc'
import { JavaManager } from './java'
import { buildAppMenu } from './menu'
import { ICON_FILE, ServerManager } from './server-manager'
import { NetworkService } from './network'
import { playerSkin } from './skins'
import { memoryLimits } from './system'
import { MenuBarIcon } from './tray'
import { TunnelService } from './tunnel'
import { loadBounds, rememberBounds } from './window-state'

app.setName('Multisurf')

// Development only: a separate data folder lets a test copy run beside your real one.
const devData = process.env.MULTISURF_DATA ?? process.env.SERVER_MAKER_DATA
if (!app.isPackaged && devData) app.setPath('userData', devData)
else useDataFolder()

/**
 * The app used to be called Server Maker. Its folder moves to the new name once,
 * but only while none of its servers run, since they keep files open in it.
 */
function useDataFolder(): void {
  const appData = app.getPath('appData')
  const current = join(appData, 'Multisurf')
  const legacy = join(appData, 'Server Maker')
  app.setPath('userData', current)
  if (existsSync(current) || !existsSync(legacy)) return
  let running = false
  try {
    running = execFileSync('/bin/ps', ['-Ao', 'command']).toString().includes('-Dservermaker.id=')
  } catch {
    running = true
  }
  if (running) return app.setPath('userData', legacy)
  try {
    renameSync(legacy, current)
  } catch {
    app.setPath('userData', legacy)
  }
}

// A second copy would fight the first over the same servers.
const isFirstInstance = app.requestSingleInstanceLock()
if (!isFirstInstance) app.quit()

// multisurf:// serves server icons, official logos and player skins to the interface
// without giving it file or network access.
protocol.registerSchemesAsPrivileged([{ scheme: 'multisurf', privileges: { standard: true, secure: true, corsEnabled: true } }])

const root = app.getPath('userData')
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
const tray = new MenuBarIcon(manager, (id) => showWindow(id))
const appSettings = new AppSettingsService(manager, tray)

let mainWindow: BrowserWindow | null = null
let quitting = false

/** Brings the window back, and optionally switches it to one server. */
function showWindow(id?: string): void {
  if (!mainWindow) createWindow()
  const win = mainWindow!
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
  if (id) {
    const send = () => win.webContents.send('menu:command', `select:${id}`)
    if (win.webContents.isLoading()) win.webContents.once('did-finish-load', send)
    else send()
  }
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    ...loadBounds({ width: 1180, height: 760 }),
    minWidth: 900,
    minHeight: 600,
    show: false,
    backgroundColor: '#000000',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 18, y: 18 },
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false
    }
  })
  rememberBounds(mainWindow)
  const win = mainWindow
  const sendFullScreen = () => win.webContents.send('window:fullscreen', win.isFullScreen())
  win.on('enter-full-screen', sendFullScreen)
  win.on('leave-full-screen', sendFullScreen)
  win.webContents.on('did-finish-load', sendFullScreen)

  mainWindow.once('ready-to-show', () => mainWindow?.show())
  mainWindow.on('closed', () => (mainWindow = null))
  // Desktop apps don't pinch-zoom. This only works once a page has loaded.
  mainWindow.webContents.on('did-finish-load', () => {
    mainWindow?.webContents.setVisualZoomLevelLimits(1, 1).catch(() => {})
  })

  // During development, show interface errors in the terminal.
  if (!app.isPackaged) {
    mainWindow.webContents.on('console-message', (event) => {
      if (event.level === 'error' || event.level === 'warning') console.log(`[interface ${event.level}] ${event.message}`)
    })
  }

  // Links open in the browser, never inside the app.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url)
    return { action: 'deny' }
  })
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (url !== mainWindow?.webContents.getURL()) event.preventDefault()
  })

  if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) {
    void mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    void mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

/** Notifies when something happens to a server while the app isn't in front. */
function watchForNotifications(): void {
  const last = new Map<string, ServerStatus>()
  manager.on('update', (s) => {
    const before = last.get(s.config.id)
    last.set(s.config.id, s.state.status)
    if (before === s.state.status || mainWindow?.isFocused() || !Notification.isSupported()) return
    if (s.state.status === 'crashed') {
      new Notification({ title: `${s.config.name} stopped unexpectedly`, body: s.state.problem?.title ?? 'Open the app to see why.' }).show()
    } else if (s.state.status === 'running' && before === 'starting') {
      new Notification({ title: `${s.config.name} is ready`, body: 'Friends can join now.' }).show()
    }
  })
}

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

app.on('second-instance', () => showWindow())

// Closing the window keeps servers running. The app quits only on Cmd+Q.
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

app.on('activate', () => {
  if (!mainWindow) createWindow()
})

// Never quit with a server running: worlds save only on a proper stop.
app.on('before-quit', (event) => {
  if (quitting || !manager.hasRunning()) return
  event.preventDefault()
  const choice = dialog.showMessageBoxSync({
    type: 'question',
    message: 'Stop your servers and quit?',
    detail: 'Running servers will save their worlds and stop. This can take a few seconds.',
    buttons: ['Stop and Quit', 'Cancel'],
    defaultId: 0,
    cancelId: 1
  })
  if (choice !== 0) return
  quitting = true
  void manager
    .stopAll()
    .then(() => Promise.all([network.unmapAll(), tunnel.stopAgent()]))
    .finally(() => app.quit())
})

void app.whenReady().then(async () => {
  if (!isFirstInstance) return
  if (!app.isPackaged && process.platform === 'darwin') {
    // The installed app takes its icon from the bundle; during development, set it by hand.
    const icon = nativeImage.createFromPath(join(__dirname, '../../resources/icon.png'))
    if (!icon.isEmpty()) app.dock?.setIcon(icon)
  }
  protocol.handle('multisurf', async (request) => {
    const url = new URL(request.url)
    const id = decodeURIComponent(url.pathname.replace(/^\//, ''))
    const image = (data: Buffer | null) =>
      data && imageType(data)
        ? new Response(new Uint8Array(data), {
            headers: { 'Content-Type': imageType(data)!, 'Cache-Control': 'max-age=3600', 'Access-Control-Allow-Origin': '*' }
          })
        : new Response(null, { status: 404 })
    if (url.hostname === 'brand' && isBrand(id)) return image(await brandIcon(join(root, 'brand'), id).catch(() => null))
    if (url.hostname === 'skin') return image(await playerSkin(join(root, 'skins'), id).catch(() => null))
    if (url.hostname !== 'icon' || !/^[a-f0-9]{8}$/.test(id)) return new Response(null, { status: 404 })
    try {
      return await net.fetch(pathToFileURL(join(manager.folderOf(id), ICON_FILE)).toString())
    } catch {
      return new Response(null, { status: 404 })
    }
  })
  await manager.load()
  registerIpc({ manager, backups, network, appSettings, tunnel })
  buildAppMenu()
  watchForNotifications()
  watchPlayerFiles()
  appSettings.apply()
  createWindow()
  void tunnel.resume()
  setInterval(() => manager.tickSchedules(), 30_000)
  void manager.autoStartAll()
})
