// The engine's side of the engine protocol (see engine/PROTOCOL.md).
//
// One JSON object per line on stdin/stdout:
//   host → engine  {"id": 7, "method": "servers:start", "args": ["ab12cd34"]}
//   engine → host  {"id": 7, "result": null}            or {"id": 7, "error": "message"}
//   engine → host  {"event": "servers:update", "args": [summary]}
//   engine → host  {"req": 3, "method": "dialog:open", "args": [options]}   (needs the host's UI)
//   host → engine  {"req": 3, "result": {...}}            or {"req": 3, "error": "message"}
//
// stdout carries only protocol lines; everything else is logged to stderr.

import { createInterface } from 'node:readline'

type Handler = (...args: unknown[]) => unknown

export const handlers = new Map<string, Handler>()

const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>()
let nextReq = 1

function write(message: object): void {
  process.stdout.write(`${JSON.stringify(message, replacer)}\n`)
}

/** Buffers and typed arrays travel as base64 strings rather than arrays of numbers. */
function replacer(_key: string, value: unknown): unknown {
  if (value && typeof value === 'object' && (value as { type?: string }).type === 'Buffer' && Array.isArray((value as { data?: unknown }).data)) {
    return Buffer.from((value as { data: number[] }).data).toString('base64')
  }
  if (value instanceof Uint8Array) return Buffer.from(value).toString('base64')
  return value
}

export function emit(channel: string, args: unknown[]): void {
  write({ event: channel, args })
}

/** Asks the host to do something only it can, such as showing a file dialog. */
export function hostRequest<T>(method: string, args: unknown[]): Promise<T> {
  const req = nextReq++
  return new Promise<T>((resolve, reject) => {
    pending.set(req, { resolve: resolve as (v: unknown) => void, reject })
    write({ req, method, args })
  })
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/** Reads requests until the host closes stdin, then runs `onClose`. */
export function serve(onClose: () => Promise<void>): void {
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity })
  lines.on('line', async (line) => {
    let msg: { id?: number; req?: number; method?: string; args?: unknown; result?: unknown; error?: string }
    try {
      msg = JSON.parse(line)
    } catch {
      return
    }
    if (typeof msg.req === 'number') {
      const waiter = pending.get(msg.req)
      pending.delete(msg.req)
      if (!waiter) return
      if (msg.error) waiter.reject(new Error(msg.error))
      else waiter.resolve(msg.result)
      return
    }
    const id = msg.id
    const fn = msg.method ? handlers.get(msg.method) : undefined
    if (!fn) return write({ id, error: `Unknown method: ${msg.method}` })
    try {
      const result = await fn(...(Array.isArray(msg.args) ? msg.args : []))
      write({ id, result: result === undefined ? null : result })
    } catch (err) {
      write({ id, error: messageOf(err) })
    }
  })
  lines.on('close', () => {
    void onClose().finally(() => process.exit(0))
  })
}
