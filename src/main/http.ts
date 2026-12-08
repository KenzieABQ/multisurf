import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { promisify } from 'node:util'
import { candidatesOf, noteFailure, noteSuccess, worthRetrying } from './mirrors'

const run = promisify(execFile)

/** A public DNS-over-HTTPS resolver, by address so finding it needs no lookup. */
const DOH = ['--doh-url', 'https://1.1.1.1/dns-query']

// Generic client name. Never put the user's details here.
export const USER_AGENT = 'Multisurf/0.1 (desktop app)'

// Every request here tries, in order:
//   1. the official site, with Node's own networking;
//   2. the same site through macOS's curl, which trusts what the Mac's keychain trusts
//      (school and work networks that inspect HTTPS install their certificate there);
//   3. curl again, looking the site up with public DNS-over-HTTPS (reached by its IP
//      address), for networks that block sites by their names;
//   4. a public mirror of the same files, when there is one (see mirrors.ts).

export interface RequestOptions {
  method?: 'GET' | 'POST'
  headers?: Record<string, string>
  body?: string
  timeoutMs?: number
  /** Only the official site: for APIs where a mirror makes no sense. */
  noMirrors?: boolean
  /** The answer is a web page (a folder listing), not a filter's block page. */
  html?: boolean
}

/** One request with all the fallbacks. Resolves with the first useful answer. */
export async function request(url: string, opts: RequestOptions = {}): Promise<Response> {
  const candidates = candidatesOf(url, opts.noMirrors)
  let firstError: unknown = null
  let lastResponse: Response | null = null
  for (const candidate of candidates) {
    for (const via of [viaFetch, viaCurl, viaCurlDoh]) {
      try {
        const res = await via(candidate, opts)
        if (!worthRetrying(res.status, opts.html ? null : res.headers.get('content-type'))) {
          noteSuccess(candidate)
          return res
        }
        lastResponse = res
        break // The site answered; curl would get the same answer. Try the next mirror.
      } catch (err) {
        firstError ??= err
      }
    }
    noteFailure(candidate)
  }
  if (lastResponse) return lastResponse
  throw firstError instanceof Error ? firstError : new Error(`Couldn’t reach ${new URL(url).host}.`)
}

async function viaFetch(url: string, opts: RequestOptions): Promise<Response> {
  return fetch(url, {
    method: opts.method ?? 'GET',
    headers: { 'User-Agent': USER_AGENT, ...opts.headers },
    body: opts.body,
    redirect: 'follow',
    signal: AbortSignal.timeout(opts.timeoutMs ?? 20_000)
  })
}

const viaCurlDoh = (url: string, opts: RequestOptions) => viaCurl(url, opts, DOH)

async function viaCurl(url: string, opts: RequestOptions, extra: string[] = []): Promise<Response> {
  const dir = await mkdtemp(join(tmpdir(), 'multisurf-curl-'))
  try {
    const out = join(dir, 'body')
    const args = ['-sS', '-L', '--max-time', String(Math.ceil((opts.timeoutMs ?? 20_000) / 1000)), '-A', USER_AGENT, '-o', out, '-w', '%{http_code} %{content_type}', '-X', opts.method ?? 'GET', ...extra]
    for (const [k, v] of Object.entries(opts.headers ?? {})) args.push('-H', `${k}: ${v}`)
    if (opts.body !== undefined) {
      await writeFile(join(dir, 'request'), opts.body)
      args.push('--data-binary', `@${join(dir, 'request')}`)
    }
    args.push('--', url)
    const { stdout } = await run('/usr/bin/curl', args, { timeout: (opts.timeoutMs ?? 20_000) + 5000 })
    const [code, ...type] = stdout.trim().split(' ')
    const status = Number(code)
    if (!status) throw new Error(`Couldn’t reach ${new URL(url).host}.`)
    const body = await readFile(out).catch(() => Buffer.alloc(0))
    // Response refuses a body for these.
    const empty = status === 204 || status === 304
    return new Response(empty ? null : new Uint8Array(body), { status, headers: type.length ? { 'content-type': type.join(' ') } : {} })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/** Downloads a small file into memory. */
export async function fetchBuffer(url: string, timeoutMs = 20_000): Promise<Buffer> {
  const res = await request(url, { timeoutMs })
  if (!res.ok) throw new Error(`Request to ${new URL(url).host} failed (${res.status})`)
  return Buffer.from(await res.arrayBuffer())
}

export async function fetchJson<T>(url: string, timeoutMs = 20_000): Promise<T> {
  const res = await request(url, { timeoutMs, headers: { Accept: 'application/json' } })
  if (!res.ok) throw new Error(`Request to ${new URL(url).host} failed (${res.status})`)
  return (await res.json()) as T
}

export async function fetchText(url: string, timeoutMs = 20_000, html = false): Promise<string> {
  const res = await request(url, { timeoutMs, html })
  if (!res.ok) throw new Error(`Request to ${new URL(url).host} failed (${res.status})`)
  return res.text()
}

export interface DownloadOptions {
  sha1?: string
  sha256?: string
  sha512?: string
  /** Only where nothing stronger is published (Purpur). */
  md5?: string
  onProgress?: (received: number, total: number) => void
  /** Stops the download; it then rejects and leaves nothing behind. */
  signal?: AbortSignal
}

/**
 * Downloads to `dest`, checking the hash before the file appears. A partial or
 * corrupt download never takes the final name. Falls back to curl and mirrors
 * like request() does.
 */
export async function downloadFile(url: string, dest: string, opts: DownloadOptions = {}): Promise<void> {
  await mkdir(dirname(dest), { recursive: true })
  let firstError: unknown = null
  let answered: unknown = null
  for (const candidate of candidatesOf(url)) {
    for (const via of [streamWithFetch, downloadWithCurl, downloadWithCurlDoh]) {
      try {
        await via(candidate, dest, opts)
        noteSuccess(candidate)
        return
      } catch (err) {
        if (opts.signal?.aborted) throw err
        firstError ??= err
        // A site's own answer says more than a broken connection, and would be the same through curl.
        if (err instanceof AnsweredError) {
          answered ??= err
          break
        }
      }
    }
    noteFailure(candidate)
  }
  throw answered ?? firstError
}

/** The site answered, just not with the file: an error status, a web page or a damaged file. */
class AnsweredError extends Error {}

function hasher(opts: DownloadOptions) {
  const algo = opts.sha512 ? 'sha512' : opts.sha256 ? 'sha256' : opts.sha1 ? 'sha1' : opts.md5 ? 'md5' : null
  const expected = (opts.sha512 ?? opts.sha256 ?? opts.sha1 ?? opts.md5)?.toLowerCase()
  return { hash: algo ? createHash(algo) : null, expected }
}

async function streamWithFetch(url: string, dest: string, opts: DownloadOptions): Promise<void> {
  const part = `${dest}.part`
  const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT }, redirect: 'follow', signal: opts.signal })
  if (!res.ok || !res.body || res.headers.get('content-type')?.startsWith('text/html')) {
    throw new AnsweredError(`Download from ${new URL(url).host} failed (${res.status})`)
  }

  const total = Number(res.headers.get('content-length') ?? 0)
  const { hash, expected } = hasher(opts)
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
    if (hash && expected && hash.digest('hex') !== expected) throw new AnsweredError('The download was damaged (checksum mismatch). Try again.')
    await rename(part, dest)
  } catch (err) {
    await rm(part, { force: true })
    throw err
  }
}

const downloadWithCurlDoh = (url: string, dest: string, opts: DownloadOptions) => downloadWithCurl(url, dest, opts, DOH)

async function downloadWithCurl(url: string, dest: string, opts: DownloadOptions, extra: string[] = []): Promise<void> {
  const part = `${dest}.part`
  try {
    await run('/usr/bin/curl', ['-fsSL', '--retry', '2', '--connect-timeout', '20', '-A', USER_AGENT, ...extra, '-o', part, '--', url], { signal: opts.signal })
    const { hash, expected } = hasher(opts)
    if (hash && expected) {
      await pipeline(createReadStream(part), hash)
      if (hash.digest('hex') !== expected) throw new AnsweredError('The download was damaged (checksum mismatch). Try again.')
    }
    await rename(part, dest)
  } catch (err) {
    await rm(part, { force: true })
    throw err
  }
}
