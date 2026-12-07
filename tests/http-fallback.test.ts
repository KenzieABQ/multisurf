import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { downloadFile, fetchJson, request } from '../src/main/http'
import { mirrorsOf, worthRetrying } from '../src/main/mirrors'

const relayed = (url: string) => {
  const u = new URL(url)
  return `https://multisurf-relay.multisurf.workers.dev/h/${u.hostname}${u.pathname}${u.search}`
}

describe('mirrorsOf', () => {
  it('maps official hosts to their mirrors, with the relay last', () => {
    expect(mirrorsOf('https://piston-meta.mojang.com/mc/game/version_manifest_v2.json')).toEqual(['https://bmclapi2.bangbang93.com/mc/game/version_manifest_v2.json', relayed('https://piston-meta.mojang.com/mc/game/version_manifest_v2.json')])
    expect(mirrorsOf('https://piston-data.mojang.com/v1/objects/abc/server.jar')).toEqual(['https://bmclapi2.bangbang93.com/v1/objects/abc/server.jar', relayed('https://piston-data.mojang.com/v1/objects/abc/server.jar')])
    expect(mirrorsOf('https://meta.fabricmc.net/v2/versions/loader')).toEqual(['https://bmclapi2.bangbang93.com/fabric-meta/v2/versions/loader', relayed('https://meta.fabricmc.net/v2/versions/loader')])
    expect(mirrorsOf('https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json')).toEqual([
      'https://bmclapi2.bangbang93.com/maven/net/minecraftforge/forge/promotions_slim.json',
      relayed('https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json')
    ])
    expect(mirrorsOf('https://maven.neoforged.net/releases/net/neoforged/neoforge/maven-metadata.xml')).toEqual([
      'https://bmclapi2.bangbang93.com/maven/net/neoforged/neoforge/maven-metadata.xml',
      relayed('https://maven.neoforged.net/releases/net/neoforged/neoforge/maven-metadata.xml')
    ])
    // Paper has no public mirror, only the relay.
    const paper = 'https://fill-data.papermc.io/v1/objects/5ee4/paper-1.21.4-232.jar'
    expect(mirrorsOf(paper)).toEqual([relayed(paper)])
    expect(mirrorsOf('https://api.modrinth.com/v2/search?query=x')).toEqual(['https://multisurf-relay.multisurf.workers.dev/v2/search?query=x', 'https://mod.mcimirror.top/modrinth/v2/search?query=x'])
    expect(mirrorsOf('https://cdn.modrinth.com/data/AANobbMI/icon.png')).toEqual(['https://multisurf-relay.multisurf.workers.dev/data/AANobbMI/icon.png', 'https://mod.mcimirror.top/data/AANobbMI/icon.png'])
  })

  it('leaves everything else alone', () => {
    expect(mirrorsOf('https://api.playit.gg/agents/rundata')).toEqual([])
    // No BMCLAPI path for NeoForge's own API, but the relay serves the whole host.
    expect(mirrorsOf('https://maven.neoforged.net/api/maven/versions/releases/x')).toEqual([relayed('https://maven.neoforged.net/api/maven/versions/releases/x')])
    expect(mirrorsOf('http://piston-meta.mojang.com/x')).toEqual([])
    expect(mirrorsOf('not a url')).toEqual([])
  })

  it('retries refusals and block pages, not real answers', () => {
    expect(worthRetrying(403, null)).toBe(true)
    expect(worthRetrying(503, 'application/json')).toBe(true)
    expect(worthRetrying(200, 'text/html; charset=utf-8')).toBe(true)
    expect(worthRetrying(200, 'application/json')).toBe(false)
    expect(worthRetrying(404, 'text/html')).toBe(false)
  })
})

describe('falls back to curl when Node can’t connect', () => {
  const payload = Buffer.from('{"hello":"world"}')
  let server: Server
  let base = ''
  let dir = ''
  let lastBody = ''

  beforeAll(async () => {
    server = createServer((req, res) => {
      let body = ''
      req.on('data', (c) => (body += c))
      req.on('end', () => {
        lastBody = body
        res.setHeader('content-type', 'application/json')
        res.end(req.method === 'POST' ? JSON.stringify({ got: body, auth: req.headers.authorization ?? null }) : payload)
      })
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    const addr = server.address()
    base = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`
    dir = await mkdtemp(join(tmpdir(), 'multisurf-http-'))
  })
  afterAll(async () => {
    server.close()
    await rm(dir, { recursive: true, force: true })
  })
  afterEach(() => vi.unstubAllGlobals())

  const refuseFetch = () => vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('fetch failed: unable to verify the first certificate'))))

  it('GETs JSON', async () => {
    refuseFetch()
    expect(await fetchJson(`${base}/x`)).toEqual({ hello: 'world' })
  })

  it('POSTs with headers and a body', async () => {
    refuseFetch()
    const res = await request(`${base}/api`, { method: 'POST', headers: { Authorization: 'Agent-Key abc', 'Content-Type': 'application/json' }, body: '{"a":1}', noMirrors: true })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ got: '{"a":1}', auth: 'Agent-Key abc' })
    expect(lastBody).toBe('{"a":1}')
  })

  it('downloads and checks the hash', async () => {
    refuseFetch()
    const dest = join(dir, 'file.json')
    await downloadFile(`${base}/file`, dest, { sha256: createHash('sha256').update(payload).digest('hex') })
    expect(await readFile(dest)).toEqual(payload)
  })

  it('rejects a download whose hash is wrong', async () => {
    refuseFetch()
    await expect(downloadFile(`${base}/file`, join(dir, 'bad.json'), { sha256: '0'.repeat(64) })).rejects.toThrow(/checksum/)
  })
})
