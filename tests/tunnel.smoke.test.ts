// Live checks against playit.gg and GitHub. Nothing is linked to an account and the
// agent isn't run; that needs a person to approve it on playit.gg.
//   SMOKE_ROOT=/some/folder npm run test:smoke
import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { describe, expect, it } from 'vitest'
import { playitApi, PlayitError, TunnelService } from '../src/main/tunnel'
import { makeManager } from './helpers'

const root = process.env.SMOKE_ROOT
const run = promisify(execFile)

describe.skipIf(!root)('playit.gg, live', () => {
  it('starts a claim and reports an unapproved one as not found', async () => {
    const code = randomBytes(5).toString('hex')
    expect(await playitApi<string>('/claim/setup', { code, agent_type: 'self-managed', version: 'server-maker test' })).toBe('WaitingForUserVisit')
    await expect(playitApi('/claim/exchange', { code })).rejects.toBeInstanceOf(PlayitError)
    await expect(playitApi('/agents/rundata', {}, '00ff')).rejects.toThrow(/no longer accepts/)
  })

  it('downloads the official agent and checks its checksum', async () => {
    const dir = join(root!, `playit-${Date.now()}`)
    const m = makeManager(root!, dir)
    await m.load()
    const tunnel = new TunnelService(m, dir, () => {})
    await (tunnel as unknown as { ensureAgent: () => Promise<void> }).ensureAgent()
    const bin = join(dir, 'playit', 'bin', 'playitd')
    expect((await stat(bin)).mode & 0o111).toBeTruthy()
    const { stdout } = await run('/usr/bin/file', [bin])
    expect(stdout).toMatch(/Mach-O universal binary/)
  }, 120_000)
})
