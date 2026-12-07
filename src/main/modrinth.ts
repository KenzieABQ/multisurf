import { access, mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ModrinthHit, ModrinthPage } from '@shared/types'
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

function loadersFor(m: ServerManager, id: string): string[] {
  const kind = m.configOf(id).kind
  return kind === 'paper' ? ['paper', 'spigot', 'bukkit'] : [kind]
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
  const paper = config.kind === 'paper'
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
    installed: !!installed[h.project_id]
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
