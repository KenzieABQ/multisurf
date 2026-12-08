import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs))
}

export function formatMemory(mb: number): string {
  return mb % 1024 === 0 ? `${mb / 1024} GB` : `${(mb / 1024).toFixed(1)} GB`
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  if (bytes < 1024 ** 3) return `${Math.round(bytes / 1024 / 1024)} MB`
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`
}

export function formatUptime(startedAt: number, now: number): string {
  const s = Math.max(0, Math.floor((now - startedAt) / 1000))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  if (h > 0) return `${h} h ${m} min`
  if (m > 0) return `${m} min`
  return 'under a minute'
}

/** "Today at 13:05", "Yesterday at 09:12", or "12 Nov at 18:40". */
export function formatWhen(time: number, now = Date.now()): string {
  const d = new Date(time)
  const clock = d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
  const day = new Date(now)
  day.setHours(0, 0, 0, 0)
  if (time >= day.getTime()) return `Today at ${clock}`
  if (time >= day.getTime() - 86_400_000) return `Yesterday at ${clock}`
  const sameYear = d.getFullYear() === new Date(now).getFullYear()
  const date = d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: sameYear ? undefined : 'numeric' })
  return `${date} at ${clock}`
}

export function formatAgo(time: number, now = Date.now()): string {
  const min = Math.round((now - time) / 60_000)
  if (min < 1) return 'just now'
  if (min < 60) return `${min} min ago`
  const h = Math.round(min / 60)
  if (h < 24) return `${h} h ago`
  return formatWhen(time, now)
}

export function errorMessage(err: unknown): string {
  const text = err instanceof Error ? err.message : String(err)
  // Electron prefixes errors that cross the bridge. People don't need that part.
  return text.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}

// Launcher additions.

export function formatDate(iso: string): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
}

/** "/Users/me/Library/…/minecraft" → "~/Library/…/minecraft" */
export function tildify(path: string): string {
  return path.replace(/^\/Users\/[^/]+/, '~')
}

const RELAY = 'https://multisurf-relay.multisurf.workers.dev'

/** Where to try a catalog's picture next when it doesn't load (a blocked host): a public mirror, then Multisurf's relay. */
/** The next place to load a catalog picture from when its host is blocked, or null. */
export function nextImageSource(src: string): string | null {
  if (src.startsWith('https://cdn.modrinth.com/')) return src.replace('https://cdn.modrinth.com/', 'https://mod.mcimirror.top/')
  if (src.startsWith('https://mod.mcimirror.top/data/')) return src.replace('https://mod.mcimirror.top/', `${RELAY}/`)
  for (const host of ['media.forgecdn.net', 'hangarcdn.papermc.io']) {
    if (src.startsWith(`https://${host}/`)) return src.replace(`https://${host}/`, `${RELAY}/h/${host}/`)
  }
  return null
}

/**
 * An add-on picture's onError. Some school and work networks block the catalogs' image
 * hosts, so this loads the same file from a mirror or Multisurf's relay instead.
 */
export function modrinthImageFallback(e: { currentTarget: HTMLImageElement }): void {
  const img = e.currentTarget
  const next = nextImageSource(img.getAttribute('src') ?? '')
  if (next) img.src = next
}
