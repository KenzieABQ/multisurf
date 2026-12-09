// Remote control's meeting point (src-tauri/src/remote/relay.rs), for Macs that can't
// reach each other directly: a school or work Mac whose firewall blocks incoming
// connections, or two Macs on different networks. Both connect out to here over
// WebSockets, and a Room per host passes bytes between them. Those bytes are the Macs'
// own TLS 1.3, pinned to each other's certificates, so the relay can't read or change
// them.
//
//   /remote/<room>/host?key=<key>         the host Mac waits here for visitors
//   /remote/<room>/connect                a paired Mac asks for the host
//   /remote/<room>/accept/<id>?key=<key>  the host takes visitor <id>
//
// <room> is the SHA-256 (hex) of the host's key. Invite codes carry the room, so a
// paired Mac can visit, but only the host, which has the key, can wait there.

import { DurableObject } from 'cloudflare:workers'

const ROOM = /^[0-9a-f]{64}$/
const VISIT = /^[0-9a-f]{16}$/
/** Visitors the host hasn't taken yet, and connections open at once, per room. */
const MAX_WAITING = 8
const MAX_OPEN = 64

export async function remote(request, env, url) {
  const [, , room, kind, id, ...rest] = url.pathname.split('/')
  const ok = ROOM.test(room ?? '') && !rest.length && (kind === 'accept' ? VISIT.test(id ?? '') : (kind === 'host' || kind === 'connect') && id === undefined)
  if (!ok) return new Response('Not found', { status: 404 })
  if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') return new Response('WebSocket only', { status: 426 })
  if (kind !== 'connect') {
    const key = url.searchParams.get('key') ?? ''
    if (key.length < 16 || key.length > 128 || (await sha256(key)) !== room) return new Response('Wrong key', { status: 403 })
  }
  const stub = env.ROOMS.get(env.ROOMS.idFromName(room))
  return stub.fetch(new Request(`https://room/${kind}/${id ?? ''}`, { headers: request.headers }))
}

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env)
    // The host's keepalive, answered without waking the Room.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'))
  }

  async fetch(request) {
    const [, kind, id] = new URL(request.url).pathname.split('/')
    if (this.ctx.getWebSockets().length >= MAX_OPEN) return new Response('Busy', { status: 429 })
    const [mine, theirs] = Object.values(new WebSocketPair())

    if (kind === 'host') {
      // A host coming back replaces the connection it lost.
      for (const old of this.ctx.getWebSockets('host')) shut(old, 4001, 'Replaced')
      this.ctx.acceptWebSocket(theirs, ['host'])
      theirs.serializeAttachment({ role: 'host' })
    } else if (kind === 'connect') {
      const host = this.ctx.getWebSockets('host')[0]
      if (!host) return new Response('offline', { status: 503 })
      const waiting = this.ctx.getWebSockets('visitor').filter((ws) => !ws.deserializeAttachment()?.paired)
      if (waiting.length >= MAX_WAITING) return new Response('Busy', { status: 429 })
      const visit = hex(crypto.getRandomValues(new Uint8Array(8)))
      this.ctx.acceptWebSocket(theirs, ['visitor', `v:${visit}`])
      theirs.serializeAttachment({ role: 'visitor', visit, paired: false })
      host.send(JSON.stringify({ open: visit }))
    } else {
      const visitor = this.ctx.getWebSockets(`v:${id}`)[0]
      const a = visitor?.deserializeAttachment()
      if (!visitor || a.paired) return new Response('Gone', { status: 404 })
      this.ctx.acceptWebSocket(theirs, [`h:${id}`])
      theirs.serializeAttachment({ role: 'taken', visit: id })
      visitor.serializeAttachment({ ...a, paired: true })
      // The visitor starts its TLS handshake once it hears this.
      visitor.send('ready')
    }
    return new Response(null, { status: 101, webSocket: mine })
  }

  webSocketMessage(ws, message) {
    // Only the Macs' TLS records travel as binary; text is the relay's own.
    if (typeof message === 'string') return
    this.peer(ws)?.send(message)
  }

  webSocketClose(ws) {
    this.drop(ws)
  }

  webSocketError(ws) {
    this.drop(ws)
  }

  peer(ws) {
    const a = ws.deserializeAttachment()
    if (a?.role === 'visitor') return this.ctx.getWebSockets(`h:${a.visit}`)[0]
    if (a?.role === 'taken') return this.ctx.getWebSockets(`v:${a.visit}`)[0]
    return undefined
  }

  /** One side went away: so does the other. */
  drop(ws) {
    const peer = this.peer(ws)
    if (peer) shut(peer, 1000, 'Closed')
    shut(ws, 1000, 'Closed')
  }
}

function shut(ws, code, reason) {
  try {
    ws.close(code, reason)
  } catch {
    // Already closed.
  }
}

const hex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')

async function sha256(text) {
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))))
}
