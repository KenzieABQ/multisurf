import { execFile } from 'node:child_process'
import { access, readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'

// Zipping uses the tools built into macOS, so there's nothing extra to ship.

const run = promisify(execFile)

/** Zips `names` (relative to `cwd`) into `out`. Lock files a running server holds are skipped. */
export async function zipFolders(cwd: string, names: string[], out: string): Promise<void> {
  await run('/usr/bin/zip', ['-r', '-q', '-y', out, ...names, '-x', '*/session.lock'], { cwd, maxBuffer: 16 * 1024 * 1024 })
}

/** Extracts into `dest`. unzip refuses absolute paths and `..` entries. */
export async function unzip(zip: string, dest: string): Promise<void> {
  await run('/usr/bin/unzip', ['-q', '-o', zip, '-d', dest], { maxBuffer: 16 * 1024 * 1024 })
}

/** Reads one file from inside a zip or jar, or returns null. */
export async function readFromZip(zip: string, entry: string): Promise<string | null> {
  try {
    const { stdout } = await run('/usr/bin/unzip', ['-p', zip, entry], { maxBuffer: 4 * 1024 * 1024 })
    return stdout || null
  } catch {
    return null
  }
}

export async function folderSize(path: string): Promise<number> {
  try {
    const { stdout } = await run('/usr/bin/du', ['-sk', path])
    return Number(stdout.split(/\s+/)[0]) * 1024
  } catch {
    return 0
  }
}

export async function exists(path: string): Promise<boolean> {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

export async function mtimeOf(path: string): Promise<number | null> {
  try {
    return (await stat(path)).mtimeMs
  } catch {
    return null
  }
}

/** Finds the folder holding level.dat, looking a few levels down, as zips often wrap the world in a folder. */
export async function findLevelDir(root: string, depth = 3): Promise<string | null> {
  if (await exists(join(root, 'level.dat'))) return root
  if (depth === 0) return null
  let entries: string[] = []
  try {
    entries = (await readdir(root, { withFileTypes: true }))
      .filter((e) => e.isDirectory() && !e.name.startsWith('.') && e.name !== '__MACOSX')
      .map((e) => e.name)
  } catch {
    return null
  }
  // Prefer the overworld when a Paper-style export holds world, world_nether and world_the_end.
  entries.sort((a, b) => Number(/_(nether|the_end)$/.test(a)) - Number(/_(nether|the_end)$/.test(b)))
  for (const name of entries) {
    const found = await findLevelDir(join(root, name), depth - 1)
    if (found) return found
  }
  return null
}
