// End-to-end check of the convenience features against a real Paper server.
//   SMOKE_ROOT=/some/folder npm run test:smoke
import { execFile } from 'node:child_process'
import { access, mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { describe, expect, it } from 'vitest'
import { addAddons, listAddons, removeAddon, setAddonEnabled } from '../src/main/addons'
import { BackupService } from '../src/main/backups'
import { getPlayers, playerAction } from '../src/main/players'
import { getSettings, saveSettings } from '../src/main/settings'
import { listVersions } from '../src/main/versions'
import { exportWorld, getWorld, importWorld, resetWorld } from '../src/main/world'
import { MIN, is, makeManager, waitFor, waitForData } from './helpers'

const run = promisify(execFile)
const root = process.env.SMOKE_ROOT

describe.skipIf(!root)('features on a real server', () => {
  it(
    'backs up while running, manages players, edits settings, swaps worlds and handles plugins',
    async () => {
      const dir = join(root!, `features-${Date.now()}`)
      const m = makeManager(root!, dir)
      const backups = new BackupService(m)
      await m.load()

      const version = (await listVersions('paper'))[0].id
      const { config } = await m.create({ name: 'Features', kind: 'paper', version, memoryMb: 2048, eulaAccepted: true, startWhenReady: true })
      const id = config.id
      await waitFor(m, id, is('running'), 8 * MIN)

      // Players while running go through the console, and the list files follow.
      const opped = waitForData(m, id, 'players', MIN)
      await playerAction(m, id, { type: 'op', name: 'Notch' })
      await opped
      await new Promise((r) => setTimeout(r, 800))
      expect((await getPlayers(m, id)).ops.map((p) => p.name)).toContain('Notch')

      // A backup while running pauses saving, flushes, copies and resumes.
      await backups.create(id, 'manual')
      const log = m.getLog(id).map((l) => l.text).join('\n')
      expect(log).toContain('> save-off')
      expect(log).toMatch(/Saved the game|All dimensions are saved/)
      expect(log).toContain('> save-on')
      const [manual] = await backups.list(id)
      expect(manual.reason).toBe('manual')
      expect(manual.sizeBytes).toBeGreaterThan(10_000)

      // Export works while running too.
      const exported = join(dir, 'export.zip')
      await exportWorld(m, id, exported)
      expect((await stat(exported)).size).toBeGreaterThan(10_000)

      // Refuses world changes while running.
      await expect(resetWorld(m, backups, id, { seed: '', levelType: 'minecraft:normal' })).rejects.toThrow(/Stop the server/)

      await m.stop(id)

      // Players while stopped: files edited directly, accounts looked up with Mojang.
      await playerAction(m, id, { type: 'allow', name: 'jeb_' })
      await playerAction(m, id, { type: 'ban', name: 'Dinnerbone' })
      await playerAction(m, id, { type: 'whitelist', enabled: true })
      let players = await getPlayers(m, id)
      expect(players.whitelist.map((p) => p.name)).toContain('jeb_')
      expect(players.whitelist[0].uuid).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-/)
      expect(players.banned.map((p) => p.name)).toContain('Dinnerbone')
      expect(players.whitelistEnabled).toBe(true)
      await playerAction(m, id, { type: 'unban', name: 'dinnerbone' })
      players = await getPlayers(m, id)
      expect(players.banned).toHaveLength(0)
      await expect(playerAction(m, id, { type: 'allow', name: 'zz_no_such_player_zz' })).rejects.toThrow()

      // Settings keep unknown keys and refuse a port another server uses.
      const before = await getSettings(m, id)
      expect(before.complete).toBe(true)
      const keysIn = (text: string) => text.split('\n').filter((l) => l.includes('=') && !l.startsWith('#')).length
      const keysBefore = keysIn(await readFile(join(m.folderOf(id), 'server.properties'), 'utf8'))
      await saveSettings(m, id, { properties: { difficulty: 'hard', 'view-distance': '8' }, memoryMb: 3000 })
      const props = await readFile(join(m.folderOf(id), 'server.properties'), 'utf8')
      expect(props).toContain('difficulty=hard')
      expect(props).toContain('view-distance=8')
      expect(keysIn(props)).toBe(keysBefore)
      expect(m.configOf(id).memoryMb).toBe(3072)

      // New world: the old one is backed up first, then removed.
      await resetWorld(m, backups, id, { seed: '12345', levelType: 'minecraft:flat' })
      expect((await getWorld(m, id)).exists).toBe(false)
      expect((await backups.list(id)).map((b) => b.reason)).toContain('before-reset')
      expect((await getSettings(m, id)).properties['level-seed']).toBe('12345')

      // Restore brings the manual backup back.
      await backups.restore(id, manual.file)
      await access(join(m.folderOf(id), 'world', 'level.dat'))

      // Import the exported zip over the restored world.
      await importWorld(m, backups, id, exported)
      await access(join(m.folderOf(id), 'world', 'level.dat'))
      expect((await backups.list(id)).map((b) => b.reason)).toContain('before-import')

      // Plugins: a real jar's plugin.yml is read, and disabling renames the file.
      const src = join(dir, 'plugin-src')
      await mkdir(src, { recursive: true })
      await writeFile(join(src, 'plugin.yml'), "name: HelloSmoke\nversion: '1.2.3'\nmain: a.b.C\ndescription: Says hello\nauthor: Tester\n")
      const jar = join(dir, 'hello-smoke-1.2.3.jar')
      await run('/usr/bin/zip', ['-q', '-j', jar, join(src, 'plugin.yml')])
      expect(await addAddons(m, id, [jar])).toBe(1)
      let addons = await listAddons(m, id)
      expect(addons).toEqual([expect.objectContaining({ name: 'HelloSmoke', version: '1.2.3', description: 'Says hello', enabled: true })])
      await setAddonEnabled(m, id, addons[0].file, false)
      addons = await listAddons(m, id)
      expect(addons[0]).toMatchObject({ enabled: false, file: 'hello-smoke-1.2.3.jar.disabled' })
      await removeAddon(m, id, addons[0].file)
      expect(await readdir(join(m.folderOf(id), 'plugins'))).not.toContain('hello-smoke-1.2.3.jar.disabled')

      // The imported world still runs.
      await m.start(id)
      await waitFor(m, id, is('running'), 4 * MIN)
      await m.stop(id)
      expect(m.list().find((s) => s.config.id === id)!.state.problem).toBeUndefined()
    },
    25 * MIN
  )
})
