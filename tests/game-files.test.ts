import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ dialog: {}, shell: { trashItem: async () => {}, openPath: async () => '', showItemInFolder: () => {} } }))
const { FileService } = await import('../src/main/file-manager')
const { gameRoots, isGameScope } = await import('../src/main/game-files')

describe('game folders on the Play side', () => {
  let root = ''
  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'multisurf-game-'))
    await mkdir(join(root, 'launcher', 'minecraft', 'saves'), { recursive: true })
    await mkdir(join(root, 'launcher', 'instances', 'abc-1', 'minecraft', 'mods'), { recursive: true })
    await writeFile(join(root, 'launcher', 'instances', 'abc-1', 'instance.json'), '{}')
  })
  afterAll(() => rm(root, { recursive: true, force: true }))

  it('only accepts known scopes', () => {
    expect(isGameScope('game:default')).toBe(true)
    expect(isGameScope('game:instance:abc-1')).toBe(true)
    expect(isGameScope('game:instance:../../etc')).toBe(false)
    expect(isGameScope('game:instance:')).toBe(false)
    expect(isGameScope('abc123')).toBe(false)
    expect(isGameScope(42)).toBe(false)
  })

  it('lists the default game folder and an instance’s', async () => {
    const files = new FileService(gameRoots(root))
    expect((await files.list('game:default', '')).map((e) => e.name)).toEqual(['saves'])
    expect((await files.list('game:instance:abc-1', '')).map((e) => e.name)).toEqual(['mods'])
  })

  it('follows a custom game folder from the launcher settings', async () => {
    const custom = join(root, 'elsewhere')
    await mkdir(join(custom, 'screenshots'), { recursive: true })
    await writeFile(join(root, 'launcher', 'settings.json'), JSON.stringify({ gameDir: custom }))
    const files = new FileService(gameRoots(root))
    expect((await files.list('game:default', '')).map((e) => e.name)).toEqual(['screenshots'])
    await rm(join(root, 'launcher', 'settings.json'))
  })

  it('refuses instances that don’t exist and paths that leave the folder', async () => {
    const files = new FileService(gameRoots(root))
    await expect(files.list('game:instance:nope', '')).rejects.toThrow(/no longer exists/)
    await expect(files.list('game:default', '../instances')).rejects.toThrow(/outside/)
  })
})
