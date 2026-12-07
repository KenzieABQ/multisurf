import { cp, mkdir, readdir, readFile, realpath, rename, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path'
import { dialog, shell, type BrowserWindow } from 'electron'
import type { FileEntry, TextFile } from '@shared/types'
import { exists, unzip, zipFolders } from './files'
import type { ServerManager } from './server-manager'
import { worldFolders } from './world'

// The Files page: browse, edit and move files inside one folder: a server's, or the
// game's own folder on the Play side. Every path comes from the interface, so each is
// resolved and checked to stay inside that folder, symlinks included.

/** Where a scope's files live, and what must not change while something runs there. */
export interface FileRoots {
  rootOf(scope: string): string | Promise<string>
  guard?(scope: string, rels: string[]): Promise<void>
}

/** Server folders: the scope is a server id, and world files are locked while it runs. */
export function serverRoots(m: ServerManager): FileRoots {
  return {
    rootOf: (id) => m.folderOf(id),
    async guard(id, rels) {
      if (m.statusOf(id) === 'stopped' || m.statusOf(id) === 'crashed') return
      const worlds = await worldFolders(m, id)
      const hit = rels.find((r) => worlds.some((w) => r === w || r.startsWith(`${w}/`)))
      if (hit) throw new Error('Stop the server before changing world files. It writes to them while it runs.')
    }
  }
}

/** Text files the built-in editor opens. */
const TEXT = new Set([
  '.properties', '.json', '.json5', '.yml', '.yaml', '.toml', '.txt', '.log', '.cfg', '.conf', '.config', '.ini', '.md',
  '.sh', '.command', '.mcmeta', '.mcfunction', '.csv', '.xml', '.js', '.ts', '.sk', '.lang', '.snbt', '.secret', '.env'
])
const IMAGE = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp'])
const MAX_TEXT = 4 * 1024 * 1024
const MAX_IMAGE = 16 * 1024 * 1024

export class FileService {
  constructor(private readonly roots: FileRoots) {}

  private async root(id: string): Promise<string> {
    const folder = await this.roots.rootOf(id)
    await mkdir(folder, { recursive: true })
    return realpath(folder)
  }

  /** Resolves a path relative to the server folder, refusing anything that leads outside it. */
  private async resolve(id: string, rel: string, mustExist = true): Promise<string> {
    if (typeof rel !== 'string' || rel.includes('\0') || rel.length > 4096) throw new Error('Invalid path.')
    const root = await this.root(id)
    const full = resolve(root, rel.replace(/^\/+/, ''))
    if (full !== root && !full.startsWith(root + sep)) throw new Error('That file is outside this folder.')
    // Follow symlinks for what exists, so a link can't point the app elsewhere.
    const real = await realpath(mustExist ? full : dirname(full)).catch(() => null)
    if (!real) throw new Error(mustExist ? 'That file no longer exists.' : 'That folder no longer exists.')
    if (real !== root && !real.startsWith(root + sep)) throw new Error('That file is outside this folder.')
    return full
  }

  /** The path relative to the server folder, measured from its real location so symlinked parents agree. */
  private async rel(id: string, full: string): Promise<string> {
    return relative(await this.root(id), full).split(sep).join('/')
  }

  /** Changing world files while the server writes them corrupts the world. */
  private async guardWorld(id: string, rels: string[]): Promise<void> {
    await this.roots.guard?.(id, rels)
  }

  async list(id: string, dir: string): Promise<FileEntry[]> {
    const folder = await this.resolve(id, dir)
    const entries = await readdir(folder, { withFileTypes: true })
    const out: FileEntry[] = []
    for (const e of entries) {
      const full = join(folder, e.name)
      const info = await stat(full).catch(() => null)
      if (!info) continue
      const folderish = info.isDirectory()
      const ext = extname(e.name).toLowerCase()
      out.push({
        name: e.name,
        path: await this.rel(id, full),
        kind: folderish ? 'folder' : 'file',
        size: folderish ? 0 : info.size,
        items: folderish ? await readdir(full).then((x) => x.length).catch(() => 0) : undefined,
        modified: info.mtimeMs,
        text: !folderish && (TEXT.has(ext) || e.name === 'eula.txt'),
        image: !folderish && IMAGE.has(ext),
        hidden: e.name.startsWith('.')
      })
    }
    return out
  }

  async read(id: string, path: string): Promise<TextFile> {
    const full = await this.resolve(id, path)
    const info = await stat(full)
    if (info.isDirectory()) throw new Error('That’s a folder.')
    if (info.size > MAX_TEXT) throw new Error('That file is too big to edit here. Open it with another app instead.')
    const buf = await readFile(full)
    // A NUL byte in the first few kilobytes means it isn't text.
    if (buf.subarray(0, 8000).includes(0)) throw new Error('That file isn’t text. Open it with another app instead.')
    return { path, text: buf.toString('utf8'), modified: info.mtimeMs, size: info.size }
  }

  /** Saves text. With `expected`, refuses when the file changed on disk since it was opened. */
  async write(id: string, path: string, text: string, expected?: number): Promise<number> {
    const full = await this.resolve(id, path)
    if (expected !== undefined) {
      const now = (await stat(full)).mtimeMs
      if (Math.abs(now - expected) > 1) throw new Error('This file changed on disk since you opened it. Reload it, then make your edit again.')
    }
    await this.guardWorld(id, [path])
    const tmp = `${full}.multisurf-${process.pid}.tmp`
    await writeFile(tmp, text, 'utf8')
    await rename(tmp, full)
    return (await stat(full)).mtimeMs
  }

  async readImage(id: string, path: string): Promise<string> {
    const full = await this.resolve(id, path)
    const ext = extname(full).toLowerCase()
    if (!IMAGE.has(ext)) throw new Error('That isn’t an image.')
    if ((await stat(full)).size > MAX_IMAGE) throw new Error('That image is too big to preview.')
    const type = ext === '.jpg' ? 'jpeg' : ext.slice(1)
    return `data:image/${type};base64,${(await readFile(full)).toString('base64')}`
  }

  async create(id: string, dir: string, name: string, kind: 'file' | 'folder'): Promise<string> {
    const target = await this.resolve(id, join(dir, checkName(name)), false)
    if (await exists(target)) throw new Error(`“${name}” already exists here.`)
    if (kind === 'folder') await mkdir(target)
    else await writeFile(target, '', { flag: 'wx' })
    return await this.rel(id, target)
  }

  async rename(id: string, path: string, name: string): Promise<string> {
    const from = await this.resolve(id, path)
    const to = await this.resolve(id, join(dirname(path), checkName(name)), false)
    if (from === to) return path
    // Case-only renames are fine on macOS, where the names count as the same file.
    if ((await exists(to)) && from.toLowerCase() !== to.toLowerCase()) throw new Error(`“${name}” already exists here.`)
    await this.guardWorld(id, [path])
    await rename(from, to)
    return await this.rel(id, to)
  }

  async duplicate(id: string, path: string): Promise<string> {
    const from = await this.resolve(id, path)
    const to = await freeName(join(dirname(from), copyName(basename(from))))
    await cp(from, to, { recursive: true, errorOnExist: true, force: false })
    return await this.rel(id, to)
  }

  /** Moves to the Trash, so a mistake can be undone from Finder. */
  async trash(id: string, paths: string[]): Promise<void> {
    const full = await Promise.all(paths.map((p) => this.resolve(id, p)))
    if (full.includes(await this.root(id))) throw new Error('This folder itself can’t be moved to the Trash here.')
    await this.guardWorld(id, paths)
    for (const f of full) await shell.trashItem(f)
  }

  /** Copies files from elsewhere on the Mac into a folder. Opens a picker when none are given. */
  async upload(win: BrowserWindow | null, id: string, dir: string, sources?: string[]): Promise<number> {
    const folder = await this.resolve(id, dir)
    if (!sources?.length) {
      const options = { title: 'Add files', buttonLabel: 'Add', properties: ['openFile', 'openDirectory', 'multiSelections'] } as Electron.OpenDialogOptions
      const picked = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
      if (picked.canceled) return 0
      sources = picked.filePaths
    }
    await this.guardWorld(id, [dir])
    for (const source of sources) {
      const to = await freeName(join(folder, basename(source)))
      await cp(source, to, { recursive: true, errorOnExist: true, force: false })
    }
    return sources.length
  }

  /** Saves copies somewhere else on the Mac, chosen in a folder picker. */
  async export(win: BrowserWindow | null, id: string, paths: string[]): Promise<boolean> {
    const full = await Promise.all(paths.map((p) => this.resolve(id, p)))
    const options = { title: 'Save a copy', buttonLabel: 'Save here', properties: ['openDirectory', 'createDirectory'] } as Electron.OpenDialogOptions
    const picked = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    if (picked.canceled || !picked.filePaths[0]) return false
    for (const f of full) await cp(f, await freeName(join(picked.filePaths[0], basename(f))), { recursive: true, errorOnExist: true, force: false })
    return true
  }

  /** Zips files from one folder into `out`, outside the folder (to send to another Mac). */
  async archive(id: string, paths: string[], out: string): Promise<void> {
    if (!paths.length) throw new Error('Choose something to download.')
    const full = await Promise.all(paths.map((p) => this.resolve(id, p)))
    const parent = dirname(full[0])
    if (full.some((f) => dirname(f) !== parent)) throw new Error('Choose files from one folder.')
    await zipFolders(parent, full.map((f) => basename(f)), out)
  }

  async compress(id: string, paths: string[]): Promise<string> {
    if (!paths.length) throw new Error('Choose something to compress.')
    const full = await Promise.all(paths.map((p) => this.resolve(id, p)))
    const parent = dirname(full[0])
    if (full.some((f) => dirname(f) !== parent)) throw new Error('Choose files from one folder.')
    const out = await freeName(join(parent, full.length === 1 ? `${basename(full[0])}.zip` : 'Archive.zip'))
    await zipFolders(parent, full.map((f) => basename(f)), out)
    return await this.rel(id, out)
  }

  /** Unzips next to the zip, into a folder named after it. */
  async extract(id: string, path: string): Promise<string> {
    const zip = await this.resolve(id, path)
    if (extname(zip).toLowerCase() !== '.zip') throw new Error('Only .zip files can be extracted here.')
    const dest = await freeName(zip.replace(/\.zip$/i, ''))
    await this.guardWorld(id, [await this.rel(id, dest)])
    await mkdir(dest)
    await unzip(zip, dest)
    return await this.rel(id, dest)
  }

  /** Opens with the app macOS uses for that kind of file. */
  async open(id: string, path: string): Promise<void> {
    const error = await shell.openPath(await this.resolve(id, path))
    if (error) throw new Error(error)
  }

  async reveal(id: string, path: string): Promise<void> {
    shell.showItemInFolder(await this.resolve(id, path))
  }

  async absolute(id: string, path: string): Promise<string> {
    return this.resolve(id, path)
  }
}

function checkName(name: string): string {
  const n = typeof name === 'string' ? name.trim() : ''
  if (!n || n === '.' || n === '..' || /[/\\:\0]/.test(n) || n.length > 255) throw new Error('Names can’t be empty or contain / or :.')
  return n
}

/** "server.properties" → "server copy.properties". */
function copyName(name: string): string {
  const ext = extname(name)
  return ext && ext !== name ? `${name.slice(0, -ext.length)} copy${ext}` : `${name} copy`
}

/** Adds " 2", " 3"… before the extension until the name is free. */
async function freeName(path: string): Promise<string> {
  if (!(await exists(path))) return path
  const ext = extname(path)
  const base = ext ? path.slice(0, -ext.length) : path
  for (let i = 2; ; i++) {
    const next = `${base} ${i}${ext}`
    if (!(await exists(next))) return next
  }
}
