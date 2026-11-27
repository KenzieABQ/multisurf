// End-to-end check against real downloads and a real server.
// Slow and needs internet, so it only runs when asked:
//   SMOKE_ROOT=/some/folder npm run test:smoke
import { access } from 'node:fs/promises'
import { createServer, type Server } from 'node:net'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { listVersions } from '../src/main/versions'
import { MIN, is, makeManager as make, waitFor } from './helpers'

const root = process.env.SMOKE_ROOT

describe.skipIf(!root)('real server', () => {
  const blockers: Server[] = []
  afterAll(() => blockers.forEach((b) => b.close()))

  const makeManager = (dir: string) => make(root!, dir)

  it(
    'installs Paper with Java, recovers from a busy port, runs commands, survives an app restart and stops safely',
    async () => {
      const dir = join(root!, `run-${Date.now()}`)
      const manager = makeManager(dir)
      await manager.load()

      // 1. Create and install. Java and Paper are downloaded and checksummed.
      const latest = (await listVersions('paper'))[0].id
      const created = await manager.create({
        name: 'Smoke test ⛏️',
        kind: 'paper',
        version: latest,
        memoryMb: 2048,
        eulaAccepted: true,
        startWhenReady: false
      })
      const id = created.config.id
      const installed = await waitFor(manager, id, (s) => s.state.status === 'stopped' && (s.config.installed || !!s.state.problem), 8 * MIN)
      expect(installed.state.problem).toBeUndefined()
      expect(installed.config.javaMajor).toBeGreaterThan(0)

      // 2. Something else takes the port. Start refuses and offers a fix.
      const port = installed.config.port
      const blocker = createServer().listen(port)
      blockers.push(blocker)
      await new Promise((r) => blocker.once('listening', r))
      await manager.start(id)
      const blocked = manager.list().find((s) => s.config.id === id)!
      expect(blocked.state.problem?.code).toBe('port-in-use')
      const fix = blocked.state.problem!.fix!.action
      await manager.applyFix(id, fix)
      expect(manager.list().find((s) => s.config.id === id)!.config.port).not.toBe(port)

      // 3. Start for real and wait until players could join.
      await manager.start(id)
      await waitFor(manager, id, is('running'), 6 * MIN)

      // 4. A command goes in and its answer comes out.
      const answered = new Promise<void>((resolve) => {
        manager.on('log', (sid, lines) => {
          if (sid === id && lines.some((l) => /players online/i.test(l.text))) resolve()
        })
      })
      manager.sendCommand(id, '/list')
      await answered

      // 5. The app "restarts" while the server runs. The new copy must find it instead of starting it twice.
      const second = makeManager(dir)
      await second.load()
      const adopted = second.list().find((s) => s.config.id === id)!
      expect(adopted.state).toMatchObject({ status: 'running', detached: true })

      // 6. The second copy stops it. Minecraft saves on SIGTERM.
      await second.stop(id)
      expect(second.list().find((s) => s.config.id === id)!.state.status).toBe('stopped')
      await waitFor(manager, id, (s) => !['starting', 'running', 'stopping'].includes(s.state.status), MIN)
      await access(join(manager.folderOf(id), 'world', 'level.dat'))

      // 7. Normal start and stop through the console, the everyday path.
      const fresh = makeManager(dir)
      await fresh.load()
      await fresh.start(id)
      await waitFor(fresh, id, is('running'), 4 * MIN)
      await fresh.stop(id)
      const stopped = fresh.list().find((s) => s.config.id === id)!
      expect(stopped.state.status).toBe('stopped')
      expect(stopped.state.problem).toBeUndefined()
      const log = fresh.getLog(id).map((l) => l.text).join('\n')
      expect(log).toMatch(/Saving worlds|Saving chunks|ThreadedAnvilChunkStorage/i)
      expect(log).toContain('Server stopped.')
    },
    25 * MIN
  )
})
