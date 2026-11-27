// Forge and NeoForge install through their own installers, then start from the
// arguments file the installer writes.
//   SMOKE_ROOT=/some/folder npm run test:smoke
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { ServerKind } from '@shared/types'
import { listVersions, neoForgeMinecraft } from '../src/main/versions'
import { MIN, is, makeManager, waitFor } from './helpers'

const root = process.env.SMOKE_ROOT

describe('version mapping', () => {
  it('maps NeoForge versions to Minecraft versions', () => {
    expect(neoForgeMinecraft('26.3.0.118')).toBe('26.3')
    expect(neoForgeMinecraft('26.1.2.5')).toBe('26.1.2')
    expect(neoForgeMinecraft('21.1.77')).toBe('1.21.1')
    expect(neoForgeMinecraft('21.0.167')).toBe('1.21')
  })
})

describe.skipIf(!root)('mod loaders on real servers', () => {
  for (const kind of ['forge', 'neoforge'] as ServerKind[]) {
    it(
      `installs and starts ${kind}`,
      async () => {
        const dir = join(root!, `loader-${kind}-${Date.now()}`)
        const m = makeManager(root!, dir)
        await m.load()
        const versions = await listVersions(kind)
        expect(versions[0].latest).toBe(true)
        const { config } = await m.create({ name: kind, kind, version: versions[0].id, memoryMb: 3072, eulaAccepted: true, startWhenReady: true })
        const id = config.id
        const ready = await waitFor(m, id, (s) => s.state.status === 'running' || !!s.state.problem || s.state.status === 'crashed', 15 * MIN)
        expect(ready.state.problem).toBeUndefined()
        expect(m.configOf(id).argsFile).toMatch(/unix_args\.txt$/)
        const log = m.getLog(id).map((l) => l.text).join('\n')
        expect(log).toMatch(kind === 'forge' ? /forge/i : /neoforge/i)
        await m.stop(id)
        await waitFor(m, id, is('stopped'), MIN)
      },
      20 * MIN
    )
  }
})
