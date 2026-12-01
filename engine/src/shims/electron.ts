// A stand-in for the parts of Electron that the server code in src/main uses, so it
// runs as a plain Node process under the Tauri app. Window things become
// protocol messages; the rest is done with macOS's own command-line tools.

import { execFile, execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { emit, handlers, hostRequest } from '../host'

const run = (file: string, args: string[]) =>
  new Promise<string>((resolve, reject) =>
    execFile(file, args, (err, stdout, stderr) => (err ? reject(new Error(stderr.trim() || err.message)) : resolve(stdout)))
  )

// ------------------------------------------------------------------- types

export interface FileFilter {
  name: string
  extensions: string[]
}

export interface OpenDialogOptions {
  title?: string
  defaultPath?: string
  buttonLabel?: string
  filters?: FileFilter[]
  properties?: ('openFile' | 'openDirectory' | 'multiSelections' | 'createDirectory' | 'showHiddenFiles')[]
}

export interface SaveDialogOptions {
  title?: string
  defaultPath?: string
  buttonLabel?: string
  filters?: FileFilter[]
}

export interface OpenDialogReturnValue {
  canceled: boolean
  filePaths: string[]
}

export interface SaveDialogReturnValue {
  canceled: boolean
  filePath?: string
}

export interface MenuItemConstructorOptions {
  label?: string
}

export interface Rectangle {
  x: number
  y: number
  width: number
  height: number
}

// ------------------------------------------------------------------- app

const paths: Record<string, string> = {}

export const app = {
  isPackaged: process.env.MULTISURF_ENGINE_PACKAGED === '1',
  getPath: (name: string) => {
    const p = paths[name]
    if (!p) throw new Error(`No path set for ${name}`)
    return p
  },
  setPath: (name: string, value: string) => {
    paths[name] = value
  },
  getVersion: () => process.env.MULTISURF_VERSION ?? '0.0.0',
  // Open at login is the app's (a LaunchAgent): it says the current state at start and
  // carries out changes, which arrive here as the host:login-item event.
  getLoginItemSettings: () => ({ openAtLogin }),
  setLoginItemSettings: (settings: { openAtLogin: boolean }) => {
    if (settings.openAtLogin === openAtLogin) return
    openAtLogin = settings.openAtLogin
    emit('host:login-item', [openAtLogin])
  }
}

let openAtLogin = process.env.MULTISURF_LOGIN_ITEM === '1'

// ------------------------------------------------------- keeping the Mac awake

let caffeinate: ChildProcess | null = null
export const powerSaveBlocker = {
  /** `caffeinate -i` keeps the Mac from idle-sleeping while it lives, and dies with this process. */
  start: (_type: string): number => {
    if (!caffeinate) caffeinate = spawn('/usr/bin/caffeinate', ['-i', '-w', String(process.pid)], { stdio: 'ignore' })
    return 1
  },
  stop: (_id: number) => {
    caffeinate?.kill()
    caffeinate = null
  }
}

// ------------------------------------------------------------------- dialogs

type WindowLike = BrowserWindow | null | undefined

export const dialog = {
  showOpenDialog(a: WindowLike | OpenDialogOptions, b?: OpenDialogOptions): Promise<OpenDialogReturnValue> {
    const options = (b ?? a ?? {}) as OpenDialogOptions
    return hostRequest<OpenDialogReturnValue>('dialog:open', [options])
  },
  showSaveDialog(a: WindowLike | SaveDialogOptions, b?: SaveDialogOptions): Promise<SaveDialogReturnValue> {
    const options = (b ?? a ?? {}) as SaveDialogOptions
    return hostRequest<SaveDialogReturnValue>('dialog:save', [options])
  },
  showMessageBoxSync(): number {
    return 0
  }
}

// ------------------------------------------------------------------- shell

export const shell = {
  /** Opens a file or folder with its default app. Resolves to an error message, or "" on success. */
  async openPath(path: string): Promise<string> {
    try {
      await run('/usr/bin/open', [path])
      return ''
    } catch (err) {
      return err instanceof Error ? err.message : String(err)
    }
  },
  async openExternal(url: string): Promise<void> {
    if (!/^https?:\/\//.test(url)) throw new Error('Only web links can be opened.')
    await run('/usr/bin/open', [url])
  },
  showItemInFolder(path: string): void {
    execFile('/usr/bin/open', ['-R', path])
  },
  /** Moves to the Trash through Finder, so it can be put back. */
  async trashItem(path: string): Promise<void> {
    const script = 'on run argv\ntell application "Finder" to delete (POSIX file (item 1 of argv) as alias)\nend run'
    await run('/usr/bin/osascript', ['-e', script, path])
  }
}

// ------------------------------------------------------------------- clipboard

export const clipboard = {
  writeText(text: string): void {
    execFileSync('/usr/bin/pbcopy', { input: text })
  }
}

// ------------------------------------------------------------------- theme

export const nativeTheme = {
  themeSource: 'system' as 'system' | 'light' | 'dark',
  shouldUseDarkColors: true
}

// ------------------------------------------------------------------- images

/** Enough of nativeImage for the server icon: read, centre-crop, resize, PNG. Uses `sips`. */
class NativeImage {
  constructor(
    private readonly source: string | null,
    private readonly ops: string[][] = []
  ) {}

  isEmpty(): boolean {
    return !this.source || !this.size()
  }

  private size(): { width: number; height: number } | null {
    if (!this.source) return null
    try {
      const out = execFileSync('/usr/bin/sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', this.source]).toString()
      const width = Number(/pixelWidth: (\d+)/.exec(out)?.[1])
      const height = Number(/pixelHeight: (\d+)/.exec(out)?.[1])
      return width && height ? { width, height } : null
    } catch {
      return null
    }
  }

  getSize(): { width: number; height: number } {
    return this.size() ?? { width: 0, height: 0 }
  }

  /** sips crops around the centre, which is the only crop Multisurf asks for. */
  crop(rect: Rectangle): NativeImage {
    return new NativeImage(this.source, [...this.ops, ['--cropToHeightWidth', String(rect.height), String(rect.width)]])
  }

  resize(size: { width: number; height: number; quality?: string }): NativeImage {
    return new NativeImage(this.source, [...this.ops, ['-z', String(size.height), String(size.width)]])
  }

  toPNG(): Buffer {
    if (!this.source) return Buffer.alloc(0)
    const dir = mkdtempSync(join(tmpdir(), 'multisurf-img-'))
    try {
      const out = join(dir, 'out.png')
      execFileSync('/usr/bin/sips', ['-s', 'format', 'png', this.source, '--out', out], { stdio: 'ignore' })
      for (const op of this.ops) execFileSync('/usr/bin/sips', [...op, out], { stdio: 'ignore' })
      return readFileSync(out)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }
}

export const nativeImage = {
  createFromPath: (path: string) => new NativeImage(path)
}

// ------------------------------------------------------- windows and IPC

/** The one "window": the host app. Messages sent to it become protocol events. */
export class BrowserWindow {
  readonly webContents = {
    send: (channel: string, ...args: unknown[]) => emit(channel, args),
    // Zoom and window colour are applied by the host's webview itself.
    setZoomFactor: (_factor: number) => {}
  }
  setBackgroundColor(_color: string): void {}
  private static readonly only = new BrowserWindow()
  static getAllWindows(): BrowserWindow[] {
    return [BrowserWindow.only]
  }
  static fromWebContents(_contents: unknown): BrowserWindow {
    return BrowserWindow.only
  }
}

export interface IpcMainInvokeEvent {
  sender: unknown
}

export const ipcMain = {
  handle(channel: string, listener: (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown): void {
    handlers.set(channel, (...args: unknown[]) => listener({ sender: null }, ...args))
  }
}
