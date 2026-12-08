import { mkdir, readFile, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { isModKind, isPluginKind, type AddonProject, type AddonProvider, type ModrinthHit, type ModrinthPage, type ServerKind } from '@shared/types'
import { addonsDir } from './addons'
import { exists, readFromZip } from './files'
import { downloadFile, fetchJson, request } from './http'
import { installModrinth, modrinthProject, searchModrinth } from './modrinth'
import { writeAtomic, type ServerManager } from './server-manager'

// Add-ons from every catalog the add-on browser offers, behind one interface:
//
//   Modrinth     mods and plugins                       (modrinth.ts)
//   CurseForge   mods, and Bukkit plugins               through MCIM's public mirror of its API,
//                                                       which needs no key
//   Hangar       PaperMC's plugin catalog               Paper, Purpur and Folia
//   SpigotMC     the biggest plugin catalog             through Spiget's public API
//
// Every request goes through http.ts, so a blocked site falls back to a mirror or to
// Multisurf's relay (mirrors.ts). Files are checked against the catalog's hash where it
// publishes one; Spiget publishes none, so its files are checked to be real plugins.

const CURSEFORGE = 'https://mod.mcimirror.top/curseforge/v1'
const HANGAR = 'https://hangar.papermc.io/api/v1'
const SPIGET = 'https://api.spiget.org/v2'
const RECORD = join('.server-maker', 'addons.json')
const PAGE = 20

/** Which catalogs have add-ons for a server type, best first. */
export function providersFor(kind: ServerKind): AddonProvider[] {
  if (isModKind(kind)) return ['modrinth', 'curseforge']
  if (kind === 'spigot') return ['modrinth', 'spigot', 'curseforge']
  if (isPluginKind(kind)) return ['modrinth', 'hangar', 'spigot', 'curseforge']
  return []
}

function check(m: ServerManager, id: string, provider: AddonProvider): void {
  if (!providersFor(m.configOf(id).kind).includes(provider)) throw new Error('That catalog doesn’t have add-ons for this server type.')
}

export async function searchAddons(m: ServerManager, id: string, provider: AddonProvider, query: string, offset: number): Promise<ModrinthPage> {
  check(m, id, provider)
  const q = query.trim().slice(0, 100)
  const at = Math.max(0, Math.floor(offset))
  let page: ModrinthPage
  switch (provider) {
    case 'modrinth':
      return searchModrinth(m, id, q, at)
    case 'curseforge':
      page = await curseforgeSearch(m, id, q, at)
      break
    case 'hangar':
      page = await hangarSearch(m, id, q, at)
      break
    case 'spigot':
      page = await spigetSearch(q, at)
      break
  }
  const installed = await installedProjects(m, id)
  page.hits = page.hits.map((h) => ({ ...h, installed: !!installed[`${provider}:${h.id}`] }))
  return page
}

export async function installAddon(m: ServerManager, id: string, provider: AddonProvider, projectId: string): Promise<string[]> {
  check(m, id, provider)
  if (provider === 'modrinth') return installModrinth(m, id, projectId)
  const added: string[] = []
  const seen = new Set<string>()
  const install = async (pid: string, depth: number): Promise<void> => {
    if (seen.has(pid) || depth > 6) return
    seen.add(pid)
    if ((await installedProjects(m, id))[`${provider}:${pid}`]) return
    const pick = provider === 'curseforge' ? await curseforgeFile(m, id, pid) : provider === 'hangar' ? await hangarFile(m, id, pid) : await spigetFile(pid)
    const dir = addonsDir(m, id)
    await mkdir(dir, { recursive: true })
    const dest = join(dir, pick.fileName)
    await downloadFile(pick.url, dest, { sha1: pick.sha1, sha256: pick.sha256 })
    if (!(await isJar(dest, isPluginKind(m.configOf(id).kind)))) {
      await rm(dest, { force: true })
      throw new Error(`${pick.title} didn’t download as a ${isPluginKind(m.configOf(id).kind) ? 'plugin' : 'mod'}. Try again later, or get it from its page.`)
    }
    const record = await readRecord(m, id)
    record[`${provider}:${pid}`] = { file: pick.fileName, title: pick.title }
    await mkdir(join(m.folderOf(id), '.server-maker'), { recursive: true })
    await writeAtomic(join(m.folderOf(id), RECORD), JSON.stringify(record, null, 2))
    added.push(pick.title)
    for (const dep of pick.dependencies) await install(dep, depth + 1)
  }
  await install(projectId, 0)
  m.emitData(id, 'addons')
  return added
}

export async function addonProject(m: ServerManager, id: string, provider: AddonProvider, projectId: string): Promise<AddonProject> {
  check(m, id, provider)
  switch (provider) {
    case 'modrinth':
      return modrinthProject(projectId)
    case 'curseforge':
      return curseforgeProject(m, id, projectId)
    case 'hangar':
      return hangarProject(m, id, projectId)
    case 'spigot':
      return spigetProject(projectId)
  }
}

// ------------------------------------------------------------------ installed

type Record_ = Record<string, { file: string; title: string }>

async function readRecord(m: ServerManager, id: string): Promise<Record_> {
  try {
    return JSON.parse(await readFile(join(m.folderOf(id), RECORD), 'utf8')) as Record_
  } catch {
    return {}
  }
}

/** Projects installed through the app whose file is still in the folder, on or off. */
async function installedProjects(m: ServerManager, id: string): Promise<Record_> {
  const record = await readRecord(m, id)
  const dir = addonsDir(m, id)
  const out: Record_ = {}
  for (const [key, entry] of Object.entries(record)) {
    if ((await exists(join(dir, entry.file))) || (await exists(join(dir, `${entry.file}.disabled`)))) out[key] = entry
  }
  return out
}

/** A real jar, and for plugins one with a plugin.yml: not a web page or a blocked download. */
async function isJar(path: string, plugin: boolean): Promise<boolean> {
  try {
    if ((await stat(path)).size < 64) return false
    const head = await readFile(path).then((b) => b.subarray(0, 2).toString('latin1'))
    if (head !== 'PK') return false
    if (!plugin) return true
    return !!((await readFromZip(path, 'plugin.yml')) ?? (await readFromZip(path, 'paper-plugin.yml')))
  } catch {
    return false
  }
}

interface Pick {
  url: string
  fileName: string
  title: string
  sha1?: string
  sha256?: string
  dependencies: string[]
}

/** A jar file name from a catalog: no folders, nothing hidden. */
function safeFileName(name: string, fallback: string): string {
  const n = name.replace(/[/\\:]/g, '-').replace(/^\.+/, '').trim()
  const out = n && n.length <= 200 ? n : fallback
  return out.toLowerCase().endsWith('.jar') ? out : `${out}.jar`
}

const checkId = (v: string, pattern: RegExp) => {
  if (!pattern.test(v)) throw new Error('That project doesn’t exist.')
  return v
}

// ------------------------------------------------------------------ CurseForge

const CF_GAME = 432
const CF_MODS = 6
const CF_BUKKIT = 5
const CF_LOADER: Partial<Record<ServerKind, number>> = { forge: 1, fabric: 4, quilt: 5, neoforge: 6 }

interface CfMod {
  id: number
  name: string
  slug: string
  summary: string
  downloadCount: number
  logo?: { url?: string; thumbnailUrl?: string } | null
  authors?: { name: string }[]
  links?: { websiteUrl?: string | null; wikiUrl?: string | null; issuesUrl?: string | null; sourceUrl?: string | null }
  screenshots?: { url: string; title?: string }[]
  categories?: { name: string }[]
  dateModified?: string
  dateReleased?: string
  thumbsUpCount?: number
  allowModDistribution?: boolean | null
  latestFilesIndexes?: { gameVersion: string; modLoader?: number | null }[]
}

interface CfFile {
  id: number
  displayName: string
  fileName: string
  fileDate: string
  releaseType: number
  downloadUrl: string | null
  hashes: { value: string; algo: number }[]
  gameVersions: string[]
  dependencies: { modId: number; relationType: number }[]
}

function cfFilters(m: ServerManager, id: string): URLSearchParams {
  const config = m.configOf(id)
  const params = new URLSearchParams({ gameVersion: config.version })
  const loader = CF_LOADER[config.kind]
  if (loader) params.set('modLoaderType', String(loader))
  return params
}

const cfPage = (mod: CfMod) => mod.links?.websiteUrl || `https://www.curseforge.com/minecraft/${mod.slug}`

async function curseforgeSearch(m: ServerManager, id: string, query: string, offset: number): Promise<ModrinthPage> {
  const plugins = isPluginKind(m.configOf(id).kind)
  const params = cfFilters(m, id)
  params.set('gameId', String(CF_GAME))
  params.set('classId', String(plugins ? CF_BUKKIT : CF_MODS))
  params.set('pageSize', String(PAGE))
  // CurseForge serves the first 10,000 results only.
  params.set('index', String(Math.min(offset, 10_000 - PAGE)))
  params.set('sortField', query ? '1' : '2')
  params.set('sortOrder', 'desc')
  if (query) params.set('searchFilter', query)
  // Bukkit plugins aren't tagged with a loader or exact version on CurseForge.
  if (plugins) params.delete('gameVersion')
  const res = await fetchJson<{ data: CfMod[]; pagination: { totalCount: number } }>(`${CURSEFORGE}/mods/search?${params}`)
  return {
    total: Math.min(res.pagination.totalCount, 10_000),
    hits: res.data.map(
      (mod): ModrinthHit => ({
        id: String(mod.id),
        slug: mod.slug,
        title: mod.name,
        description: mod.summary,
        iconUrl: mod.logo?.thumbnailUrl || mod.logo?.url || null,
        downloads: mod.downloadCount,
        author: mod.authors?.[0]?.name ?? '',
        installed: false,
        provider: 'curseforge',
        pageUrl: cfPage(mod),
        external: mod.allowModDistribution === false
      })
    )
  }
}

async function curseforgeFiles(m: ServerManager, id: string, modId: string, pageSize = 50): Promise<CfFile[]> {
  const params = cfFilters(m, id)
  if (isPluginKind(m.configOf(id).kind)) params.delete('gameVersion')
  params.set('pageSize', String(pageSize))
  const res = await fetchJson<{ data: CfFile[] }>(`${CURSEFORGE}/mods/${modId}/files?${params}`)
  return [...res.data].sort((a, b) => b.fileDate.localeCompare(a.fileDate))
}

async function curseforgeFile(m: ServerManager, id: string, modId: string): Promise<Pick> {
  checkId(modId, /^\d{1,10}$/)
  const config = m.configOf(id)
  const [{ data: mod }, files] = await Promise.all([fetchJson<{ data: CfMod }>(`${CURSEFORGE}/mods/${modId}`), curseforgeFiles(m, id, modId)])
  const jars = files.filter((f) => f.fileName.toLowerCase().endsWith('.jar'))
  // A full release when there is one, else the newest beta.
  const file = jars.find((f) => f.releaseType === 1) ?? jars[0]
  if (!file) throw new Error(`${mod.name} has no file for Minecraft ${config.version}${CF_LOADER[config.kind] ? ` and ${config.kind}` : ''} yet.`)
  if (!file.downloadUrl) throw new Error(`${mod.name}’s author only allows downloads from the CurseForge website. Open its page to get it, then drop the file here.`)
  const host = new URL(file.downloadUrl).hostname
  if (!host.endsWith('forgecdn.net')) throw new Error(`${mod.name}’s download isn’t hosted on CurseForge.`)
  return {
    url: file.downloadUrl,
    fileName: safeFileName(file.fileName, `${mod.slug}.jar`),
    title: mod.name,
    sha1: file.hashes.find((h) => h.algo === 1)?.value,
    dependencies: file.dependencies.filter((d) => d.relationType === 3).map((d) => String(d.modId))
  }
}

async function curseforgeProject(m: ServerManager, id: string, modId: string): Promise<AddonProject> {
  checkId(modId, /^\d{1,10}$/)
  const [{ data: mod }, description, files] = await Promise.all([
    fetchJson<{ data: CfMod }>(`${CURSEFORGE}/mods/${modId}`),
    fetchJson<{ data: string }>(`${CURSEFORGE}/mods/${modId}/description`).catch(() => ({ data: '' })),
    curseforgeFiles(m, id, modId, 8).catch(() => [] as CfFile[])
  ])
  const versions = [...new Set((mod.latestFilesIndexes ?? []).map((f) => f.gameVersion))].filter((v) => /^\d/.test(v)).sort(compareLoose)
  const loaderNames: Record<number, string> = { 1: 'forge', 4: 'fabric', 5: 'quilt', 6: 'neoforge' }
  const loaders = [...new Set((mod.latestFilesIndexes ?? []).map((f) => (f.modLoader ? loaderNames[f.modLoader] : undefined)).filter((l): l is string => !!l))]
  return {
    provider: 'curseforge',
    id: String(mod.id),
    title: mod.name,
    author: mod.authors?.map((a) => a.name).join(', ') ?? '',
    description: mod.summary,
    body: description.data || mod.summary,
    iconUrl: mod.logo?.url || mod.logo?.thumbnailUrl || null,
    downloads: mod.downloadCount,
    followers: mod.thumbsUpCount,
    updated: mod.dateModified,
    published: mod.dateReleased,
    categories: (mod.categories ?? []).map((c) => c.name),
    gameVersions: versions,
    loaders,
    gallery: (mod.screenshots ?? []).map((s) => ({ url: s.url, title: s.title })),
    links: [
      { label: 'Source code', url: mod.links?.sourceUrl },
      { label: 'Report a problem', url: mod.links?.issuesUrl },
      { label: 'Wiki', url: mod.links?.wikiUrl }
    ].filter((l): l is { label: string; url: string } => !!l.url),
    recentVersions: files.map((f) => ({
      id: String(f.id),
      name: f.displayName,
      type: f.releaseType === 1 ? 'release' : f.releaseType === 2 ? 'beta' : 'alpha',
      loaders: f.gameVersions.filter((v) => !/^\d/.test(v)).map((v) => v.toLowerCase()),
      gameVersions: f.gameVersions.filter((v) => /^\d/.test(v)),
      date: f.fileDate
    })),
    pageUrl: cfPage(mod)
  }
}

// ------------------------------------------------------------------ Hangar

interface HangarProject {
  id: number
  name: string
  namespace: { owner: string; slug: string }
  description: string
  avatarUrl?: string
  stats: { downloads: number; stars: number }
  category: string
  lastUpdated: string
  createdAt: string
  settings?: { links?: { links: { name: string; url: string }[] }[]; license?: { name?: string; type?: string } }
  supportedPlatforms?: Record<string, string[]>
}

interface HangarVersion {
  id: number
  name: string
  createdAt: string
  channel?: { name: string }
  downloads: Record<string, { fileInfo: { name: string; sha256Hash: string } | null; externalUrl: string | null; downloadUrl: string | null }>
  pluginDependencies?: Record<string, { name: string; projectId: number | string | null; required: boolean }[]>
  platformDependencies?: Record<string, string[]>
}

const hangarPage = (p: HangarProject) => `https://hangar.papermc.io/${p.namespace.owner}/${p.namespace.slug}`

async function hangarSearch(m: ServerManager, id: string, query: string, offset: number): Promise<ModrinthPage> {
  const params = new URLSearchParams({ limit: String(PAGE), offset: String(offset), platform: 'PAPER', version: m.configOf(id).version })
  if (query) {
    params.set('query', query)
    params.set('prioritizeExactMatch', 'true')
  } else params.set('sort', '-downloads')
  const res = await fetchJson<{ pagination: { count: number }; result: HangarProject[] }>(`${HANGAR}/projects?${params}`)
  return {
    total: res.pagination.count,
    hits: res.result.map(
      (p): ModrinthHit => ({
        id: p.namespace.slug,
        slug: p.namespace.slug,
        title: p.name,
        description: p.description,
        iconUrl: p.avatarUrl ?? null,
        downloads: p.stats.downloads,
        author: p.namespace.owner,
        installed: false,
        provider: 'hangar',
        pageUrl: hangarPage(p)
      })
    )
  }
}

async function hangarVersions(m: ServerManager, id: string, slug: string, limit = 10): Promise<HangarVersion[]> {
  const params = new URLSearchParams({ limit: String(limit), offset: '0', platform: 'PAPER', platformVersion: m.configOf(id).version })
  return (await fetchJson<{ result: HangarVersion[] }>(`${HANGAR}/projects/${encodeURIComponent(slug)}/versions?${params}`)).result
}

async function hangarFile(m: ServerManager, id: string, slug: string): Promise<Pick> {
  checkId(slug, /^[A-Za-z0-9_.-]{1,64}$/)
  const [project, versions] = await Promise.all([fetchJson<HangarProject>(`${HANGAR}/projects/${encodeURIComponent(slug)}`), hangarVersions(m, id, slug)])
  // Release channel first.
  const version = versions.find((v) => /^release$/i.test(v.channel?.name ?? '')) ?? versions[0]
  if (!version) throw new Error(`${project.name} has no release for Minecraft ${m.configOf(id).version} yet.`)
  const dl = version.downloads.PAPER
  if (!dl?.downloadUrl || !dl.fileInfo) throw new Error(`${project.name} is downloaded from its author’s own site. Open its page to get it, then drop the file here.`)
  const deps = (version.pluginDependencies?.PAPER ?? []).filter((d) => d.required && d.projectId != null).map((d) => String(d.projectId))
  return {
    url: dl.downloadUrl,
    fileName: safeFileName(dl.fileInfo.name, `${slug}.jar`),
    title: project.name,
    sha256: dl.fileInfo.sha256Hash,
    dependencies: deps
  }
}

async function hangarProject(m: ServerManager, id: string, slug: string): Promise<AddonProject> {
  checkId(slug, /^[A-Za-z0-9_.-]{1,64}$/)
  const [p, page, versions] = await Promise.all([
    fetchJson<HangarProject>(`${HANGAR}/projects/${encodeURIComponent(slug)}`),
    request(`${HANGAR}/pages/main/${encodeURIComponent(slug)}`)
      .then((r) => (r.ok ? r.text() : ''))
      .catch(() => ''),
    hangarVersions(m, id, slug, 8).catch(() => [] as HangarVersion[])
  ])
  const links = (p.settings?.links ?? []).flatMap((g) => g.links).filter((l) => /^https?:/.test(l.url))
  return {
    provider: 'hangar',
    id: p.namespace.slug,
    title: p.name,
    author: p.namespace.owner,
    description: p.description,
    body: page || p.description,
    iconUrl: p.avatarUrl ?? null,
    downloads: p.stats.downloads,
    followers: p.stats.stars,
    updated: p.lastUpdated,
    published: p.createdAt,
    categories: [p.category.replace(/_/g, ' ')],
    gameVersions: (p.supportedPlatforms?.PAPER ?? []).sort(compareLoose),
    loaders: Object.keys(p.supportedPlatforms ?? {}).map((k) => k.toLowerCase()),
    gallery: [],
    links: links.map((l) => ({ label: l.name, url: l.url })),
    recentVersions: versions.map((v) => ({
      id: String(v.id),
      name: v.name,
      type: v.channel?.name?.toLowerCase() === 'release' ? 'release' : v.channel?.name?.toLowerCase(),
      loaders: Object.keys(v.downloads).map((k) => k.toLowerCase()),
      gameVersions: v.platformDependencies?.PAPER ?? [],
      date: v.createdAt
    })),
    license: p.settings?.license?.name || p.settings?.license?.type,
    pageUrl: hangarPage(p)
  }
}

// ------------------------------------------------------------------ SpigotMC (Spiget)

interface SpigetResource {
  id: number
  name: string
  tag: string
  downloads: number
  external: boolean
  premium: boolean
  icon?: { url?: string; data?: string }
  file?: { type: string; externalUrl?: string }
  testedVersions?: string[]
  author?: { id: number }
  description?: string
  updateDate?: number
  releaseDate?: number
  likes?: number
  sourceCodeLink?: string
  links?: Record<string, string>
  version?: { id: number }
}

const SPIGET_FIELDS = 'id,name,tag,downloads,external,premium,icon,file,testedVersions,author,updateDate,releaseDate,likes,version'
const spigotPage = (r: { id: number }) => `https://www.spigotmc.org/resources/${r.id}/`
/** Spiget sends icons inline, so they show even where spigotmc.org is blocked. */
const spigetIcon = (r: SpigetResource) => (r.icon?.data ? `data:image/png;base64,${r.icon.data}` : null)

async function spigetSearch(query: string, offset: number): Promise<ModrinthPage> {
  const page = Math.floor(offset / PAGE) + 1
  const params = new URLSearchParams({ size: String(PAGE), page: String(page), sort: '-downloads', fields: SPIGET_FIELDS })
  const url = query ? `${SPIGET}/search/resources/${encodeURIComponent(query)}?field=name&${params}` : `${SPIGET}/resources/free?${params}`
  const res = await request(url, { headers: { Accept: 'application/json' } })
  // Spiget answers a search with no results as "not found".
  if (res.status === 404) return { hits: [], total: 0 }
  if (!res.ok) throw new Error(`SpigotMC’s catalog answered ${res.status}.`)
  const list = (await res.json()) as SpigetResource[]
  const pages = Number(res.headers.get('x-page-count')) || page
  return {
    total: Math.max(offset + list.length, pages * PAGE),
    hits: list.map(
      (r): ModrinthHit => ({
        id: String(r.id),
        slug: String(r.id),
        title: r.name,
        description: r.tag,
        iconUrl: spigetIcon(r),
        downloads: r.downloads,
        author: '',
        installed: false,
        provider: 'spigot',
        pageUrl: spigotPage(r),
        external: r.external || r.premium || r.file?.type === 'external'
      })
    )
  }
}

async function spigetFile(resourceId: string): Promise<Pick> {
  checkId(resourceId, /^\d{1,9}$/)
  const r = await fetchJson<SpigetResource>(`${SPIGET}/resources/${resourceId}?fields=${SPIGET_FIELDS}`)
  if (r.premium) throw new Error(`${r.name} is a paid plugin. Buy it on SpigotMC, then drop the file here.`)
  if (r.external || r.file?.type === 'external') throw new Error(`${r.name} is downloaded from its author’s own site. Open its page to get it, then drop the file here.`)
  const version = await fetchJson<{ name: string }>(`${SPIGET}/resources/${resourceId}/versions/latest`).catch(() => null)
  const base = r.name.replace(/[^A-Za-z0-9_.-]+/g, '-').replace(/^-+|-+$/g, '') || `plugin-${resourceId}`
  return {
    url: `${SPIGET}/resources/${resourceId}/download`,
    fileName: safeFileName(`${base}${version?.name ? `-${version.name.replace(/[^A-Za-z0-9_.-]+/g, '')}` : ''}.jar`, `plugin-${resourceId}.jar`),
    title: r.name,
    dependencies: []
  }
}

async function spigetProject(resourceId: string): Promise<AddonProject> {
  checkId(resourceId, /^\d{1,9}$/)
  const [r, author] = await Promise.all([
    fetchJson<SpigetResource>(`${SPIGET}/resources/${resourceId}?fields=${SPIGET_FIELDS},description,sourceCodeLink,links`),
    fetchJson<{ name: string }>(`${SPIGET}/resources/${resourceId}/author`).catch(() => null)
  ])
  const body = r.description ? Buffer.from(r.description, 'base64').toString('utf8') : r.tag
  const when = (s?: number) => (s ? new Date(s * 1000).toISOString() : undefined)
  return {
    provider: 'spigot',
    id: String(r.id),
    title: r.name,
    author: author?.name ?? '',
    description: r.tag,
    body,
    iconUrl: spigetIcon(r),
    downloads: r.downloads,
    followers: r.likes,
    updated: when(r.updateDate),
    published: when(r.releaseDate),
    categories: [],
    gameVersions: r.testedVersions ?? [],
    loaders: ['spigot'],
    gallery: [],
    links: [{ label: 'Source code', url: r.sourceCodeLink }].filter((l): l is { label: string; url: string } => !!l.url && /^https?:/.test(l.url)),
    recentVersions: [],
    pageUrl: spigotPage(r)
  }
}

/** Minecraft versions oldest to newest, for "1.16 – 1.21" ranges. */
function compareLoose(a: string, b: string): number {
  const pa = a.split(/[.-]/).map((x) => Number(x) || 0)
  const pb = b.split(/[.-]/).map((x) => Number(x) || 0)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (d) return d
  }
  return 0
}
