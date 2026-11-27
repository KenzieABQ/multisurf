import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { NetworkInfo, ReachabilityResult, ServerSummary } from '@shared/types'
import { fetchJson } from './http'
import { isActive, message, type ServerManager } from './server-manager'
import { lanAddress } from './system'
import { addMapping, externalIp, findGateway, isPrivateAddress, removeMapping } from './upnp'

const run = promisify(execFile)
const RENEW_MS = 30 * 60_000

/** Getting friends from outside the home network into a server. */
export class NetworkService {
  private mapped = new Map<string, { port: number; timer: NodeJS.Timeout }>()
  private errors = new Map<string, string>()

  constructor(private readonly m: ServerManager) {
    m.on('update', (s) => void this.sync(s))
    m.on('removed', (id) => void this.unmap(id))
  }

  async info(id: string): Promise<NetworkInfo> {
    const config = this.m.configOf(id)
    const gw = await findGateway().catch(() => null)
    const ext = gw ? await externalIp(gw).catch(() => null) : null
    return {
      lanAddress: lanAddress(),
      port: config.port,
      gateway: await defaultGateway(),
      router: { found: !!gw, name: gw?.name, externalIp: ext ?? undefined },
      cgnat: !!ext && isPrivateAddress(ext),
      upnpEnabled: config.upnp,
      upnpMapped: this.mapped.has(id),
      upnpError: this.errors.get(id)
    }
  }

  async setUpnp(id: string, enabled: boolean): Promise<void> {
    await this.m.updateConfig(id, { upnp: enabled })
    if (!enabled) await this.unmap(id)
    else if (this.m.statusOf(id) === 'running') await this.map(id)
    this.m.emitData(id, 'network')
  }

  /**
   * Asks an outside service to connect to the server, the way a friend would.
   * Uses the router's address when it reports one, otherwise ipify.org.
   */
  async check(id: string, via: 'direct' | 'tunnel' = 'direct'): Promise<ReachabilityResult> {
    if (this.m.statusOf(id) !== 'running') throw new Error('Start the server first, then check.')
    const port = this.m.configOf(id).port
    if (via === 'tunnel') {
      const address = this.m.configOf(id).tunnel.address
      if (!address) throw new Error('Set up the playit.gg address first.')
      const status = await fetchJson<{ online: boolean }>(`https://api.mcsrvstat.us/3/${encodeURIComponent(address)}`, 30_000)
      return status.online
        ? { reachable: true, address, detail: 'Friends anywhere can join with this address.' }
        : { reachable: false, address, detail: 'The playit.gg address doesn’t answer yet. It can take a minute after the server starts.' }
    }
    const gw = await findGateway().catch(() => null)
    let ip = gw ? await externalIp(gw).catch(() => null) : null
    if (ip && isPrivateAddress(ip)) {
      return {
        reachable: false,
        address: ip,
        detail: 'Your internet provider shares one public address between many customers, so port forwarding can’t work. A tunnel service is the way around this.'
      }
    }
    ip ??= (await fetchJson<{ ip: string }>('https://api.ipify.org?format=json')).ip
    const address = port === 25565 ? ip : `${ip}:${port}`
    const status = await fetchJson<{ online: boolean }>(`https://api.mcsrvstat.us/3/${encodeURIComponent(`${ip}:${port}`)}`, 30_000)
    return status.online
      ? { reachable: true, address, detail: 'Friends anywhere can join with this address.' }
      : {
          reachable: false,
          address,
          detail: 'The server can’t be reached from the internet yet. Turn on automatic setup, or forward the port on your router.'
        }
  }

  async openRouter(): Promise<string | null> {
    return defaultGateway()
  }

  private async sync(s: ServerSummary): Promise<void> {
    const id = s.config.id
    const want = s.config.upnp && s.state.status === 'running'
    if (want && !this.mapped.has(id)) await this.map(id)
    if (!isActive(s.state.status) && this.mapped.has(id)) await this.unmap(id)
  }

  private async map(id: string): Promise<void> {
    const port = this.m.configOf(id).port
    const lan = lanAddress()
    try {
      const gw = await findGateway()
      if (!gw) throw new Error('Your router doesn’t offer automatic setup (UPnP), or it’s switched off in the router’s settings.')
      if (!lan) throw new Error('This Mac isn’t on a network.')
      await addMapping(gw, port, lan, `Multisurf ${this.m.configOf(id).name}`)
      // Leases expire after an hour, so a crash never leaves a port open for long.
      const timer = setInterval(() => void addMapping(gw, port, lan, `Multisurf ${this.m.configOf(id).name}`).catch(() => {}), RENEW_MS)
      this.mapped.set(id, { port, timer })
      this.errors.delete(id)
    } catch (err) {
      this.errors.set(id, message(err))
    }
    this.m.emitData(id, 'network')
  }

  private async unmap(id: string): Promise<void> {
    const current = this.mapped.get(id)
    if (!current) return
    clearInterval(current.timer)
    this.mapped.delete(id)
    const gw = await findGateway().catch(() => null)
    if (gw) await removeMapping(gw, current.port).catch(() => {})
    this.m.emitData(id, 'network')
  }

  async unmapAll(): Promise<void> {
    await Promise.all([...this.mapped.keys()].map((id) => this.unmap(id)))
  }
}

async function defaultGateway(): Promise<string | null> {
  try {
    const { stdout } = await run('/sbin/route', ['-n', 'get', 'default'])
    return /gateway:\s*([\d.]+)/.exec(stdout)?.[1] ?? null
  } catch {
    return null
  }
}
