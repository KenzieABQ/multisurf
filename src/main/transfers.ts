import { randomBytes } from 'node:crypto'
import { appendFile, mkdir, open, rm, stat, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { isPluginKind } from '@shared/types'
import { addAddons } from './addons'
import type { BackupService } from './backups'
import type { FileService } from './file-manager'
import { unzip } from './files'
import type { ServerManager } from './server-manager'
import { setServerIcon } from './settings'
import { exportWorld, importWorld, levelName } from './world'

// Files moving between this Mac and a paired one (src-tauri/src/remote). An upload
// arrives in pieces into a scratch folder, then goes through the same code a file
// dropped on this Mac does. A download is prepared here (a world zip, a backup, some
// files) and read in pieces. Paths on this Mac never come from the other side.

const MAX_UPLOAD = 64 * 1024 ** 3
const MAX_ICON = 16 * 1024 * 1024
const MAX_PIECE = 4 * 1024 * 1024
/** Transfers nobody touched for this long are dropped. */
const IDLE_MS = 30 * 60 * 1000

export type UploadPurpose = 'files' | 'addons' | 'world' | 'icon'
export type DownloadPurpose = 'world' | 'files' | 'backup'

interface Upload {
  kind: 'upload'
  server: string
  purpose: UploadPurpose
  name: string
  size: number
  /** Files: the folder inside the server to add to. */
  dir: string
  /** Files: a folder sent as a zip, unpacked on arrival. */
  folder: boolean
  scratch: string
  file: string
  written: number
  touched: number
}

interface Download {
  kind: 'download'
  path: string
  size: number
  scratch: string | null
  touched: number
}

export class Transfers {
  private readonly open = new Map<string, Upload | Download>()
  private sweeper: NodeJS.Timeout | null = null

  constructor(
    private readonly m: ServerManager,
    private readonly backups: BackupService,
    private readonly files: FileService
  ) {}

  private scratchFor(token: string): string {
    return join(this.m.opts.root, 'tmp', 'transfers', token)
  }

  async beginUpload(server: string, options: unknown): Promise<{ token: string }> {
    const o = obj(options)
    const purpose = o.purpose as UploadPurpose
    if (!['files', 'addons', 'world', 'icon'].includes(purpose)) throw new Error('Invalid request.')
    const name = safeName(o.name)
    const size = Number(o.size)
    if (!Number.isSafeInteger(size) || size < 0) throw new Error('Invalid request.')
    if (size > (purpose === 'icon' ? MAX_ICON : MAX_UPLOAD)) throw new Error(`${name} is too big to send.`)
    const lower = name.toLowerCase()
    if (purpose === 'addons' && !lower.endsWith('.jar')) {
      throw new Error(`Only .jar files can be added as ${isPluginKind(this.m.configOf(server).kind) ? 'plugins' : 'mods'}.`)
    }
    if (purpose === 'world') {
      if (!lower.endsWith('.zip')) throw new Error('Send a world as its folder or as a .zip file.')
      // Before gigabytes travel, not after.
      this.m.assertStopped(server, 'import a world')
    }
    const folder = purpose === 'files' && o.folder === true
    const dir = purpose === 'files' ? text(o.dir ?? '', 4096) : ''

    const token = randomBytes(16).toString('hex')
    const scratch = this.scratchFor(token)
    await mkdir(scratch, { recursive: true })
    const file = join(scratch, folder ? 'folder.zip' : name)
    await writeFile(file, '')
    this.open.set(token, { kind: 'upload', server, purpose, name, size, dir, folder, scratch, file, written: 0, touched: Date.now() })
    this.sweep()
    return { token }
  }

  async chunk(token: string, offset: unknown, data: unknown): Promise<void> {
    const t = this.get(token, 'upload')
    if (offset !== t.written) throw new Error('Part of the file went missing on the way. Try again.')
    const buf = Buffer.from(text(data, MAX_PIECE * 2), 'base64')
    if (t.written + buf.length > t.size) throw new Error('More arrived than was announced. Try again.')
    await appendFile(t.file, buf)
    t.written += buf.length
    t.touched = Date.now()
  }

  async finish(token: string): Promise<number | boolean> {
    const t = this.get(token, 'upload')
    if (t.written !== t.size) throw new Error(`${t.name} didn’t arrive completely. Try again.`)
    try {
      switch (t.purpose) {
        case 'files': {
          let source = t.file
          if (t.folder) {
            source = join(t.scratch, 'unpacked', t.name)
            await mkdir(source, { recursive: true })
            await unzip(t.file, source)
          }
          return await this.files.upload(null, t.server, t.dir, [source])
        }
        case 'addons':
          return await addAddons(this.m, t.server, [t.file])
        case 'world':
          await importWorld(this.m, this.backups, t.server, t.file)
          return true
        case 'icon':
          await setServerIcon(this.m, t.server, t.file)
          return true
      }
    } finally {
      await this.close(token)
    }
  }

  async beginDownload(server: string, options: unknown): Promise<{ token: string; name: string; size: number }> {
    const o = obj(options)
    const token = randomBytes(16).toString('hex')
    const scratch = this.scratchFor(token)
    let path: string
    let name: string
    let made = false
    try {
      switch (o.purpose as DownloadPurpose) {
        case 'world': {
          name = `${this.m.configOf(server).name} ${await levelName(this.m, server)}.zip`
          await mkdir(scratch, { recursive: true })
          made = true
          path = join(scratch, 'world.zip')
          await exportWorld(this.m, server, path)
          break
        }
        case 'backup': {
          path = this.backups.pathOf(server, text(o.file, 255))
          name = `${this.m.configOf(server).name} ${basename(path)}`
          break
        }
        case 'files': {
          if (!Array.isArray(o.paths) || !o.paths.length || o.paths.length > 5000) throw new Error('Choose something to download.')
          const paths = o.paths.map((p) => text(p, 4096))
          const single = paths.length === 1 ? await this.files.absolute(server, paths[0]) : null
          if (single && (await stat(single)).isFile()) {
            path = single
            name = basename(single)
          } else {
            await mkdir(scratch, { recursive: true })
            made = true
            path = join(scratch, 'files.zip')
            await this.files.archive(server, paths, path)
            name = single ? `${basename(single) || this.m.configOf(server).name}.zip` : `${this.m.configOf(server).name} files.zip`
          }
          break
        }
        default:
          throw new Error('Invalid request.')
      }
      const info = await stat(path)
      if (!info.isFile()) throw new Error('That can’t be downloaded.')
      this.open.set(token, { kind: 'download', path, size: info.size, scratch: made ? scratch : null, touched: Date.now() })
      this.sweep()
      return { token, name: name.replace(/[/:\\]/g, '-'), size: info.size }
    } catch (err) {
      if (made) await rm(scratch, { recursive: true, force: true })
      throw err
    }
  }

  async read(token: string, offset: unknown, length: unknown): Promise<string> {
    const t = this.get(token, 'download')
    const at = Number(offset)
    const len = Math.min(Number(length), MAX_PIECE)
    if (!Number.isSafeInteger(at) || at < 0 || !Number.isSafeInteger(len) || len <= 0) throw new Error('Invalid request.')
    t.touched = Date.now()
    const fh = await open(t.path, 'r')
    try {
      const buf = Buffer.alloc(Math.max(0, Math.min(len, t.size - at)))
      const { bytesRead } = await fh.read(buf, 0, buf.length, at)
      return buf.subarray(0, bytesRead).toString('base64')
    } finally {
      await fh.close()
    }
  }

  async close(token: string): Promise<void> {
    const t = this.open.get(token)
    this.open.delete(token)
    if (t?.scratch) await rm(t.scratch, { recursive: true, force: true })
  }

  private get(token: string, kind: 'upload'): Upload
  private get(token: string, kind: 'download'): Download
  private get(token: string, kind: 'upload' | 'download'): Upload | Download {
    const t = this.open.get(token)
    if (!t || t.kind !== kind) throw new Error('That transfer has ended. Try again.')
    return t
  }

  /** Drops transfers left behind by a Mac that went away mid-way. */
  private sweep(): void {
    this.sweeper ??= setInterval(() => {
      const now = Date.now()
      for (const [token, t] of this.open) if (now - t.touched > IDLE_MS) void this.close(token)
      if (!this.open.size && this.sweeper) {
        clearInterval(this.sweeper)
        this.sweeper = null
      }
    }, 60_000)
    this.sweeper.unref?.()
  }
}

function obj(v: unknown): Record<string, unknown> {
  if (!v || typeof v !== 'object') throw new Error('Invalid request.')
  return v as Record<string, unknown>
}

function text(v: unknown, max: number): string {
  if (typeof v !== 'string' || v.length > max) throw new Error('Invalid request.')
  return v
}

/** A file name from the other Mac: no folders, nothing hidden by a path. */
export function safeName(v: unknown): string {
  const n = typeof v === 'string' ? v.trim() : ''
  if (!n || n === '.' || n === '..' || /[/\\:\0]/.test(n) || n.length > 255) throw new Error('That file name can’t be used.')
  return n
}
