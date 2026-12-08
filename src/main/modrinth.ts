import { access, mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { isPluginKind, type AddonProject, type ModrinthHit, type ModrinthPage } from '@shared/types'
import { addonsDir } from './addons'
import { downloadFile, fetchJson } from './http'
import { writeAtomic, type ServerManager } from './server-manager'

// Modrinth is the open catalog of Minecraft mods and plugins. Its API needs no account.

const API = 'https://api.modrinth.com/v2'
const RECORD = join('.server-maker', 'modrinth.json')

interface SearchResponse {
  total_hits: number
  hits: { project_id: string; slug: string; title: string; description: string; icon_url?: string; downloads: number; author: string }[]
}

interface Version {
  id: string
  version_number: string
  date_published: string
  files: { url: string; filename: string; primary: boolean; hashes: { sha512: string } }[]
  dependencies: { project_id: string | null; dependency_type: 'required' | 'optional' | 'incompatible' | 'embedded' }[]
}

type InstalledRecord = Record<string, { file: string; versionId: string; title: string }>

export function loadersFor(m: ServerManager, id: string): string[] {
  switch (m.configOf(id).kind) {
    case 'paper':
      return ['paper', 'spigot', 'bukkit']
    case 'purpur':
      return ['purpur', 'paper', 'spigot', 'bukkit']
    case 'folia':
      return ['folia']
    case 'spigot':
      return ['spigot', 'bukkit']
    case 'quilt':
      return ['quilt', 'fabric']
    case 'fabric':
      return ['fabric']
    case 'forge':
      return ['forge']
    case 'neoforge':
      return ['neoforge']
    default:
      return []
  }
}

async function readRecord(m: ServerManager, id: string): Promise<InstalledRecord> {
  try {
    return JSON.parse(await readFile(join(m.folderOf(id), RECORD), 'utf8'))
  } catch {
    return {}
  }
}

/** Projects installed through the app whose file is still in the folder, on or off. */
async function installedProjects(m: ServerManager, id: string): Promise<InstalledRecord> {
  const record = await readRecord(m, id)
  const dir = addonsDir(m, id)
  const out: InstalledRecord = {}
  for (const [project, entry] of Object.entries(record)) {
    const present = await Promise.any([access(join(dir, entry.file)), access(join(dir, `${entry.file}.disabled`))]).then(
      () => true,
      () => false
    )
    if (present) out[project] = entry
  }
  return out
}

export async function searchModrinth(m: ServerManager, id: string, query: string, offset: number): Promise<ModrinthPage> {
  const config = m.configOf(id)
  const paper = isPluginKind(config.kind)
  const facets = [
    loadersFor(m, id).map((l) => `categories:${l}`),
    [`versions:${config.version}`],
    // Mods that only change how the game looks, like shaders, can't run on a server.
    ...(paper ? [] : [['server_side:required', 'server_side:optional']])
  ]
  const params = new URLSearchParams({
    query: query.trim().slice(0, 100),
    limit: '20',
    offset: String(Math.max(0, Math.floor(offset))),
    index: query.trim() ? 'relevance' : 'downloads',
    facets: JSON.stringify(facets)
  })
  const [res, installed] = await Promise.all([fetchJson<SearchResponse>(`${API}/search?${params}`), installedProjects(m, id)])
  const hits: ModrinthHit[] = res.hits.map((h) => ({
    id: h.project_id,
    slug: h.slug,
    title: h.title,
    description: h.description,
    iconUrl: h.icon_url || null,
    downloads: h.downloads,
    author: h.author,
    installed: !!installed[h.project_id],
    provider: 'modrinth' as const,
    pageUrl: `https://modrinth.com/project/${h.slug}`
  }))
  return { hits, total: res.total_hits }
}

/** Installs a project and anything it requires. Returns the names of what was added. */
export async function installModrinth(m: ServerManager, id: string, projectId: string): Promise<string[]> {
  if (!/^[A-Za-z0-9]{6,12}$/.test(projectId)) throw new Error('That project doesn’t exist.')
  const added: string[] = []
  await install(m, id, projectId, added, new Set(), 0)
  m.emitData(id, 'addons')
  return added
}

async function install(m: ServerManager, id: string, projectId: string, added: string[], seen: Set<string>, depth: number): Promise<void> {
  if (seen.has(projectId) || depth > 6) return
  seen.add(projectId)
  if ((await installedProjects(m, id))[projectId]) return

  const config = m.configOf(id)
  const query = new URLSearchParams({ loaders: JSON.stringify(loadersFor(m, id)), game_versions: JSON.stringify([config.version]) })
  const [project, versions] = await Promise.all([
    fetchJson<{ title: string }>(`${API}/project/${projectId}`),
    fetchJson<Version[]>(`${API}/project/${projectId}/version?${query}`)
  ])
  // Modrinth lists them newest first; a mirror (MCIM) may not.
  const version = [...versions].sort((a, b) => (b.date_published ?? '').localeCompare(a.date_published ?? ''))[0]
  if (!version) throw new Error(`${project.title} has no release for Minecraft ${config.version} yet.`)
  const file = version.files.find((f) => f.primary) ?? version.files[0]
  if (!file || !file.filename.endsWith('.jar')) throw new Error(`${project.title} doesn’t have a file the server can use.`)
  if (!new URL(file.url).hostname.endsWith('modrinth.com')) throw new Error(`${project.title}’s download isn’t hosted on Modrinth.`)

  const dir = addonsDir(m, id)
  await mkdir(dir, { recursive: true })
  await downloadFile(file.url, join(dir, file.filename), { sha512: file.hashes.sha512 })

  const record = await readRecord(m, id)
  record[projectId] = { file: file.filename, versionId: version.id, title: project.title }
  await mkdir(join(m.folderOf(id), '.server-maker'), { recursive: true })
  await writeAtomic(join(m.folderOf(id), RECORD), JSON.stringify(record, null, 2))
  added.push(project.title)

  for (const dep of version.dependencies) {
    if (dep.dependency_type === 'required' && dep.project_id) await install(m, id, dep.project_id, added, seen, depth + 1)
  }
}

interface ProjectInfo {
  id: string
  slug: string
  title: string
  description: string
  body: string
  icon_url?: string | null
  downloads: number
  followers: number
  updated: string
  published: string
  categories: string[]
  game_versions: string[]
  loaders: string[]
  project_type: string
  gallery: { url: string; title?: string | null; featured: boolean }[]
  license?: { id: string; name?: string } | null
  source_url?: string | null
  issues_url?: string | null
  wiki_url?: string | null
  discord_url?: string | null
}

/** A Modrinth project's page for the add-on browser. */
export async function modrinthProject(projectId: string): Promise<AddonProject> {
  if (!/^[A-Za-z0-9_-]{2,64}$/.test(projectId)) throw new Error('That project doesn’t exist.')
  const [p, versions] = await Promise.all([
    fetchJson<ProjectInfo>(`${API}/project/${projectId}`),
    fetchJson<(Version & { name: string; version_type: string; loaders: string[]; game_versions: string[] })[]>(`${API}/project/${projectId}/version`).catch(() => [])
  ])
  const links = [
    { label: 'Source code', url: p.source_url },
    { label: 'Report a problem', url: p.issues_url },
    { label: 'Wiki', url: p.wiki_url },
    { label: 'Discord', url: p.discord_url }
  ].filter((l): l is { label: string; url: string } => !!l.url)
  return {
    provider: 'modrinth',
    id: p.id,
    title: p.title,
    author: '',
    description: p.description,
    body: p.body,
    iconUrl: p.icon_url ?? null,
    downloads: p.downloads,
    followers: p.followers,
    updated: p.updated,
    published: p.published,
    categories: p.categories,
    gameVersions: p.game_versions,
    loaders: p.loaders,
    gallery: p.gallery.map((g) => ({ url: g.url, title: g.title ?? undefined, featured: g.featured })),
    links,
    recentVersions: [...versions]
      .sort((a, b) => (b.date_published ?? '').localeCompare(a.date_published ?? ''))
      .slice(0, 8)
      .map((v) => ({ id: v.id, name: v.version_number, type: v.version_type, loaders: v.loaders, gameVersions: v.game_versions, date: v.date_published })),
    license: p.license?.name || p.license?.id,
    pageUrl: `https://modrinth.com/${p.project_type}/${p.slug}`
  }
}
