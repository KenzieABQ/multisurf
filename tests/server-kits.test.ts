import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// No internet: every download site is unreachable.
vi.mock('../src/main/versions', async (orig) => ({
  ...(await orig<typeof import('../src/main/versions')>()),
  resolveServerDownload: async () => {
    throw new Error('getaddrinfo ENOTFOUND fill.papermc.io')
  }
}))

const { ServerKits } = await import('../src/main/server-kits')
const { ServerManager } = await import('../src/main/server-manager')

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'multisurf-kits-'))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

/** A server folder after Paper's first run: runtime files plus things that must not be copied. */
async function ranPaperServer(folder: string) {
  await mkdir(join(folder, 'libraries/com/x'), { recursive: true })
  await mkdir(join(folder, 'cache'), { recursive: true })
  await mkdir(join(folder, 'world/region'), { recursive: true })
  await mkdir(join(folder, 'plugins'), { recursive: true })
  await writeFile(join(folder, 'server.jar'), 'paper')
  await writeFile(join(folder, 'libraries/com/x/x.jar'), 'lib')
  await writeFile(join(folder, 'cache/mojang_1.21.4.jar'), 'vanilla')
  await writeFile(join(folder, 'world/level.dat'), 'world')
  await writeFile(join(folder, 'plugins/mine.jar'), 'plugin')
  await writeFile(join(folder, 'server.properties'), 'motd=Mine')
  await writeFile(join(folder, 'ops.json'), '[]')
}

const PAPER = { kind: 'paper' as const, version: '1.21.4', javaMajor: 21, jvmFlags: ['-XX:+UseG1GC'], build: 230, jarFile: 'server.jar' }

describe('server kits', () => {
  it('keeps runtime files only, and lists saved versions', async () => {
    const kits = new ServerKits(join(dir, 'server-kits'))
    const src = join(dir, 'src')
    await ranPaperServer(src)
    await kits.save(src, PAPER)

    const out = join(dir, 'out')
    await mkdir(out)
    await kits.apply((await kits.get('paper', '1.21.4'))!, out)
    expect(await readFile(join(out, 'server.jar'), 'utf8')).toBe('paper')
    expect(await readFile(join(out, 'cache/mojang_1.21.4.jar'), 'utf8')).toBe('vanilla')
    expect(await readFile(join(out, 'libraries/com/x/x.jar'), 'utf8')).toBe('lib')
    for (const no of ['world/level.dat', 'plugins/mine.jar', 'server.properties', 'ops.json']) {
      await expect(readFile(join(out, no))).rejects.toThrow()
    }
    expect(await kits.versions('paper')).toEqual([{ id: '1.21.4', latest: true }])
    expect(await kits.versions('fabric')).toEqual([])
  })

  it('refuses names that could leave the kits folder', async () => {
    const kits = new ServerKits(join(dir, 'server-kits'))
    await expect(kits.save(dir, { ...PAPER, version: '../../x' })).rejects.toThrow(/Invalid/)
  })
})

describe('setting up a server offline', () => {
  const java = { isInstalled: async () => true, javaPath: () => '/usr/bin/true', ensure: async () => '/usr/bin/true' }
  const manager = () =>
    new ServerManager({ root: dir, java: java as never, maxMemoryMb: 4096, trash: (p) => rm(p, { recursive: true, force: true }), firstPort: 25950 })
  const finished = (m: InstanceType<typeof ServerManager>, id: string) =>
    new Promise<void>((resolve) => {
      const check = () => {
        const s = m.list().find((x) => x.config.id === id)!
        if (s.state.status !== 'installing') resolve()
        else setTimeout(check, 20)
      }
      check()
    })

  it('uses saved server files when the download site is unreachable', async () => {
    const m = manager()
    await m.load()
    const src = join(dir, 'src')
    await ranPaperServer(src)
    await m.kits.save(src, PAPER)

    const s = await m.create({ name: 'Offline', kind: 'paper', version: '1.21.4', memoryMb: 2048, eulaAccepted: true, startWhenReady: false })
    await finished(m, s.config.id)
    const after = m.list().find((x) => x.config.id === s.config.id)!
    expect(after.state.problem).toBeUndefined()
    expect(after.config).toMatchObject({ installed: true, javaMajor: 21, build: 230, jarFile: 'server.jar', jvmFlags: ['-XX:+UseG1GC'] })
    const folder = m.folderOf(s.config.id)
    expect(await readFile(join(folder, 'cache/mojang_1.21.4.jar'), 'utf8')).toBe('vanilla')
    expect(await readFile(join(folder, 'eula.txt'), 'utf8')).toMatch(/eula=true/)
  })

  it('explains what to do when there are no saved files', async () => {
    const m = manager()
    await m.load()
    const s = await m.create({ name: 'Nothing', kind: 'paper', version: '1.21.4', memoryMb: 2048, eulaAccepted: true, startWhenReady: false })
    await finished(m, s.config.id)
    const after = m.list().find((x) => x.config.id === s.config.id)!
    expect(after.state.problem?.detail).toMatch(/no saved Paper 1\.21\.4 files.*Export/)
  })
})
