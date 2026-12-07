// Fallbacks for networks that block or break Minecraft's download sites (school and
// work networks often do). Requests go to the official site first; only when that
// fails do they try a public mirror of the same files: BMCLAPI for Mojang, Fabric,
// Quilt, Forge and NeoForge, MCIM for Modrinth, and Aliyun for Maven Central.
// Downloads stay checked against the hashes in the official metadata.
// The same table lives in the app's src-tauri/src/mirrors.rs.

const BMCLAPI = 'https://bmclapi2.bangbang93.com'
const MCIM = 'https://mod.mcimirror.top'

/** Mirror URLs for the same file, best first. Empty when there's no mirror. */
export function mirrorsOf(url: string): string[] {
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
      return [`${MCIM}/modrinth${rest}`]
    case 'cdn.modrinth.com':
      return [`${MCIM}${rest}`]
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

/** Every place to get `url` from, in the order to try them. */
export function candidatesOf(url: string, noMirrors = false): string[] {
  if (noMirrors || source === 'official') return [url]
  const mirrors = mirrorsOf(url)
  return source === 'mirror' ? [...mirrors, url] : [url, ...mirrors]
}

/** A refusal, a server error, or a filter's own web page instead of the file. */
export function worthRetrying(status: number, contentType: string | null): boolean {
  if ([403, 407, 429, 451].includes(status) || status >= 500) return true
  return status >= 200 && status < 300 && !!contentType?.startsWith('text/html')
}
