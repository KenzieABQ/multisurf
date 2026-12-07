import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  dialog: {},
  shell: { trashItem: async () => {}, openPath: async () => '', showItemInFolder: () => {} }
}))

const { FileService, serverRoots } = await import('../src/main/file-manager')
const { Transfers, safeName } = await import('../src/main/transfers')

let root: string
const server = () => join(root, 'servers', 'a')
const manager = {
  opts: { get root() { return root } },
  folderOf: () => server(),
  statusOf: () => 'stopped',
  configOf: () => ({ name: 'Survival', kind: 'paper' }),
  assertStopped: () => {},
  emitData: () => {},
  readProperties: async () => ({ get: () => undefined })
}
// Like BackupService.pathOf: only names it makes.
const backups = {
  pathOf: (_id: string, file: string) => {
    if (!/^[\w.-]+\.zip$/.test(file)) throw new Error('That backup doesn’t exist.')
    return join(root, 'backups', file)
  }
}
const make = () => new Transfers(manager as never, backups as never, new FileService(serverRoots(manager as never)))

async function send(t: InstanceType<typeof Transfers>, token: string, data: Buffer, piece = 4) {
  for (let at = 0; at < data.length; at += piece) await t.chunk(token, at, data.subarray(at, at + piece).toString('base64'))
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'multisurf-transfers-'))
  await mkdir(join(server(), 'config'), { recursive: true })
  await mkdir(join(root, 'backups'))
})
afterEach(() => rm(root, { recursive: true, force: true }))

describe('uploads', () => {
  it('puts a file into the chosen folder, arriving in pieces', async () => {
    const t = make()
    const body = Buffer.from('motd=hello from another mac\n')
    const { token } = await t.beginUpload('a', { purpose: 'files', name: 'notes.txt', size: body.length, dir: 'config' })
    await send(t, token, body)
    expect(await t.finish(token)).toBe(1)
    expect(await readFile(join(server(), 'config', 'notes.txt'), 'utf8')).toBe(body.toString())
    // The scratch copy is gone and the token is spent.
    expect(await readdir(join(root, 'tmp', 'transfers'))).toEqual([])
    await expect(t.finish(token)).rejects.toThrow(/ended/)
  })

  it('unpacks a folder sent as a zip', async () => {
    const src = join(root, 'src')
    await mkdir(join(src, 'inner'), { recursive: true })
    await writeFile(join(src, 'inner', 'a.yml'), 'a: 1')
    execFileSync('/usr/bin/zip', ['-r', '-q', join(root, 'folder.zip'), '.'], { cwd: src })
    const zip = await readFile(join(root, 'folder.zip'))
    const t = make()
    const { token } = await t.beginUpload('a', { purpose: 'files', name: 'datapack', size: zip.length, dir: '', folder: true })
    await send(t, token, zip, 64)
    await t.finish(token)
    expect(await readFile(join(server(), 'datapack', 'inner', 'a.yml'), 'utf8')).toBe('a: 1')
  })

  it('refuses pieces out of order, too much data and an early finish', async () => {
    const t = make()
    const { token } = await t.beginUpload('a', { purpose: 'files', name: 'x.txt', size: 4, dir: '' })
    await expect(t.chunk(token, 2, Buffer.from('ab').toString('base64'))).rejects.toThrow(/missing/)
    await expect(t.chunk(token, 0, Buffer.from('abcdef').toString('base64'))).rejects.toThrow(/More arrived/)
    await t.chunk(token, 0, Buffer.from('ab').toString('base64'))
    await expect(t.finish(token)).rejects.toThrow(/completely/)
  })

  it('checks names and kinds before anything travels', async () => {
    const t = make()
    for (const name of ['../evil', 'a/b', '..', '', 'x:y']) {
      await expect(t.beginUpload('a', { purpose: 'files', name, size: 1, dir: '' })).rejects.toThrow()
    }
    await expect(t.beginUpload('a', { purpose: 'addons', name: 'readme.txt', size: 1 })).rejects.toThrow(/\.jar/)
    await expect(t.beginUpload('a', { purpose: 'world', name: 'world.rar', size: 1 })).rejects.toThrow(/zip/)
    await expect(t.beginUpload('a', { purpose: 'elsewhere', name: 'x', size: 1 })).rejects.toThrow()
    expect(safeName(' level.dat ')).toBe('level.dat')
  })

  it('keeps files inside the server folder', async () => {
    const t = make()
    const { token } = await t.beginUpload('a', { purpose: 'files', name: 'x.txt', size: 1, dir: '../../' })
    await t.chunk(token, 0, Buffer.from('x').toString('base64'))
    await expect(t.finish(token)).rejects.toThrow(/outside/)
  })
})

describe('downloads', () => {
  it('reads one file in pieces', async () => {
    await writeFile(join(server(), 'server.properties'), 'motd=hi\npvp=true\n')
    const t = make()
    const { token, name, size } = await t.beginDownload('a', { purpose: 'files', paths: ['server.properties'] })
    expect(name).toBe('server.properties')
    let got = Buffer.alloc(0)
    while (got.length < size) got = Buffer.concat([got, Buffer.from(await t.read(token, got.length, 5), 'base64')])
    expect(got.toString()).toBe('motd=hi\npvp=true\n')
    await t.close(token)
    await expect(t.read(token, 0, 5)).rejects.toThrow(/ended/)
  })

  it('zips several files, outside the server folder', async () => {
    await writeFile(join(server(), 'a.txt'), 'a')
    await writeFile(join(server(), 'b.txt'), 'b')
    const t = make()
    const { token, name, size } = await t.beginDownload('a', { purpose: 'files', paths: ['a.txt', 'b.txt'] })
    expect(name).toBe('Survival files.zip')
    expect(size).toBeGreaterThan(0)
    expect((await readdir(server())).sort()).toEqual(['a.txt', 'b.txt', 'config'])
    await t.close(token)
    expect(await readdir(join(root, 'tmp', 'transfers'))).toEqual([])
  })

  it('serves backups by the names the backup service makes', async () => {
    const t = make()
    await expect(t.beginDownload('a', { purpose: 'backup', file: '../../etc/passwd' })).rejects.toThrow(/doesn’t exist/)
    await expect(t.beginDownload('a', { purpose: 'files', paths: ['../../secret'] })).rejects.toThrow(/outside/)
  })
})
