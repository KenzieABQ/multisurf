// End-to-end check of milestone 2 features against real servers and services.
//   SMOKE_ROOT=/some/folder npm run test:smoke
import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { BackupService } from '../src/main/backups'
import { brandIcon } from '../src/main/brand'
import { getGameRules, setGameRule } from '../src/main/gamerules'
import { installModrinth, searchModrinth } from '../src/main/modrinth'
import { getPlayers, playerAction } from '../src/main/players'
import { getSettings, saveSettings } from '../src/main/settings'
import { findGateway } from '../src/main/upnp'
import { listVersions } from '../src/main/versions'
import { MIN, is, makeManager, waitFor } from './helpers'

const root = process.env.SMOKE_ROOT
const settle = (ms: number) => new Promise((r) => setTimeout(r, ms))

describe.skipIf(!root)('milestone 2 on real servers', () => {
  it('fetches the official icons', async () => {
    const dir = join(root!, 'brand')
    for (const kind of ['vanilla', 'paper', 'fabric'] as const) {
      const png = await brandIcon(dir, kind)
      expect(png.subarray(1, 4).toString()).toBe('PNG')
    }
    // A router lookup only reads; nothing on the router is changed here.
    const gw = await findGateway(true).catch(() => null)
    console.log('UPnP router:', gw ? gw.name : 'none found')
  })

  it(
    'uses the management API on Paper: game rules, live settings, players, quick actions, stats, Modrinth, version change',
    async () => {
      const dir = join(root!, `m2-paper-${Date.now()}`)
      const m = makeManager(root!, dir)
      const backups = new BackupService(m)
      await m.load()

      const versions = await listVersions('paper')
      const older = versions[1].id
      const latest = versions[0].id
      const { config } = await m.create({ name: 'Milestone two', kind: 'paper', version: older, memoryMb: 2048, eulaAccepted: true, startWhenReady: true })
      const id = config.id
      await waitFor(m, id, is('running'), 8 * MIN)
      await waitFor(m, id, (s) => !!s.state.live, MIN)

      // Game rules come from the server, typed.
      const rules = await getGameRules(m, id)
      expect(rules.live).toBe(true)
      expect(rules.rules.length).toBeGreaterThan(30)
      expect(rules.rules.find((r) => r.key.endsWith('keep_inventory'))?.type).toBe('boolean')
      await setGameRule(m, id, 'minecraft:keep_inventory', true)
      expect((await getGameRules(m, id)).rules.find((r) => r.key === 'minecraft:keep_inventory')?.value).toBe(true)

      // Difficulty changes live; the seed waits for the next start.
      const saved = await saveSettings(m, id, { properties: { difficulty: 'hard', 'level-seed': '424242' } })
      expect(saved.appliedLive).toEqual(['difficulty'])
      expect(saved.restartNeeded).toBe(true)
      const settings = await getSettings(m, id)
      expect(settings.pending).toContain('level-seed')
      expect(settings.properties['level-seed']).toBe('424242')
      expect(Object.keys(settings.properties).some((k) => k.startsWith('management-server'))).toBe(false)
      await settle(500)
      expect(await readFile(join(m.folderOf(id), 'server.properties'), 'utf8')).toContain('difficulty=hard')

      // Players through the API, not console commands.
      await playerAction(m, id, { type: 'allow', name: 'jeb_' })
      await playerAction(m, id, { type: 'op', name: 'Notch' })
      await settle(800)
      const players = await getPlayers(m, id)
      expect(players.whitelist.map((p) => p.name)).toContain('jeb_')
      expect(players.ops.map((p) => p.name)).toContain('Notch')
      const log = m.getLog(id).map((l) => l.text).join('\n')
      expect(log).not.toContain('> whitelist add')
      expect(log).not.toContain('> op Notch')

      // Quick actions.
      await m.quickAction(id, { type: 'announce', message: 'Hello from the test' })
      await m.quickAction(id, { type: 'save' })
      await m.quickAction(id, { type: 'time', value: 'day' })
      await settle(3500)
      expect(m.statsOf(id).length).toBeGreaterThan(0)
      expect(m.statsOf(id).at(-1)!.memoryMb).toBeGreaterThan(100)

      // Modrinth: search and install a plugin that runs on this version.
      const page = await searchModrinth(m, id, '', 0)
      expect(page.hits.length).toBeGreaterThan(0)
      const added = await installModrinth(m, id, page.hits[0].id)
      expect(added.length).toBeGreaterThan(0)
      expect((await searchModrinth(m, id, '', 0)).hits[0].installed).toBe(true)
      expect((await readdir(join(m.folderOf(id), 'plugins'))).some((f) => f.endsWith('.jar'))).toBe(true)

      await m.stop(id)

      // A game rule changed while stopped is applied at the next start.
      await setGameRule(m, id, 'minecraft:spawn_phantoms', false)
      expect((await getGameRules(m, id)).pending['minecraft:spawn_phantoms']).toBe(false)

      // Version change backs up first, then downloads the new jar.
      await m.changeVersion(id, latest)
      expect(m.configOf(id).version).toBe(latest)

      await m.start(id)
      await waitFor(m, id, (s) => !!s.state.live, 8 * MIN)
      await settle(1000)
      expect((await getGameRules(m, id)).rules.find((r) => r.key === 'minecraft:spawn_phantoms')?.value).toBe(false)
      expect(await readFile(join(m.folderOf(id), 'server.properties'), 'utf8')).toContain('level-seed=424242')
      expect(m.getLog(id).map((l) => l.text).join('\n')).toContain(`version ${latest}`)
      await m.stop(id)
      void backups
    },
    25 * MIN
  )

  it(
    'runs a Fabric server and installs Fabric API from Modrinth',
    async () => {
      const dir = join(root!, `m2-fabric-${Date.now()}`)
      const m = makeManager(root!, dir)
      await m.load()
      const version = (await listVersions('fabric'))[0].id
      const { config } = await m.create({ name: 'Fabric', kind: 'fabric', version, memoryMb: 2048, eulaAccepted: true, startWhenReady: true })
      const id = config.id
      await waitFor(m, id, is('running'), 8 * MIN)
      await m.stop(id)

      const added = await installModrinth(m, id, 'P7dR8mSH') // Fabric API
      expect(added).toContain('Fabric API')
      await m.start(id)
      await waitFor(m, id, is('running'), 4 * MIN)
      expect(m.getLog(id).map((l) => l.text).join('\n')).toMatch(/fabric-api|Fabric API/i)
      await m.stop(id)
    },
    25 * MIN
  )
})
