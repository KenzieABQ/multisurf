// Fallbacks for networks that block or break Minecraft's download sites (school and
// work networks often do). Requests go to the official site first; only when that
// fails do they try a public mirror of the same files: BMCLAPI for Mojang, Fabric,
// Quilt, Forge and NeoForge, MCIM for Modrinth, and Aliyun for Maven Central.
// Downloads stay checked against the hashes in the official metadata.
// The same table lives in the app's src-tauri/src/mirrors.rs.

const BMCLAPI = 'https://bmclapi2.bangbang93.com'
const MCIM = 'https://mod.mcimirror.top'
/** Multisurf's own relay (relay/worker.js) for Modrinth, Mojang, Paper and the mod
 *  loaders. MCIM's file mirror only redirects back to cdn.modrinth.com and BMCLAPI
 *  sometimes sends requests back to Mojang, so on a network that blocks games this
 *  relay is what gets files through. Same value in src-tauri/src/mirrors.rs. */
export const RELAY: string = 'https://multisurf-relay.multisurf.workers.dev'
const relay = (rest: string) => (RELAY ? [`${RELAY.replace(/\/+$/, '')}${rest}`] : [])
/** The game hosts the relay serves under /h/<host>/ (relay/worker.js GAME_HOSTS). */
const RELAYED_GAME_HOSTS = new Set([
  'piston-meta.mojang.com',
  'piston-data.mojang.com',
  'launcher.mojang.com',
  'launchermeta.mojang.com',
  'resources.download.minecraft.net',
  'libraries.minecraft.net',
  'meta.fabricmc.net',
  'maven.fabricmc.net',
  'meta.quiltmc.org',
  'maven.quiltmc.org',
  'maven.minecraftforge.net',
  'files.minecraftforge.net',
  'maven.neoforged.net',
  'fill.papermc.io',
  'fill-data.papermc.io',
  // Add-on catalogs and the other server types (addon-providers.ts, versions.ts).
  'mod.mcimirror.top',
  'edge.forgecdn.net',
  'media.forgecdn.net',
  'mediafilez.forgecdn.net',
  'hangar.papermc.io',
  'hangarcdn.papermc.io',
  'api.spiget.org',
  'cdn.spiget.org',
  'api.purpurmc.org',
  'hub.spigotmc.org',
  'api.mojang.com',
  'sessionserver.mojang.com',
  'textures.minecraft.net',
  'api.minecraftservices.com',
  'mc-heads.net'
])

/** Mirror URLs for the same file, best first. Empty when there's no mirror. The relay
 *  goes last for game hosts: BMCLAPI is free to use, the relay has a daily allowance. */
export function mirrorsOf(url: string): string[] {
  const list = publicMirrorsOf(url)
  try {
    const u = new URL(url)
    if (u.protocol === 'https:' && RELAYED_GAME_HOSTS.has(u.hostname)) list.push(...relay(`/h/${u.hostname}${u.pathname}${u.search}`))
  } catch {
    // Not a URL: no mirrors.
  }
  return list
}

function publicMirrorsOf(url: string): string[] {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return []
  }
  if (u.protocol !== 'https:') return []
  const path = u.pathname
  const rest = path + u.search
  const strip = (prefix: string, base: string) => (path.startsWith(prefix) ? [`${base}${path.slice(prefix.length)}${u.search}`] : [])
  switch (u.hostname) {
    case 'piston-meta.mojang.com':
    case 'piston-data.mojang.com':
    case 'launcher.mojang.com':
    case 'launchermeta.mojang.com':
      return [`${BMCLAPI}${rest}`]
    case 'resources.download.minecraft.net':
      return [`${BMCLAPI}/assets${rest}`]
    case 'libraries.minecraft.net':
    case 'maven.fabricmc.net':
    case 'maven.minecraftforge.net':
      return [`${BMCLAPI}/maven${rest}`]
    case 'files.minecraftforge.net':
      return path.startsWith('/maven/') ? strip('/maven', `${BMCLAPI}/maven`) : [`${BMCLAPI}/maven${rest}`]
    case 'maven.neoforged.net':
      return strip('/releases', `${BMCLAPI}/maven`)
    case 'maven.quiltmc.org':
      return strip('/repository/release', `${BMCLAPI}/maven`)
    case 'meta.fabricmc.net':
      return [`${BMCLAPI}/fabric-meta${rest}`]
    case 'meta.quiltmc.org':
      return [`${BMCLAPI}/quilt-meta${rest}`]
    case 'api.modrinth.com':
      return [...relay(rest), `${MCIM}/modrinth${rest}`]
    case 'cdn.modrinth.com':
      return [...relay(rest), `${MCIM}${rest}`]
    case 'edge.forgecdn.net':
      return [`https://mediafilez.forgecdn.net${rest}`]
    case 'repo1.maven.org':
    case 'repo.maven.apache.org':
      return strip('/maven2', 'https://maven.aliyun.com/repository/central')
    default:
      return []
  }
}

/** Where downloads come from, chosen in the app's Settings › Launcher › Downloads:
 *  'auto' (official, a mirror when that fails), 'official' (never a mirror) or 'mirror'
 *  (mirrors first). The app passes it at start and sends `downloads:source` on a change. */
export type DownloadSource = 'auto' | 'official' | 'mirror'

let source: DownloadSource = parseSource(process.env.MULTISURF_DOWNLOAD_SOURCE)

function parseSource(value: unknown): DownloadSource {
  return value === 'official' || value === 'mirror' ? value : 'auto'
}

export function setDownloadSource(value: unknown): DownloadSource {
  source = parseSource(value)
  return source
}

/** Hosts that failed recently go last, so the next file doesn't wait out the same
 *  block again (a filter that drops connections costs a timeout per try). Forgotten
 *  after a while, or as soon as the host answers. Same as src-tauri/src/mirrors.rs. */
const failed = new Map<string, number>()
const FORGET_MS = 10 * 60 * 1000
const hostOf = (url: string) => {
  try {
    return new URL(url).hostname
  } catch {
    return ''
  }
}
const recentlyFailed = (url: string) => {
  const at = failed.get(hostOf(url))
  return at !== undefined && Date.now() - at < FORGET_MS
}
export function noteFailure(url: string): void {
  const host = hostOf(url)
  if (host) failed.set(host, Date.now())
}
export function noteSuccess(url: string): void {
  failed.delete(hostOf(url))
}

/** Every place to get `url` from, in the order to try them. */
export function candidatesOf(url: string, noMirrors = false): string[] {
  if (noMirrors || source === 'official') return [url]
  const mirrors = mirrorsOf(url)
  if (source === 'mirror') return [...mirrors, url]
  const all = [url, ...mirrors]
  return [...all.filter((c) => !recentlyFailed(c)), ...all.filter(recentlyFailed)]
}

/** A refusal, a server error, or a filter's own web page instead of the file. */
export function worthRetrying(status: number, contentType: string | null): boolean {
  if ([403, 407, 429, 451].includes(status) || status >= 500) return true
  return status >= 200 && status < 300 && !!contentType?.startsWith('text/html')
}
