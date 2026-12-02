import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, rename, rm } from 'node:fs/promises'
import { dirname } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { promisify } from 'node:util'

const run = promisify(execFile)

// Generic client name. Never put the user's details here.
export const USER_AGENT = 'Multisurf/0.1 (desktop app)'

/** Downloads a small file into memory. */
export async function fetchBuffer(url: string, timeoutMs = 20_000): Promise<Buffer> {
  const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(timeoutMs) })
  if (!res.ok) throw new Error(`Request to ${new URL(url).host} failed (${res.status})`)
  return Buffer.from(await res.arrayBuffer())
}

export async function fetchJson<T>(url: string, timeoutMs = 20_000): Promise<T> {
  const res = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
    signal: AbortSignal.timeout(timeoutMs)
  })
  if (!res.ok) throw new Error(`Request to ${new URL(url).host} failed (${res.status})`)
  return (await res.json()) as T
}

export interface DownloadOptions {
  sha1?: string
  sha256?: string
  sha512?: string
  onProgress?: (received: number, total: number) => void
  /** Stops the download; it then rejects and leaves nothing behind. */
  signal?: AbortSignal
}

/**
 * Downloads to `dest`, checking the hash before the file appears.
 * A partial or corrupt download never takes the final name.
 */
export async function downloadFile(url: string, dest: string, opts: DownloadOptions = {}): Promise<void> {
  await mkdir(dirname(dest), { recursive: true })
  const part = `${dest}.part`
  let res: Response
  try {
    res = await fetch(url, { headers: { 'User-Agent': USER_AGENT }, redirect: 'follow', signal: opts.signal })
  } catch (err) {
    // The connection itself failed, often because a school or work network inspects
    // HTTPS. macOS's curl trusts everything the Mac's keychain does, so try it.
    if (opts.signal?.aborted) throw err
    return downloadWithCurl(url, dest, opts).catch(() => {
      throw err
    })
  }
  if (!res.ok || !res.body) throw new Error(`Download from ${new URL(url).host} failed (${res.status})`)

  const total = Number(res.headers.get('content-length') ?? 0)
  const algo = opts.sha512 ? 'sha512' : opts.sha256 ? 'sha256' : opts.sha1 ? 'sha1' : null
  const expected = (opts.sha512 ?? opts.sha256 ?? opts.sha1)?.toLowerCase()
  const hash = algo ? createHash(algo) : null
  let received = 0
  let lastReport = 0

  const meter = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      received += chunk.length
      hash?.update(chunk)
      const now = Date.now()
      if (opts.onProgress && now - lastReport > 100) {
        lastReport = now
        opts.onProgress(received, total)
      }
      cb(null, chunk)
    }
  })

  try {
    await pipeline(Readable.fromWeb(res.body as never), meter, createWriteStream(part), { signal: opts.signal })
    opts.onProgress?.(received, total || received)
    if (hash && expected) {
      const actual = hash.digest('hex')
      if (actual !== expected) throw new Error('The download was damaged (checksum mismatch). Try again.')
    }
    await rename(part, dest)
  } catch (err) {
    await rm(part, { force: true })
    throw err
  }
}

async function downloadWithCurl(url: string, dest: string, opts: DownloadOptions): Promise<void> {
  const part = `${dest}.part`
  const algo = opts.sha512 ? 'sha512' : opts.sha256 ? 'sha256' : opts.sha1 ? 'sha1' : null
  const expected = (opts.sha512 ?? opts.sha256 ?? opts.sha1)?.toLowerCase()
  try {
    await run('/usr/bin/curl', ['-fsSL', '--retry', '2', '--connect-timeout', '20', '-A', USER_AGENT, '-o', part, url], { signal: opts.signal })
    if (algo && expected) {
      const hash = createHash(algo)
      await pipeline(createReadStream(part), hash)
      if (hash.digest('hex') !== expected) throw new Error('The download was damaged (checksum mismatch). Try again.')
    }
    await rename(part, dest)
  } catch (err) {
    await rm(part, { force: true })
    throw err
  }
}
