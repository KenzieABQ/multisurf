import { randomBytes } from 'node:crypto'
import { EventEmitter } from 'node:events'

// Minecraft 1.21.9 and later include an official management API: JSON-RPC over a
// WebSocket on localhost. It reads and changes game rules, players and many settings
// on a running server, without a restart and without scraping console text.

export interface MgmtEvents {
  notification: [method: string, params: unknown[]]
  close: []
}

export class ManagementClient extends EventEmitter<MgmtEvents> {
  private ws: WebSocket
  private nextId = 0
  private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>()
  closed = false

  private constructor(ws: WebSocket) {
    super()
    this.ws = ws
    ws.onmessage = (event) => this.onMessage(String(event.data))
    ws.onclose = () => {
      this.closed = true
      for (const p of this.pending.values()) {
        clearTimeout(p.timer)
        p.reject(new Error('The server closed its management connection.'))
      }
      this.pending.clear()
      this.emit('close')
    }
  }

  static connect(port: number, secret: string, timeoutMs = 5000): Promise<ManagementClient> {
    return new Promise((resolve, reject) => {
      // Node's WebSocket accepts headers as an extension of the browser API.
      const Ctor = WebSocket as unknown as new (url: string, opts: { headers: Record<string, string> }) => WebSocket
      const ws = new Ctor(`ws://127.0.0.1:${port}`, { headers: { Authorization: `Bearer ${secret}` } })
      const timer = setTimeout(() => {
        ws.close()
        reject(new Error('Management connection timed out'))
      }, timeoutMs)
      ws.onopen = () => {
        clearTimeout(timer)
        resolve(new ManagementClient(ws))
      }
      ws.onerror = () => {
        clearTimeout(timer)
        reject(new Error('Management connection failed'))
      }
    })
  }

  call<T = unknown>(method: string, params: unknown[] = [], timeoutMs = 10_000): Promise<T> {
    if (this.closed) return Promise.reject(new Error('The management connection is closed.'))
    const id = ++this.nextId
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error('The server didn’t answer in time.'))
      }, timeoutMs)
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer })
      this.ws.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }))
    })
  }

  close(): void {
    if (!this.closed) this.ws.close()
  }

  private onMessage(text: string): void {
    let msg: { id?: number; method?: string; params?: unknown[]; result?: unknown; error?: { message?: string } }
    try {
      msg = JSON.parse(text)
    } catch {
      return
    }
    if (typeof msg.id === 'number' && this.pending.has(msg.id)) {
      const p = this.pending.get(msg.id)!
      this.pending.delete(msg.id)
      clearTimeout(p.timer)
      if (msg.error) p.reject(new Error(msg.error.message ?? 'The server refused the request.'))
      else p.resolve(msg.result)
    } else if (msg.method) {
      this.emit('notification', msg.method, msg.params ?? [])
    }
  }
}

/** A secret only this app and the server know. The API listens on localhost only. */
export function newSecret(): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
  return [...randomBytes(40)].map((b) => alphabet[b % alphabet.length]).join('')
}

/**
 * Settings a running server can change instantly through the API, mapped from their
 * server.properties names. The server also writes them back to the file itself.
 */
export const LIVE_SETTINGS: Record<string, { method: string; kind: 'string' | 'int' | 'bool' }> = {
  difficulty: { method: 'difficulty', kind: 'string' },
  gamemode: { method: 'game_mode', kind: 'string' },
  'force-gamemode': { method: 'force_game_mode', kind: 'bool' },
  'max-players': { method: 'max_players', kind: 'int' },
  motd: { method: 'motd', kind: 'string' },
  'view-distance': { method: 'view_distance', kind: 'int' },
  'simulation-distance': { method: 'simulation_distance', kind: 'int' },
  'allow-flight': { method: 'allow_flight', kind: 'bool' },
  'spawn-protection': { method: 'spawn_protection_radius', kind: 'int' },
  'player-idle-timeout': { method: 'player_idle_timeout', kind: 'int' },
  'pause-when-empty-seconds': { method: 'pause_when_empty_seconds', kind: 'int' },
  'white-list': { method: 'use_allowlist', kind: 'bool' },
  'enforce-whitelist': { method: 'enforce_allowlist', kind: 'bool' },
  'accepts-transfers': { method: 'accept_transfers', kind: 'bool' },
  'hide-online-players': { method: 'hide_online_players', kind: 'bool' },
  'entity-broadcast-range-percentage': { method: 'entity_broadcast_range', kind: 'int' },
  'op-permission-level': { method: 'operator_user_permission_level', kind: 'int' },
  'status-heartbeat-interval': { method: 'status_heartbeat_interval', kind: 'int' },
  'enable-status': { method: 'status_replies', kind: 'bool' }
}

export function liveValue(kind: 'string' | 'int' | 'bool', raw: string): string | number | boolean {
  if (kind === 'int') return Number(raw)
  if (kind === 'bool') return raw === 'true'
  return raw
}
