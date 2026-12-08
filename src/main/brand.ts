import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ServerKind } from '@shared/types'
import { fetchBuffer, fetchJson } from './http'

// The official icons, fetched from their owners the way launchers do, then kept
// on disk. They aren't shipped inside the app.

export type Brand = ServerKind | 'playit' | 'modrinth' | 'snapshot' | 'curseforge' | 'hangar'

interface Manifest {
  latest: { release: string }
  versions: { id: string; url: string }[]
}

const SOURCES: Record<Brand, () => Promise<Buffer>> = {
  // Minecraft's own game icon, the grass block, from Mojang's asset server.
  vanilla: () => mojangIcon('icons/icon_256x256.png'),
  // The crafting table Mojang uses for snapshots, from the same asset index.
  snapshot: () => mojangIcon('icons/snapshot/icon_256x256.png'),
  quilt: () => fetchBuffer('https://github.com/QuiltMC.png?size=256'),
  paper: () => fetchBuffer('https://assets.papermc.io/brand/papermc_logo.512.png'),
  // Folia and Hangar are PaperMC's own projects and use its mark.
  folia: () => fetchBuffer('https://assets.papermc.io/brand/papermc_logo.512.png'),
  hangar: () => fetchBuffer('https://assets.papermc.io/brand/papermc_logo.512.png'),
  purpur: () => fetchBuffer('https://github.com/PurpurMC.png?size=256'),
  spigot: () => fetchBuffer('https://github.com/SpigotMC.png?size=256'),
  curseforge: () => fetchBuffer('https://github.com/curseforge.png?size=256'),
  fabric: () => fetchBuffer('https://fabricmc.net/assets/logo.png'),
  // The anvil from MinecraftForge's official GitHub organization.
  forge: () => fetchBuffer('https://avatars.githubusercontent.com/u/1390178?s=256&v=4'),
  neoforge: () => fetchBuffer('https://neoforged.net/img/authors/neoforged.png'),
  // Modrinth's green wrench mark, from its official GitHub organization.
  modrinth: () => fetchBuffer('https://avatars.githubusercontent.com/u/67560307?s=128&v=4'),
  // playit's wordmark for dark backgrounds, from its own app, pinned to a release.
  playit: () => fetchBuffer('https://raw.githubusercontent.com/playit-cloud/playit-agent/v2.0.2/packages/playit-gui/assets/images/logo-wordmark@2x.png')
}

async function mojangIcon(key: string): Promise<Buffer> {
  const manifest = await fetchJson<Manifest>('https://piston-meta.mojang.com/mc/game/version_manifest_v2.json')
  const latest = manifest.versions.find((v) => v.id === manifest.latest.release)!
  const version = await fetchJson<{ assetIndex: { url: string } }>(latest.url)
  const index = await fetchJson<{ objects: Record<string, { hash: string }> }>(version.assetIndex.url)
  const hash = index.objects[key]?.hash
  if (!hash) throw new Error('Minecraft icon not found')
  const data = await fetchBuffer(`https://resources.download.minecraft.net/${hash.slice(0, 2)}/${hash}`)
  if (createHash('sha1').update(data).digest('hex') !== hash) throw new Error('Minecraft icon was damaged')
  return data
}

const inflight = new Map<Brand, Promise<Buffer>>()

/** PNG or JPEG only: anything else is refused rather than shown. */
export function imageType(data: Buffer): 'image/png' | 'image/jpeg' | null {
  if (data.subarray(1, 4).toString() === 'PNG') return 'image/png'
  if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'image/jpeg'
  return null
}

export function brandIcon(cacheDir: string, brand: Brand): Promise<Buffer> {
  const running = inflight.get(brand)
  if (running) return running
  const file = join(cacheDir, `${brand}.img`)
  const job = readFile(file)
    .catch(async () => {
      const data = await SOURCES[brand]()
      if (!imageType(data)) throw new Error('Not an image')
      await mkdir(cacheDir, { recursive: true })
      await writeFile(file, data)
      return data
    })
    .finally(() => inflight.delete(brand))
  inflight.set(brand, job)
  return job
}

export function isBrand(v: string): v is Brand {
  return v in SOURCES
}
