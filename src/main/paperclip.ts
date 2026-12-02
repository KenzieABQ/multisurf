import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { copyFile, mkdir, readdir, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { exists, readFromZip } from './files'
import { downloadFile } from './http'

// Paper's jar ("paperclip") downloads Minecraft's own server jar from Mojang the first
// time it runs, using Java's networking. On school and work networks that inspect
// HTTPS, Java rejects the connection ("PKIX path building failed") and the server
// stops. Multisurf fetches that file itself first, into the cache folder paperclip
// checks, so paperclip finds it and skips the download.

export interface PaperclipDownload {
  sha256: string
  url: string
  file: string
}

/** The files a Paper jar would download on first run, or [] for any other jar. */
export async function paperclipDownloads(jar: string): Promise<PaperclipDownload[]> {
  const text = await readFromZip(jar, 'META-INF/download-context')
  if (!text) return []
  return text
    .split('\n')
    .map((line) => line.trim().split('\t'))
    .filter((parts) => parts.length === 3 && /^[0-9a-f]{64}$/i.test(parts[0]) && /^[\w.-]+$/.test(parts[2]))
    .map(([sha256, url, file]) => ({ sha256: sha256.toLowerCase(), url, file }))
}

export async function sha256Of(path: string): Promise<string> {
  const hash = createHash('sha256')
  await pipeline(createReadStream(path), hash)
  return hash.digest('hex')
}

/** Same file from a public mirror of Mojang's downloads. The hash check makes any source safe. */
export function mirrorsOf(url: string): string[] {
  const u = new URL(url)
  if (u.hostname === 'piston-data.mojang.com' || u.hostname === 'launcher.mojang.com') {
    return [`https://bmclapi2.bangbang93.com${u.pathname}`]
  }
  return []
}

export interface PrefetchOptions {
  /** Cache folders of other servers and saved server files that may already hold the file. */
  searchDirs: string[]
  log: (line: string) => void
  onProgress?: (received: number, total: number) => void
}

/** Makes sure `<folder>/cache` holds everything the Paper jar would download. */
export async function prefetchPaperclip(folder: string, jar: string, opts: PrefetchOptions): Promise<void> {
  for (const dl of await paperclipDownloads(jar)) {
    const dest = join(folder, 'cache', dl.file)
    if ((await exists(dest)) && (await sha256Of(dest)) === dl.sha256) continue
    await mkdir(join(folder, 'cache'), { recursive: true })

    const local = await findLocalCopy(dl, opts.searchDirs, dest)
    if (local) {
      const part = `${dest}.part`
      await copyFile(local, part)
      await rename(part, dest)
      continue
    }

    opts.log(`Downloading ${dl.file}…`)
    const errors: string[] = []
    for (const url of [dl.url, ...mirrorsOf(dl.url)]) {
      try {
        await downloadFile(url, dest, { sha256: dl.sha256, onProgress: opts.onProgress })
        if (url !== dl.url) opts.log(`Got ${dl.file} from a mirror of Mojang’s downloads (checked against Paper’s checksum).`)
        break
      } catch (err) {
        errors.push(`${new URL(url).host}: ${err instanceof Error ? err.message : String(err)}`)
      }
    }
    if (!(await exists(dest))) {
      await rm(`${dest}.part`, { force: true })
      throw new Error(`Couldn’t download ${dl.file}, which Paper needs. ${errors.join('; ')}`)
    }
  }
}

async function findLocalCopy(dl: PaperclipDownload, dirs: string[], dest: string): Promise<string | null> {
  for (const dir of dirs) {
    const candidate = join(dir, dl.file)
    if (candidate === dest) continue
    try {
      if ((await exists(candidate)) && (await sha256Of(candidate)) === dl.sha256) return candidate
    } catch {
      // Unreadable; try the next one.
    }
  }
  return null
}

/** Every `cache` folder under the app's servers and saved server files. */
export async function cacheDirs(root: string): Promise<string[]> {
  const dirs: string[] = []
  for (const [base, sub] of [
    ['servers', 'cache'],
    ['server-kits', join('files', 'cache')]
  ]) {
    try {
      for (const name of await readdir(join(root, base))) dirs.push(join(root, base, name, sub))
    } catch {
      // Folder doesn't exist yet.
    }
  }
  return dirs
}
