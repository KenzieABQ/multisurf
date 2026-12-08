import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { request } from './http'

// Player skins straight from Mojang, the same place the game and the server get
// them. The interface crops the face from the texture; this only fetches and caches.

const DAY = 24 * 60 * 60_000
const names = new Map<string, { uuid: string | null; at: number }>()
const inflight = new Map<string, Promise<Buffer | null>>()

const UUID = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i
const NAME = /^[A-Za-z0-9_]{2,16}$/

async function json<T>(url: string): Promise<T | null> {
  // Through request(): mirrors and the relay when Mojang is blocked.
  const res = await request(url, { timeoutMs: 10_000 })
  if (res.status === 204 || res.status === 404) return null
  if (!res.ok) throw new Error(`Mojang answered ${res.status}`)
  return (await res.json()) as T
}

async function uuidFor(player: string): Promise<string | null> {
  if (UUID.test(player)) return player.replace(/-/g, '').toLowerCase()
  if (!NAME.test(player)) return null
  const key = player.toLowerCase()
  const hit = names.get(key)
  if (hit && Date.now() - hit.at < DAY) return hit.uuid
  const profile = await json<{ id: string }>(`https://api.mojang.com/users/profiles/minecraft/${encodeURIComponent(player)}`)
  const uuid = profile?.id ?? null
  names.set(key, { uuid, at: Date.now() })
  return uuid
}

async function download(uuid: string): Promise<Buffer | null> {
  const profile = await json<{ properties: { name: string; value: string }[] }>(`https://sessionserver.mojang.com/session/minecraft/profile/${uuid}`)
  const textures = profile?.properties.find((p) => p.name === 'textures')?.value
  if (!textures) return null
  const url = (JSON.parse(Buffer.from(textures, 'base64').toString('utf8')) as { textures?: { SKIN?: { url?: string } } }).textures?.SKIN?.url
  // Accounts using the default skin have none to fetch.
  if (!url) return null
  const parsed = new URL(url.replace(/^http:/, 'https:'))
  if (parsed.hostname !== 'textures.minecraft.net') return null
  const res = await request(parsed.toString(), { timeoutMs: 10_000 })
  if (!res.ok) return null
  const png = Buffer.from(await res.arrayBuffer())
  return png.subarray(1, 4).toString() === 'PNG' ? png : null
}

/** A player's skin texture as PNG, or null when they have none or don't exist. Cached for a day. */
export function playerSkin(cacheDir: string, player: string): Promise<Buffer | null> {
  const key = player.toLowerCase()
  const running = inflight.get(key)
  if (running) return running
  // Mojang refuses or is blocked (it also turns away the relay): mc-heads.net serves the
  // same skin textures, and the relay can reach it.
  const job = fromMojang(cacheDir, player)
    .catch(() => fromMirror(player))
    .finally(() => inflight.delete(key))
  inflight.set(key, job)
  return job
}

async function fromMirror(player: string): Promise<Buffer | null> {
  if (!UUID.test(player) && !NAME.test(player)) return null
  const res = await request(`https://mc-heads.net/skin/${encodeURIComponent(player)}`, { timeoutMs: 10_000 })
  if (!res.ok) return null
  const png = Buffer.from(await res.arrayBuffer())
  return png.subarray(1, 4).toString() === 'PNG' ? png : null
}

function fromMojang(cacheDir: string, player: string): Promise<Buffer | null> {
  return (async () => {
    const uuid = await uuidFor(player)
    if (!uuid) return null
    const file = join(cacheDir, `${uuid}.png`)
    try {
      if (Date.now() - (await stat(file)).mtimeMs < DAY) return await readFile(file)
    } catch {
      // Not cached yet.
    }
    const png = await download(uuid)
    if (png) {
      await mkdir(cacheDir, { recursive: true })
      await writeFile(file, png)
    }
    return png
  })()
}
