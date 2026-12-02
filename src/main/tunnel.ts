import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { chmod, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { TunnelStatus } from '@shared/types'
import { exists } from './files'
import { downloadFile, fetchJson, request } from './http'
import { isActive, message, type ServerManager } from './server-manager'

// playit.gg gives a server a public address without touching the router. The app
// downloads playit's own open-source agent (BSD-2), links it to the user's free
// playit.gg account through playit's approval page, creates one Minecraft tunnel
// per server, and runs the agent only while a server that uses it is running.

const API = 'https://api.playit.gg'
const RELEASE = 'https://api.github.com/repos/playit-cloud/playit-agent/releases/latest'
const ASSET = 'playit-macos-universal.tar.gz'
const VERSION_TEXT = 'multisurf 0.1'
const run = promisify(execFile)

const FRIENDLY: Record<string, string> = {
  RequiresVerifiedAccount: 'Verify your email address on playit.gg, then try again.',
  RequiresPlayitPremium: 'This kind of tunnel needs playit.gg Premium.',
  AgentVersionTooOld: 'playit.gg hasn’t heard from this Mac’s agent yet. Press Try again in a few seconds.',
  AgentNotFound: 'playit.gg doesn’t recognize this Mac. If Try again doesn’t help, unlink below and turn this on again.',
  InvalidAgentKey: 'playit.gg no longer accepts this Mac’s key. Unlink below, then turn this on again.',
  InvalidAgentId: 'playit.gg doesn’t recognize this Mac. If Try again doesn’t help, unlink below and turn this on again.',
  CodeExpired: 'The approval link expired. Start again.',
  CodeNotFound: 'The approval link expired. Start again.',
  UserRejected: 'The request was declined on playit.gg.',
  TunnelNameTooLong: 'playit.gg refused the tunnel name.',
  TooManyRequests: 'playit.gg is busy. Try again in a minute.'
}

export class PlayitError extends Error {
  constructor(readonly code: string) {
    super(FRIENDLY[code] ?? `playit.gg refused the request (${code}).`)
  }
}

/** playit.gg's API: POST JSON, answered with {status, data}. */
export async function playitApi<T>(path: string, body: unknown, secret?: string): Promise<T> {
  let res: Response
  try {
    // Through macOS's networking too when Node's is refused (see http.ts). There's
    // no mirror of an account API, so a network that blocks playit.gg stays blocked.
    res = await request(API + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(secret ? { Authorization: `Agent-Key ${secret}` } : {}) },
      body: JSON.stringify(body),
      timeoutMs: 15_000,
      noMirrors: true
    })
  } catch {
    throw new Error('Couldn’t reach playit.gg. This network may block it: school and work networks often do. Try another network, such as a phone hotspot.')
  }
  if (res.status === 429) throw new PlayitError('TooManyRequests')
  const json = (await res.json().catch(() => null)) as { status?: string; data?: unknown } | null
  if (json?.status === 'success') return json.data as T
  if (json?.status === 'fail') throw new PlayitError(typeof json.data === 'string' ? json.data : JSON.stringify(json.data))
  const detail = (json?.data as { message?: string } | undefined)?.message
  throw new PlayitError(detail ?? `HTTP ${res.status}`)
}

interface Release {
  tag_name: string
  assets: { name: string; browser_download_url: string; digest?: string }[]
}

interface RunData {
  agent_id: string
  tunnels: {
    id: string
    name: string | null
    local_port: number
    tunnel_type: string | null
    assigned_domain: string
    custom_domain: string | null
    port: { from: number; to: number }
    disabled: string | null
  }[]
  pending: { id: string; name: string | null }[]
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
/** Steps go to the app's own log, so a failed setup can be traced. The key is never logged. */
const log = (line: string) => console.log(`[playit] ${line}`)
const tunnelName = (id: string) => `multisurf-${id}`

export function addressOf(t: RunData['tunnels'][number]): string {
  const host = t.custom_domain || t.assigned_domain
  // Minecraft tunnels get a DNS record that carries the port, so the name alone works.
  return t.tunnel_type === 'minecraft-java' ? host : `${host}:${t.port.from}`
}

export class TunnelService {
  private readonly dir: string
  private agent: ChildProcess | null = null
  private starting = false
  private stopping = false
  private agentLog: string[] = []
  private restarts: number[] = []
  private link: { code: string; url: string; cancelled: boolean } | null = null
  private busy: string | null = null
  private error: string | null = null
  private lastStatus = new Map<string, string>()
  /** Keeps the agent running while a tunnel is being set up, even with no server running. */
  private warming = 0

  constructor(
    private readonly m: ServerManager,
    root: string,
    private readonly openUrl: (url: string) => void
  ) {
    this.dir = join(root, 'playit')
    m.on('update', (s) => {
      const before = this.lastStatus.get(s.config.id)
      this.lastStatus.set(s.config.id, s.state.status)
      // Re-check the tunnel at each start, in case the server's port changed.
      if (before !== 'starting' && s.state.status === 'starting' && s.config.tunnel.enabled) void this.ensureTunnel(s.config.id)
      void this.syncAgent()
    })
    void this.stopLeftoverAgent()
  }

  private get bin() {
    return join(this.dir, 'bin', 'playitd')
  }
  private get secretPath() {
    return join(this.dir, 'secret')
  }
  private get pidPath() {
    return join(this.dir, 'playitd.pid')
  }
  // Unix socket paths are limited to about 100 characters, so keep this one short.
  private get socketPath() {
    return join(tmpdir(), `multisurf-playit-${process.getuid?.() ?? 0}.sock`)
  }

  async status(id: string): Promise<TunnelStatus> {
    const t = this.m.configOf(id).tunnel
    return {
      agentInstalled: await exists(this.bin),
      linked: !!(await this.secret()),
      linkUrl: this.link?.url ?? null,
      agentRunning: !!this.agent,
      busy: this.busy,
      error: this.error,
      enabled: t.enabled,
      address: t.address ?? null
    }
  }

  // ------------------------------------------------------------------ setup

  async setEnabled(id: string, enabled: boolean): Promise<void> {
    const current = this.m.configOf(id).tunnel
    await this.m.updateConfig(id, { tunnel: { ...current, enabled } })
    this.error = null
    if (!enabled) {
      await this.syncAgent()
      return this.changed()
    }
    try {
      await this.ensureAgent()
    } catch (err) {
      this.error = message(err)
      return this.changed()
    }
    if (!(await this.secret())) return this.startLink()
    await this.ensureTunnel(id)
    await this.syncAgent()
  }

  /** Downloads playit's agent from its official GitHub release and checks it against the published SHA-256. */
  private async ensureAgent(): Promise<void> {
    if (await exists(this.bin)) return
    this.setBusy('Downloading playit')
    const staging = join(this.dir, '.staging')
    const archive = join(this.dir, ASSET)
    try {
      const release = await fetchJson<Release>(RELEASE)
      const asset = release.assets.find((a) => a.name === ASSET)
      const sha256 = asset?.digest?.startsWith('sha256:') ? asset.digest.slice(7) : null
      if (!asset || !sha256) throw new Error('playit’s latest release has no verified Mac download.')
      if (!asset.browser_download_url.startsWith('https://github.com/playit-cloud/')) throw new Error('playit’s download isn’t on its official page.')
      await downloadFile(asset.browser_download_url, archive, { sha256 })
      await rm(staging, { recursive: true, force: true })
      await mkdir(staging, { recursive: true })
      await run('/usr/bin/tar', ['-xzf', archive, '-C', staging])
      const found = await findFile(staging, 'playitd')
      if (!found) throw new Error('The playit download didn’t contain its agent.')
      await mkdir(join(this.dir, 'bin'), { recursive: true })
      await rename(found, this.bin)
      await chmod(this.bin, 0o755)
      await writeFile(join(this.dir, 'version'), release.tag_name)
    } finally {
      await rm(staging, { recursive: true, force: true })
      await rm(archive, { force: true })
      this.setBusy(null)
    }
  }

  /** Opens playit.gg's own approval page; the user signs in there and approves this Mac. */
  async startLink(): Promise<void> {
    if (this.link) return this.openUrl(this.link.url)
    const code = randomBytes(5).toString('hex')
    try {
      await playitApi<string>('/claim/setup', { code, agent_type: 'self-managed', version: VERSION_TEXT })
    } catch (err) {
      this.error = message(err)
      return this.changed()
    }
    const link = { code, url: `https://playit.gg/claim/${code}`, cancelled: false }
    this.link = link
    this.error = null
    this.changed()
    this.openUrl(link.url)
    void this.waitForApproval(link)
  }

  cancelLink(): void {
    if (!this.link) return
    this.link.cancelled = true
    this.link = null
    this.changed()
  }

  private async waitForApproval(link: { code: string; cancelled: boolean }): Promise<void> {
    const deadline = Date.now() + 15 * 60_000
    let linked = false
    try {
      while (!link.cancelled && Date.now() < deadline) {
        const status = await playitApi<string>('/claim/setup', { code: link.code, agent_type: 'self-managed', version: VERSION_TEXT })
        if (status === 'UserRejected') throw new PlayitError('UserRejected')
        if (status === 'UserAccepted') {
          const { secret_key } = await playitApi<{ secret_key: string }>('/claim/exchange', { code: link.code })
          if (!/^[0-9a-f]+$/i.test(secret_key.trim())) throw new Error('playit.gg sent a key the app can’t use.')
          await mkdir(this.dir, { recursive: true })
          await writeFile(this.secretPath, secret_key.trim(), { mode: 0o600 })
          linked = true
          break
        }
        await sleep(2000)
      }
      if (!link.cancelled && !linked) throw new PlayitError('CodeExpired')
    } catch (err) {
      if (!link.cancelled) this.error = message(err)
    } finally {
      if (this.link === link) this.link = null
      this.changed()
    }
    if (!linked) return
    log('Linked to playit.gg')
    await this.resume()
  }

  /** Forgets this Mac's playit key. Tunnels stay in the playit.gg account until deleted there. */
  async unlink(): Promise<void> {
    this.cancelLink()
    await this.stopAgent()
    await rm(this.secretPath, { force: true })
    for (const s of this.m.list()) {
      if (s.config.tunnel.tunnelId || s.config.tunnel.enabled) await this.m.updateConfig(s.config.id, { tunnel: { enabled: false } })
    }
    this.error = null
    this.changed()
  }

  /** Finishes setup for servers that want a tunnel but don't have an address yet, such as after a restart. */
  async resume(): Promise<void> {
    if (!(await this.secret())) return
    for (const s of this.m.list()) {
      if (s.config.tunnel.enabled && !s.config.tunnel.address) await this.ensureTunnel(s.config.id)
    }
    await this.syncAgent()
  }

  /**
   * playit.gg only accepts tunnels for an agent that has connected at least once and
   * reported its version, so a freshly linked Mac runs the agent briefly first.
   */
  private async registerAgent(secret: string): Promise<void> {
    if (this.agent) return
    this.setBusy('Connecting this Mac to playit.gg')
    await this.startAgent()
    for (let i = 0; i < 20 && this.agent; i++) {
      await sleep(1000)
      const ok = await playitApi('/agents/rundata', {}, secret).then(
        () => true,
        () => false
      )
      if (ok && i >= 3) return
    }
    if (!this.agent) throw new Error(`playit’s agent stopped while connecting.${this.lastAgentError()}`)
  }

  private lastAgentError(): string {
    const line = this.agentLog.filter((l) => /error|fail|denied|invalid/i.test(l)).at(-1)
    return line ? ` ${line.slice(0, 160)}` : ''
  }

  /** Creates this server's tunnel if needed, keeps its local port current, and records its address. */
  private async ensureTunnel(id: string, retried = false): Promise<void> {
    const secret = await this.secret()
    if (!secret) return
    this.warming++
    try {
      await this.registerAgent(secret)
      this.setBusy('Getting your public address')
      const config = this.m.configOf(id)
      let data = await playitApi<RunData>('/agents/rundata', {}, secret)
      const find = (d: RunData) => d.tunnels.find((t) => t.id === this.m.configOf(id).tunnel.tunnelId) ?? d.tunnels.find((t) => t.name === tunnelName(id))
      let tunnel = find(data)
      const pending = data.pending.some((p) => p.id === config.tunnel.tunnelId || p.name === tunnelName(id))
      if (!tunnel && !pending) {
        const created = await playitApi<{ id: string }>(
          '/tunnels/create',
          {
            name: tunnelName(id),
            tunnel_type: 'minecraft-java',
            port_type: 'tcp',
            port_count: 1,
            origin: { type: 'agent', data: { agent_id: data.agent_id, local_ip: '127.0.0.1', local_port: config.port } },
            enabled: true,
            alloc: null,
            firewall_id: null,
            proxy_protocol: null
          },
          secret
        )
        await this.m.updateConfig(id, { tunnel: { ...this.m.configOf(id).tunnel, tunnelId: created.id } })
      }
      // playit.gg assigns the address a few seconds after creating the tunnel.
      for (let i = 0; i < 30 && !tunnel; i++) {
        await sleep(2000)
        data = await playitApi<RunData>('/agents/rundata', {}, secret)
        tunnel = find(data)
      }
      if (!tunnel) throw new Error('playit.gg is still preparing the address. Try again in a minute.')
      const port = this.m.configOf(id).port
      if (tunnel.local_port !== port) {
        await playitApi('/tunnels/update', { tunnel_id: tunnel.id, local_ip: '127.0.0.1', local_port: port, agent_id: data.agent_id, enabled: true }, secret)
      }
      await this.m.updateConfig(id, { tunnel: { enabled: this.m.configOf(id).tunnel.enabled, tunnelId: tunnel.id, address: addressOf(tunnel) } })
      this.error = tunnel.disabled ? 'playit.gg has switched this tunnel off. Check it on playit.gg.' : null
      log(`Tunnel ready for ${this.m.configOf(id).name}: ${addressOf(tunnel)}`)
    } catch (err) {
      log(`Tunnel setup failed: ${err instanceof PlayitError ? err.code : message(err)}`)
      if (!retried && err instanceof PlayitError && (err.code === 'AgentVersionTooOld' || err.code === 'AgentNotFound')) {
        // The agent may still be registering; give it a moment and try once more.
        await sleep(5000)
        this.warming--
        return this.ensureTunnel(id, true)
      }
      this.error = message(err)
    } finally {
      this.setBusy(null)
    }
    this.warming--
    await this.syncAgent()
  }

  // ------------------------------------------------------------ the agent

  /** Runs the agent while any server with a tunnel runs. */
  private async syncAgent(): Promise<void> {
    const want = this.warming > 0 || this.m.list().some((s) => s.config.tunnel.enabled && s.config.tunnel.tunnelId && isActive(s.state.status))
    if (want && !this.agent && !this.starting) await this.startAgent()
    if (!want && this.agent) await this.stopAgent()
  }

  private async startAgent(): Promise<void> {
    this.starting = true
    try {
      if (!(await exists(this.bin)) || !(await this.secret())) return
      await rm(this.socketPath, { force: true })
      const child = spawn(this.bin, ['--secret-path', this.secretPath, '--socket-path', this.socketPath, '--log-path', join(this.dir, 'playitd.log')], {
        stdio: ['ignore', 'pipe', 'pipe']
      })
      this.agent = child
      this.stopping = false
      if (child.pid) await writeFile(this.pidPath, String(child.pid))
      log(`Agent started (pid ${child.pid})`)
      const remember = (chunk: Buffer) => {
        this.agentLog.push(...chunk.toString().split('\n').filter(Boolean))
        this.agentLog = this.agentLog.slice(-40)
      }
      child.stdout?.on('data', remember)
      child.stderr?.on('data', remember)
      child.on('error', (err) => {
        this.error = `playit couldn’t start: ${err.message}`
        this.changed()
      })
      child.on('exit', (code) => {
        log(`Agent exited (code ${code})`)
        if (this.agent === child) this.agent = null
        void rm(this.pidPath, { force: true })
        if (!this.stopping) {
          const now = Date.now()
          this.restarts = [...this.restarts.filter((t) => now - t < 10 * 60_000), now]
          if (this.restarts.length <= 3) {
            setTimeout(() => void this.syncAgent(), 3000)
          } else {
            const last = this.agentLog.filter((l) => /error|fail/i.test(l)).at(-1)
            this.error = `playit stopped unexpectedly (exit code ${code}).${last ? ` ${last}` : ''}`
          }
        }
        this.changed()
      })
    } finally {
      this.starting = false
      this.changed()
    }
  }

  async stopAgent(): Promise<void> {
    const child = this.agent
    if (!child) return
    this.stopping = true
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        child.kill('SIGKILL')
        resolve()
      }, 5000)
      child.once('exit', () => {
        clearTimeout(timer)
        resolve()
      })
      child.kill('SIGTERM')
    })
    this.agent = null
  }

  /** An agent left running by a crashed app would share this Mac's key with the next one. */
  private async stopLeftoverAgent(): Promise<void> {
    try {
      const pid = Number(await readFile(this.pidPath, 'utf8'))
      const { stdout } = await run('/bin/ps', ['-o', 'command=', '-p', String(pid)])
      if (stdout.includes(this.bin)) process.kill(pid, 'SIGTERM')
    } catch {
      // Nothing left over.
    }
    await rm(this.pidPath, { force: true })
  }

  // ---------------------------------------------------------------- helpers

  private async secret(): Promise<string | null> {
    try {
      const s = (await readFile(this.secretPath, 'utf8')).trim()
      return /^[0-9a-f]+$/i.test(s) ? s : null
    } catch {
      return null
    }
  }

  private setBusy(busy: string | null): void {
    this.busy = busy
    this.changed()
  }

  private changed(): void {
    for (const s of this.m.list()) this.m.emitData(s.config.id, 'network')
  }
}

async function findFile(dir: string, name: string, depth = 3): Promise<string | null> {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isFile() && entry.name === name) return path
    if (entry.isDirectory() && depth > 0) {
      const found = await findFile(path, name, depth - 1)
      if (found) return found
    }
  }
  return null
}
