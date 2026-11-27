import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { JavaManager } from '../src/main/java'
import { ServerManager } from '../src/main/server-manager'
import { addressOf, PlayitError, TunnelService } from '../src/main/tunnel'

/** A stand-in for api.playit.gg that records what the app asks for. */
function fakePlayit() {
  const calls: { path: string; body: Record<string, unknown>; auth: string | null }[] = []
  let tunnels: Record<string, unknown>[] = []
  let polls = 0
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname
    const body = JSON.parse(String(init.body))
    calls.push({ path, body, auth: new Headers(init.headers).get('Authorization') })
    const ok = (data: unknown) => new Response(JSON.stringify({ status: 'success', data }))
    if (path === '/agents/rundata') {
      // The address appears on the second look, as on the real service.
      if (tunnels.length && polls++ === 0) return ok({ agent_id: 'agent-1', tunnels: [], pending: [{ id: 'tun-1', name: 'x' }] })
      return ok({ agent_id: 'agent-1', tunnels, pending: [] })
    }
    if (path === '/tunnels/create') {
      tunnels = [
        {
          id: 'tun-1',
          name: body.name,
          local_port: (body.origin as { data: { local_port: number } }).data.local_port,
          tunnel_type: 'minecraft-java',
          assigned_domain: 'maple-river.joinmc.link',
          custom_domain: null,
          port: { from: 41234, to: 41234 },
          disabled: null
        }
      ]
      return ok({ id: 'tun-1' })
    }
    if (path === '/tunnels/update') {
      tunnels = tunnels.map((t) => ({ ...t, local_port: body.local_port }))
      return ok(null)
    }
    return new Response(JSON.stringify({ status: 'fail', data: 'NotSetup' }))
  })
  return { fetch, calls }
}

describe('playit tunnel', () => {
  let dir = ''
  afterEach(async () => {
    vi.unstubAllGlobals()
    if (dir) await rm(dir, { recursive: true, force: true })
  })

  it('creates a Minecraft tunnel for the server, waits for its address and follows port changes', async () => {
    dir = await mkdtemp(join(tmpdir(), 'sm-tunnel-'))
    const m = new ServerManager({ root: dir, java: new JavaManager(join(dir, 'java'), join(dir, 'dl')), maxMemoryMb: 4096, trash: async () => {}, firstPort: 25900 })
    await m.load()
    const { config } = await m.create({ name: 'T', kind: 'vanilla', version: '0', memoryMb: 1024, eulaAccepted: true, startWhenReady: false })
    const id = config.id
    // Already linked, with the agent already downloaded.
    await mkdir(join(dir, 'playit', 'bin'), { recursive: true })
    await writeFile(join(dir, 'playit', 'bin', 'playitd'), '')
    await writeFile(join(dir, 'playit', 'secret'), 'abcdef0123456789')

    const api = fakePlayit()
    vi.stubGlobal('fetch', api.fetch)
    const tunnel = new TunnelService(m, dir, () => {})
    await tunnel.setEnabled(id, true)

    const create = api.calls.find((c) => c.path === '/tunnels/create')!
    expect(create.auth).toBe('Agent-Key abcdef0123456789')
    expect(create.body).toMatchObject({
      name: `multisurf-${id}`,
      tunnel_type: 'minecraft-java',
      port_type: 'tcp',
      port_count: 1,
      origin: { type: 'agent', data: { agent_id: 'agent-1', local_ip: '127.0.0.1', local_port: m.configOf(id).port } }
    })
    expect(m.configOf(id).tunnel).toEqual({ enabled: true, tunnelId: 'tun-1', address: 'maple-river.joinmc.link' })
    expect((await tunnel.status(id)).error).toBeNull()

    // The port changes; the next check moves the tunnel instead of making a new one.
    await m.updateConfig(id, { port: 25999 })
    await (tunnel as unknown as { ensureTunnel: (id: string) => Promise<void> }).ensureTunnel(id)
    expect(api.calls.filter((c) => c.path === '/tunnels/create')).toHaveLength(1)
    expect(api.calls.find((c) => c.path === '/tunnels/update')?.body).toMatchObject({ tunnel_id: 'tun-1', local_port: 25999 })

    // Unlinking forgets the key and the address.
    await tunnel.unlink()
    expect(m.configOf(id).tunnel).toEqual({ enabled: false })
    await expect(readFile(join(dir, 'playit', 'secret'))).rejects.toThrow()
  }, 30_000)

  it('formats addresses and errors', () => {
    const base = { id: 'x', name: null, local_port: 1, custom_domain: null, port: { from: 41234, to: 41234 }, disabled: null, assigned_domain: 'a.joinmc.link' }
    expect(addressOf({ ...base, tunnel_type: 'minecraft-java' })).toBe('a.joinmc.link')
    expect(addressOf({ ...base, tunnel_type: null })).toBe('a.joinmc.link:41234')
    expect(new PlayitError('RequiresVerifiedAccount').message).toMatch(/Verify your email/)
    expect(new PlayitError('SomethingNew').message).toMatch(/SomethingNew/)
  })
})
