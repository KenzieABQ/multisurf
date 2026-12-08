import { cp, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ServerKind, VersionOption } from '@shared/types'
import { compareVersions } from './versions'

/**
 * Server kits: the files a server type and version needs to run, saved the first time
 * such a server reaches "Done". Setup uses a kit when the download sites can't be
 * reached, and Export carries kits to another Mac, so servers can be created offline.
 *
 * <root>/server-kits/<kind>-<version>/kit.json   what to put in the server's config
 * <root>/server-kits/<kind>-<version>/files/…    jars and libraries, no worlds or settings
 */
export interface Kit {
  kind: ServerKind
  version: string
  javaMajor: number
  jvmFlags: string[]
  build?: number
  loader?: string
  jarFile: string
  argsFile?: string
  savedAt: string
}

/** Server-made runtime files only: the jars, installer output and caches that came from downloads. */
const KEEP_DIRS = new Set(['libraries', 'versions', 'cache', '.fabric'])
const KEEP_FILES = /^(.+\.jar|run\.sh|user_jvm_args\.txt|quilt-args\.txt)$/
const SAFE = /^[a-z]+-[0-9A-Za-z.+_-]+$/

export class ServerKits {
  private saving = new Set<string>()

  constructor(private readonly dir: string) {}

  static id(kind: ServerKind, version: string): string {
    return `${kind}-${version}`
  }

  private path(kind: ServerKind, version: string): string {
    const id = ServerKits.id(kind, version)
    if (!SAFE.test(id)) throw new Error(`Invalid server kit: ${id}`)
    return join(this.dir, id)
  }

  async get(kind: ServerKind, version: string): Promise<Kit | undefined> {
    try {
      const kit = JSON.parse(await readFile(join(this.path(kind, version), 'kit.json'), 'utf8')) as Kit
      return kit.kind === kind && kit.version === version ? kit : undefined
    } catch {
      return undefined
    }
  }

  async all(): Promise<Kit[]> {
    let names: string[] = []
    try {
      names = await readdir(this.dir)
    } catch {
      return []
    }
    const kits: Kit[] = []
    for (const name of names) {
      try {
        kits.push(JSON.parse(await readFile(join(this.dir, name, 'kit.json'), 'utf8')) as Kit)
      } catch {
        // Not a finished kit.
      }
    }
    return kits
  }

  /** Versions there's a kit for, for the version picker when the version lists can't be loaded. */
  async versions(kind: ServerKind): Promise<VersionOption[]> {
    const ids = (await this.all()).filter((k) => k.kind === kind).map((k) => k.version)
    return ids.sort(compareVersions).map((id, i) => ({ id, latest: i === 0 }))
  }

  /** Copies a working server's runtime files. Does nothing if this kit already exists. */
  async save(folder: string, kit: Omit<Kit, 'savedAt'>): Promise<void> {
    const id = ServerKits.id(kit.kind, kit.version)
    if (this.saving.has(id) || (await this.get(kit.kind, kit.version))) return
    this.saving.add(id)
    const target = this.path(kit.kind, kit.version)
    const staging = join(this.dir, `.staging-${id}-${Date.now()}`)
    try {
      await mkdir(join(staging, 'files'), { recursive: true })
      for (const e of await readdir(folder, { withFileTypes: true })) {
        const keep = e.isDirectory() ? KEEP_DIRS.has(e.name) : e.isFile() && KEEP_FILES.test(e.name)
        if (keep) await cp(join(folder, e.name), join(staging, 'files', e.name), { recursive: true, verbatimSymlinks: true })
      }
      const full: Kit = { ...kit, savedAt: new Date().toISOString() }
      await writeFile(join(staging, 'kit.json'), JSON.stringify(full, null, 2))
      await rm(target, { recursive: true, force: true })
      await rename(staging, target)
    } finally {
      this.saving.delete(id)
      await rm(staging, { recursive: true, force: true })
    }
  }

  /** Puts a kit's files into a new server's folder. */
  async apply(kit: Kit, folder: string): Promise<void> {
    await cp(join(this.path(kit.kind, kit.version), 'files'), folder, { recursive: true, verbatimSymlinks: true, force: true })
  }

  async remove(kind: ServerKind, version: string): Promise<void> {
    await rm(this.path(kind, version), { recursive: true, force: true })
  }
}
