import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const trashed: string[] = []
vi.mock('electron', () => ({
  dialog: {},
  shell: {
    trashItem: async (p: string) => void trashed.push(p),
    openPath: async () => '',
    showItemInFolder: () => {}
  }
}))

const { FileService, serverRoots } = await import('../src/main/file-manager')

let root: string
let outside: string
let status = 'stopped'
const manager = {
  folderOf: () => join(root, 'servers', 'a'),
  statusOf: () => status,
  readProperties: async () => ({ get: (k: string) => (k === 'level-name' ? 'world' : undefined) })
}
const files = () => new FileService(serverRoots(manager as never))

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'multisurf-files-'))
  outside = join(root, 'secret.txt')
  await writeFile(outside, 'private')
  const server = join(root, 'servers', 'a')
  await mkdir(join(server, 'world'), { recursive: true })
  await mkdir(join(server, 'plugins'))
  await writeFile(join(server, 'server.properties'), 'motd=hi\n')
  await writeFile(join(server, 'world', 'level.dat'), Buffer.from([0, 1, 2, 3]))
  trashed.length = 0
  status = 'stopped'
})
afterEach(() => rm(root, { recursive: true, force: true }))

describe('FileService', () => {
  it('lists a folder with kinds, counts and editability', async () => {
    const list = await files().list('a', '')
    const byName = Object.fromEntries(list.map((e) => [e.name, e]))
    expect(byName.world).toMatchObject({ kind: 'folder', items: 1, path: 'world' })
    expect(byName['server.properties']).toMatchObject({ kind: 'file', text: true, size: 8 })
  })

  it('refuses paths that leave the server folder', async () => {
    const f = files()
    await expect(f.list('a', '..')).rejects.toThrow(/outside/)
    await expect(f.read('a', '../../secret.txt')).rejects.toThrow(/outside/)
    await expect(f.read('a', '/etc/passwd')).rejects.toThrow()
    await expect(f.write('a', '../x.txt', 'nope')).rejects.toThrow(/outside/)
    await expect(f.create('a', '', '../escape', 'file')).rejects.toThrow()
    await expect(f.rename('a', 'server.properties', '../moved')).rejects.toThrow()
  })

  it('refuses symlinks that point outside', async () => {
    await symlink(outside, join(root, 'servers', 'a', 'link.txt'))
    await expect(files().read('a', 'link.txt')).rejects.toThrow(/outside/)
  })

  it('reads and writes text, catching edits made elsewhere', async () => {
    const f = files()
    const file = await f.read('a', 'server.properties')
    expect(file.text).toBe('motd=hi\n')
    const modified = await f.write('a', 'server.properties', 'motd=bye\n', file.modified)
    expect(await readFile(join(root, 'servers', 'a', 'server.properties'), 'utf8')).toBe('motd=bye\n')
    await expect(f.write('a', 'server.properties', 'stale', modified - 5000)).rejects.toThrow(/changed on disk/)
  })

  it('refuses to open binary files as text', async () => {
    await expect(files().read('a', 'world/level.dat')).rejects.toThrow(/isn’t text/)
  })

  it('creates, renames and duplicates without overwriting', async () => {
    const f = files()
    expect(await f.create('a', 'plugins', 'notes.txt', 'file')).toBe('plugins/notes.txt')
    await expect(f.create('a', 'plugins', 'notes.txt', 'file')).rejects.toThrow(/already exists/)
    expect(await f.rename('a', 'plugins/notes.txt', 'readme.txt')).toBe('plugins/readme.txt')
    expect(await f.duplicate('a', 'plugins/readme.txt')).toBe('plugins/readme copy.txt')
    expect(await f.duplicate('a', 'plugins/readme.txt')).toBe('plugins/readme copy 2.txt')
  })

  it('protects world files while the server runs', async () => {
    status = 'running'
    const f = files()
    await expect(f.trash('a', ['world'])).rejects.toThrow(/Stop the server/)
    await expect(f.rename('a', 'world/level.dat', 'x.dat')).rejects.toThrow(/Stop the server/)
    await f.trash('a', ['plugins'])
    expect(trashed).toHaveLength(1)
  })

  it('never trashes the server folder itself', async () => {
    await expect(files().trash('a', [''])).rejects.toThrow(/folder itself/)
  })
})
