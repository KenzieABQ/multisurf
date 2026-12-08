import { copyFile, mkdir, readdir, rename, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { isPluginKind, type AddonInfo } from '@shared/types'
import { readFromZip } from './files'
import type { ServerManager } from './server-manager'

// Plugins (Paper) and mods (Fabric) are jar files in one folder. Disabling one
// renames it to .jar.disabled, which both loaders skip, so nothing is deleted.

const DISABLED = '.disabled'
const metaCache = new Map<string, Omit<AddonInfo, 'file' | 'enabled' | 'sizeBytes'>>()

export function addonsDir(m: ServerManager, id: string): string {
  const kind = m.configOf(id).kind
  if (kind === 'vanilla') throw new Error('Plain servers don’t use add-ons.')
  return join(m.folderOf(id), isPluginKind(kind) ? 'plugins' : 'mods')
}

export async function listAddons(m: ServerManager, id: string): Promise<AddonInfo[]> {
  const dir = addonsDir(m, id)
  let names: string[] = []
  try {
    names = await readdir(dir)
  } catch {
    return []
  }
  const jars = names.filter((n) => n.endsWith('.jar') || n.endsWith(`.jar${DISABLED}`))
  const kind = m.configOf(id).kind
  const out = await Promise.all(
    jars.map(async (file) => {
      const path = join(dir, file)
      const info = await stat(path)
      const key = `${path}:${info.mtimeMs}`
      let meta = metaCache.get(key)
      if (!meta) {
        meta = isPluginKind(kind) ? await pluginMeta(path) : kind === 'fabric' || kind === 'quilt' ? await modMeta(path) : await forgeModMeta(path)
        metaCache.set(key, meta)
      }
      return { file, enabled: !file.endsWith(DISABLED), sizeBytes: info.size, ...meta }
    })
  )
  return out.sort((a, b) => a.name.localeCompare(b.name))
}

export async function addAddons(m: ServerManager, id: string, paths: string[]): Promise<number> {
  const dir = addonsDir(m, id)
  const jars = paths.filter((p) => p.toLowerCase().endsWith('.jar'))
  if (!jars.length) throw new Error(`Only .jar files can be added as ${isPluginKind(m.configOf(id).kind) ? 'plugins' : 'mods'}.`)
  await mkdir(dir, { recursive: true })
  for (const path of jars) await copyFile(path, join(dir, basename(path)))
  m.emitData(id, 'addons')
  return jars.length
}

export async function setAddonEnabled(m: ServerManager, id: string, file: string, enabled: boolean): Promise<void> {
  const dir = addonsDir(m, id)
  const base = safeName(file).replace(new RegExp(`${DISABLED}$`), '')
  const from = join(dir, file)
  const to = join(dir, enabled ? base : base + DISABLED)
  if (from !== to) await rename(from, to)
  m.emitData(id, 'addons')
}

export async function removeAddon(m: ServerManager, id: string, file: string): Promise<void> {
  await m.opts.trash(join(addonsDir(m, id), safeName(file)))
  m.emitData(id, 'addons')
}

function safeName(file: string): string {
  if (file !== basename(file) || !/\.jar(\.disabled)?$/.test(file)) throw new Error('That add-on doesn’t exist.')
  return file
}

const fallbackName = (path: string) =>
  basename(path)
    .replace(/\.jar(\.disabled)?$/, '')
    .replace(/[-_](\d.*)$/, '')

async function pluginMeta(path: string) {
  const yml = (await readFromZip(path, 'paper-plugin.yml')) ?? (await readFromZip(path, 'plugin.yml'))
  const field = (key: string) => {
    const raw = yml?.match(new RegExp(`^${key}:\\s*(.+)$`, 'm'))?.[1]?.trim()
    return raw?.replace(/^['"]|['"]$/g, '') || undefined
  }
  const authors = field('author') ?? field('authors')?.replace(/^\[|\]$/g, '').replace(/['"]/g, '')
  return { name: field('name') ?? fallbackName(path), version: field('version'), description: field('description'), authors }
}

/** Forge and NeoForge describe mods in TOML: META-INF/mods.toml or neoforge.mods.toml. */
async function forgeModMeta(path: string) {
  const toml = (await readFromZip(path, 'META-INF/neoforge.mods.toml')) ?? (await readFromZip(path, 'META-INF/mods.toml'))
  const field = (key: string) => {
    const quoted = toml?.match(new RegExp(`^\\s*${key}\\s*=\\s*"([^"]*)"`, 'm'))?.[1]
    const block = toml?.match(new RegExp(`^\\s*${key}\\s*=\\s*'''([\\s\\S]*?)'''`, 'm'))?.[1]
    const value = (quoted ?? block)?.trim()
    return value && !value.includes('${') ? value : undefined
  }
  return { name: field('displayName') ?? fallbackName(path), version: field('version'), description: field('description')?.split('\n')[0], authors: field('authors') }
}

async function modMeta(path: string) {
  const json = await readFromZip(path, 'fabric.mod.json')
  if (json == null) {
    const quilt = await readFromZip(path, 'quilt.mod.json')
    if (quilt != null) {
      try {
        const q = (JSON.parse(quilt) as { quilt_loader?: { version?: string; metadata?: { name?: string; description?: string; contributors?: Record<string, string> } } }).quilt_loader
        const authors = Object.keys(q?.metadata?.contributors ?? {}).join(', ')
        return { name: q?.metadata?.name ?? fallbackName(path), version: q?.version, description: q?.metadata?.description, authors: authors || undefined }
      } catch {
        return { name: fallbackName(path) }
      }
    }
  }
  try {
    const mod = JSON.parse(json ?? '') as { name?: string; version?: string; description?: string; authors?: (string | { name: string })[] }
    const authors = mod.authors?.map((a) => (typeof a === 'string' ? a : a.name)).join(', ')
    return { name: mod.name ?? fallbackName(path), version: mod.version, description: mod.description, authors: authors || undefined }
  } catch {
    return { name: fallbackName(path) }
  }
}
