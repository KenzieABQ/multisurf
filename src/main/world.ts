import { cp, mkdir, rename, rm } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import type { NewWorldOptions, WorldInfo } from '@shared/types'
import type { BackupService } from './backups'
import { exists, findLevelDir, folderSize, mtimeOf, unzip, zipFolders } from './files'
import type { ServerManager } from './server-manager'

const DIMENSIONS = ['', '_nether', '_the_end'] as const
export const LEVEL_TYPES = ['minecraft:normal', 'minecraft:flat', 'minecraft:large_biomes', 'minecraft:amplified']

export async function levelName(m: ServerManager, id: string): Promise<string> {
  const name = (await m.readProperties(id)).get('level-name')?.trim() || 'world'
  // Never let a hand-edited setting point outside the server folder.
  return /^[\w .-]+$/.test(name) && !name.includes('..') ? name : 'world'
}

/**
 * The folders that make up the world. Vanilla and Fabric keep the Nether and the End
 * inside the main folder; Paper splits them into world_nether and world_the_end.
 */
export async function worldFolders(m: ServerManager, id: string): Promise<string[]> {
  const base = await levelName(m, id)
  const folder = m.folderOf(id)
  const found: string[] = []
  for (const suffix of DIMENSIONS) {
    if (await exists(join(folder, base + suffix))) found.push(base + suffix)
  }
  return found
}

export async function getWorld(m: ServerManager, id: string): Promise<WorldInfo> {
  const name = await levelName(m, id)
  const props = await m.readProperties(id)
  const folders = await worldFolders(m, id)
  const sizes = await Promise.all(folders.map((f) => folderSize(join(m.folderOf(id), f))))
  return {
    levelName: name,
    exists: folders.length > 0,
    sizeBytes: sizes.reduce((a, b) => a + b, 0),
    lastSaved: await mtimeOf(join(m.folderOf(id), name, 'level.dat')),
    seed: props.get('level-seed') ?? '',
    levelType: props.get('level-type') ?? 'minecraft:normal'
  }
}

export async function exportWorld(m: ServerManager, id: string, dest: string): Promise<void> {
  const folders = await worldFolders(m, id)
  if (!folders.length) throw new Error('There’s no world yet. Start the server once to create one.')
  await m.withSavesPaused(id, 'Exporting world', async () => {
    const tmp = `${dest}.part`
    await rm(tmp, { force: true })
    await zipFolders(m.folderOf(id), folders, tmp)
    await rename(tmp, dest)
  })
}

/** Moves the current world to the Trash after backing it up. */
async function clearWorld(m: ServerManager, backups: BackupService, id: string, reason: 'before-import' | 'before-reset'): Promise<void> {
  const folders = await worldFolders(m, id)
  if (!folders.length) return
  await backups.create(id, reason)
  for (const f of folders) await m.opts.trash(join(m.folderOf(id), f))
}

export async function importWorld(m: ServerManager, backups: BackupService, id: string, source: string): Promise<void> {
  m.assertStopped(id, 'import a world')
  const folder = m.folderOf(id)
  const scratch = join(m.opts.root, 'tmp', `import-${Date.now()}`)
  m.setTask(id, 'Importing world')
  try {
    let searchRoot = source
    if (source.toLowerCase().endsWith('.zip')) {
      await mkdir(scratch, { recursive: true })
      await unzip(source, scratch)
      searchRoot = scratch
    }
    const levelDir = await findLevelDir(searchRoot)
    if (!levelDir) throw new Error('That doesn’t look like a Minecraft world. A world folder contains a file called level.dat.')

    await clearWorld(m, backups, id, 'before-import')
    const base = await levelName(m, id)
    const fromZip = searchRoot === scratch
    const place = async (from: string, to: string) =>
      fromZip ? rename(from, join(folder, to)) : cp(from, join(folder, to), { recursive: true })

    await place(levelDir, base)
    // Bring along Paper-style Nether and End folders that sit next to the world.
    const parent = dirname(levelDir)
    const original = basename(levelDir)
    for (const suffix of ['_nether', '_the_end']) {
      const sibling = join(parent, original + suffix)
      if (parent !== levelDir && (await exists(sibling))) await place(sibling, base + suffix)
    }
    await rm(join(folder, base, 'session.lock'), { force: true })
  } finally {
    await rm(scratch, { recursive: true, force: true })
    m.setTask(id, undefined)
  }
  m.emitData(id, 'world')
}

export async function resetWorld(m: ServerManager, backups: BackupService, id: string, options: NewWorldOptions): Promise<void> {
  m.assertStopped(id, 'make a new world')
  const levelType = LEVEL_TYPES.includes(options.levelType) ? options.levelType : 'minecraft:normal'
  const seed = options.seed.trim().slice(0, 64)
  m.setTask(id, 'Making room for a new world')
  try {
    await clearWorld(m, backups, id, 'before-reset')
  } finally {
    m.setTask(id, undefined)
  }
  const props = await m.readProperties(id)
  props.set('level-seed', seed)
  props.set('level-type', levelType)
  await m.writeProperties(id, props)
  m.emitData(id, 'world')
}
