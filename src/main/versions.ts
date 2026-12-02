import type { ServerKind, VersionOption } from '@shared/types'
import { fetchJson, fetchText } from './http'

// Each download source lives here, so an API change touches one file.

const MOJANG_MANIFEST = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json'
const PAPER_API = 'https://fill.papermc.io/v3/projects/paper'
const FABRIC_META = 'https://meta.fabricmc.net/v2'
const FORGE_PROMOS = 'https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json'
const FORGE_MAVEN = 'https://maven.minecraftforge.net/net/minecraftforge/forge'
const NEO_VERSIONS = 'https://maven.neoforged.net/api/maven/versions/releases/net/neoforged/neoforge'
const NEO_MAVEN = 'https://maven.neoforged.net/releases/net/neoforged/neoforge'

/** Newest first: compares dotted versions number by number. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number)
  const pb = b.split('.').map(Number)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pb[i] ?? 0) - (pa[i] ?? 0)
    if (d) return d
  }
  return 0
}

/** Forge and NeoForge only use the args-file launch from Minecraft 1.17 on, which is what the app supports. */
function isModern(mc: string): boolean {
  const [a, b] = mc.split('.').map(Number)
  return a >= 26 || (a === 1 && b >= 17)
}

/**
 * NeoForge numbers releases after the Minecraft version: 21.1.77 is for 1.21.1, and
 * since Minecraft's year-based versions, 26.3.0.118 is for 26.3.
 */
export function neoForgeMinecraft(v: string): string {
  const parts = v.split('.')
  if (Number(parts[0]) >= 26) {
    const mc = parts.slice(0, -1)
    if (mc.at(-1) === '0') mc.pop()
    return mc.join('.')
  }
  return parts[1] === '0' ? `1.${parts[0]}` : `1.${parts[0]}.${parts[1]}`
}

async function forgePromos(): Promise<Record<string, string>> {
  return (await cached('forge', () => fetchJson<{ promos: Record<string, string> }>(FORGE_PROMOS))).promos
}

async function neoVersions(): Promise<string[]> {
  const list = await cached('neoforge', () =>
    fetchJson<{ versions: string[] }>(NEO_VERSIONS).catch(async () => {
      // NeoForge's own version API has no mirror; its Maven listing does.
      const xml = await fetchText(`${NEO_MAVEN}/maven-metadata.xml`)
      return { versions: [...xml.matchAll(/<version>([^<]+)<\/version>/g)].map((m) => m[1]) }
    })
  )
  return list.versions.filter((v) => /^[\d.]+$/.test(v))
}

interface FabricGame {
  version: string
  stable: boolean
}

interface FabricComponent {
  version: string
  stable: boolean
}

interface MojangManifest {
  latest: { release: string }
  versions: { id: string; type: string; url: string; sha1: string }[]
}

interface MojangVersion {
  downloads: { server?: { url: string; sha1: string; size: number } }
  javaVersion?: { majorVersion: number }
}

interface PaperProject {
  versions: Record<string, string[]>
}

interface PaperVersion {
  version: { java: { version: { minimum: number }; flags: { recommended: string[] } } }
}

interface PaperBuild {
  id: number
  channel: string
  downloads: Record<string, { name: string; checksums: { sha256: string }; size: number; url: string }>
}

export interface ServerDownload {
  url: string
  fileName: string
  size: number
  sha1?: string
  sha256?: string
  javaMajor: number
  jvmFlags: string[]
  build?: number
  loader?: string
  /** The download is an installer to run with --installServer, which writes this launch file. */
  installer?: { argsFile: string }
}

const CACHE_MS = 10 * 60_000
const cache = new Map<string, { at: number; value: unknown }>()

async function cached<T>(key: string, load: () => Promise<T>): Promise<T> {
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value as T
  const value = await load()
  cache.set(key, { at: Date.now(), value })
  return value
}

const isStable = (id: string): boolean => /^\d+(\.\d+)*$/.test(id)

export async function listVersions(kind: ServerKind): Promise<VersionOption[]> {
  if (kind === 'vanilla') {
    const manifest = await cached('mojang', () => fetchJson<MojangManifest>(MOJANG_MANIFEST))
    return manifest.versions
      .filter((v) => v.type === 'release')
      .map((v) => ({ id: v.id, latest: v.id === manifest.latest.release }))
  }
  if (kind === 'fabric') {
    const games = await cached('fabric-game', () => fetchJson<FabricGame[]>(`${FABRIC_META}/versions/game`))
    return games.filter((g) => g.stable).map((g, i) => ({ id: g.version, latest: i === 0 }))
  }
  if (kind === 'forge') {
    const mcs = new Set(Object.keys(await forgePromos()).map((k) => k.replace(/-(latest|recommended)$/, '')))
    return [...mcs].filter(isModern).sort(compareVersions).map((id, i) => ({ id, latest: i === 0 }))
  }
  if (kind === 'neoforge') {
    const mcs = new Set((await neoVersions()).map(neoForgeMinecraft))
    return [...mcs].filter(isModern).sort(compareVersions).map((id, i) => ({ id, latest: i === 0 }))
  }
  const project = await cached('paper', () => fetchJson<PaperProject>(PAPER_API))
  const ids = Object.values(project.versions).flat().filter(isStable)
  return ids.map((id, i) => ({ id, latest: i === 0 }))
}

async function mojangVersion(version: string): Promise<MojangVersion> {
  const manifest = await cached('mojang', () => fetchJson<MojangManifest>(MOJANG_MANIFEST))
  const entry = manifest.versions.find((v) => v.id === version)
  if (!entry) throw new Error(`Minecraft ${version} wasn't found.`)
  return fetchJson<MojangVersion>(entry.url)
}

export async function resolveServerDownload(kind: ServerKind, version: string): Promise<ServerDownload> {
  if (kind === 'forge' || kind === 'neoforge') {
    let url: string
    let loader: string
    let argsFile: string
    if (kind === 'forge') {
      const promos = await forgePromos()
      const fv = promos[`${version}-recommended`] ?? promos[`${version}-latest`]
      if (!fv) throw new Error(`Forge has no release for Minecraft ${version}.`)
      const full = `${version}-${fv}`
      url = `${FORGE_MAVEN}/${full}/forge-${full}-installer.jar`
      loader = fv
      argsFile = `libraries/net/minecraftforge/forge/${full}/unix_args.txt`
    } else {
      const nv = (await neoVersions()).filter((v) => neoForgeMinecraft(v) === version).sort(compareVersions)[0]
      if (!nv) throw new Error(`NeoForge has no release for Minecraft ${version}.`)
      url = `${NEO_MAVEN}/${nv}/neoforge-${nv}-installer.jar`
      loader = nv
      argsFile = `libraries/net/neoforged/neoforge/${nv}/unix_args.txt`
    }
    const [detail, sha256] = await Promise.all([mojangVersion(version), fetchText(`${url}.sha256`)])
    return {
      url,
      fileName: 'installer.jar',
      size: 0,
      sha256: sha256.trim().split(/\s+/)[0],
      javaMajor: detail.javaVersion?.majorVersion ?? 17,
      jvmFlags: [],
      loader,
      installer: { argsFile }
    }
  }

  if (kind === 'fabric') {
    const [detail, loaders, installers] = await Promise.all([
      mojangVersion(version),
      cached('fabric-loader', () => fetchJson<FabricComponent[]>(`${FABRIC_META}/versions/loader`)),
      cached('fabric-installer', () => fetchJson<FabricComponent[]>(`${FABRIC_META}/versions/installer`))
    ])
    const loader = loaders.find((l) => l.stable)?.version
    const installer = installers.find((i) => i.stable)?.version
    if (!loader || !installer) throw new Error('Fabric has no stable release right now.')
    const v = encodeURIComponent(version)
    return {
      // Fabric's launcher downloads the official server into server.jar itself, so it needs another name.
      url: `${FABRIC_META}/versions/loader/${v}/${loader}/${installer}/server/jar`,
      fileName: 'fabric-server-launch.jar',
      size: 0,
      javaMajor: detail.javaVersion?.majorVersion ?? 8,
      jvmFlags: [],
      loader
    }
  }

  if (kind === 'vanilla') {
    const detail = await mojangVersion(version)
    const server = detail.downloads.server
    if (!server) throw new Error(`Minecraft ${version} has no official server download.`)
    return {
      url: server.url,
      fileName: 'server.jar',
      size: server.size,
      sha1: server.sha1,
      javaMajor: detail.javaVersion?.majorVersion ?? 8,
      jvmFlags: []
    }
  }

  const info = await fetchJson<PaperVersion>(`${PAPER_API}/versions/${encodeURIComponent(version)}`)
  const build = await fetchJson<PaperBuild>(`${PAPER_API}/versions/${encodeURIComponent(version)}/builds/latest`)
  const file = build.downloads['server:default']
  if (!file) throw new Error(`Paper has no server download for ${version} yet.`)
  return {
    url: file.url,
    fileName: 'server.jar',
    size: file.size,
    sha256: file.checksums.sha256,
    javaMajor: info.version.java.version.minimum,
    jvmFlags: info.version.java.flags.recommended,
    build: build.id
  }
}
