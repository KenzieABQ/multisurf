// Multisurf's relay: a Cloudflare Worker that fetches Modrinth, Mojang and the mod
// loaders' sites (and Paper's) for Macs on networks that block them (school filters often block
// everything labelled "games"). It relays only those hosts, and only the requests the
// app makes. The app still checks every file against the hash in the official
// metadata, so the relay can't swap a file. Deploy: `npx wrangler deploy` here.
//
//   /v2/...            api.modrinth.com
//   /data/...          cdn.modrinth.com
//   /h/<host>/...      one of GAME_HOSTS (GET only)
//   /remote/...        remote control's meeting point between Macs (remote.js)

import { remote } from './remote.js'

export { Room } from './remote.js'

const ROUTES = [
  { prefix: '/v2/', origin: 'https://api.modrinth.com', methods: ['GET', 'HEAD', 'POST'] },
  { prefix: '/data/', origin: 'https://cdn.modrinth.com', methods: ['GET', 'HEAD'] }
]
// Mojang's game files, Paper's server builds, and the mod loaders' metadata and Maven
// repositories.
const GAME_HOSTS = new Set([
  'piston-meta.mojang.com',
  'piston-data.mojang.com',
  'launcher.mojang.com',
  'launchermeta.mojang.com',
  'resources.download.minecraft.net',
  'libraries.minecraft.net',
  'meta.fabricmc.net',
  'maven.fabricmc.net',
  'meta.quiltmc.org',
  'maven.quiltmc.org',
  'maven.minecraftforge.net',
  'files.minecraftforge.net',
  'maven.neoforged.net',
  'fill.papermc.io',
  'fill-data.papermc.io',
  // Add-on catalogs (CurseForge through MCIM's mirror of its API, Hangar, SpigotMC
  // through Spiget) and the other server types (Purpur, Spigot's BuildTools).
  'mod.mcimirror.top',
  'edge.forgecdn.net',
  'media.forgecdn.net',
  'mediafilez.forgecdn.net',
  'hangar.papermc.io',
  'hangarcdn.papermc.io',
  'api.spiget.org',
  'cdn.spiget.org',
  'api.purpurmc.org',
  'hub.spigotmc.org',
  // Player heads: name lookups, skin profiles and the skin pictures.
  'api.mojang.com',
  'sessionserver.mojang.com',
  'textures.minecraft.net',
  'api.minecraftservices.com',
  'mc-heads.net'
])
// The only POST the app sends: which projects some files (by hash) belong to.
const POSTS = ['/v2/version_files']
const MAX_BODY = 512 * 1024
const PASS_BACK = ['content-type', 'content-length', 'etag', 'last-modified', 'x-ratelimit-limit', 'x-ratelimit-remaining', 'x-ratelimit-reset']

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    if (url.pathname.startsWith('/remote/')) return remote(request, env, url)
    if (url.pathname.startsWith('/h/')) return game(request, url)
    const route = ROUTES.find((r) => url.pathname.startsWith(r.prefix))
    if (!route || !route.methods.includes(request.method) || url.pathname.includes('..')) return notFound()
    if (request.method === 'POST' && !POSTS.includes(url.pathname)) return notFound()

    const headers = new Headers({ 'User-Agent': request.headers.get('user-agent') || 'Multisurf relay', Accept: request.headers.get('accept') || '*/*' })
    let body
    if (request.method === 'POST') {
      body = await request.arrayBuffer()
      if (body.byteLength > MAX_BODY) return new Response('Too big', { status: 413 })
      headers.set('Content-Type', 'application/json')
    }

    const file = route.origin === 'https://cdn.modrinth.com'
    const upstream = await fetch(route.origin + url.pathname + url.search, {
      method: request.method,
      headers,
      body,
      redirect: 'follow',
      // Released files never change, so Cloudflare can keep them; API answers only briefly.
      cf: file ? { cacheEverything: true, cacheTtl: 30 * 86400 } : { cacheEverything: request.method === 'GET', cacheTtl: 300 }
    })

    return respond(upstream, file)
  }
}

async function game(request, url) {
  const [, , host, ...rest] = url.pathname.split('/')
  if (!GAME_HOSTS.has(host) || !['GET', 'HEAD'].includes(request.method) || url.pathname.includes('..')) return notFound()
  const path = '/' + rest.join('/')
  // Files named by their hash, or a released Maven artifact, never change; version
  // lists and maven-metadata.xml do.
  // CurseForge's and Hangar's file hosts keep each file at its own address too.
  const lasting = /\/([0-9a-f]{40}|[0-9a-f]{64})(\/|$)/.test(path) || /(^|\.)forgecdn\.net$|^hangarcdn\./.test(host) || ((host.startsWith('maven.') || host === 'libraries.minecraft.net') && !/maven-metadata|\.xml$|\.(sha1|md5)$/.test(path) && !/-SNAPSHOT\//.test(path))
  const upstream = await fetch(`https://${host}${path}${url.search}`, {
    method: request.method,
    headers: { 'User-Agent': request.headers.get('user-agent') || 'Multisurf relay', Accept: request.headers.get('accept') || '*/*' },
    redirect: 'follow',
    cf: lasting ? { cacheEverything: true, cacheTtl: 30 * 86400 } : { cacheEverything: true, cacheTtl: 300 }
  })
  return respond(upstream, lasting)
}

function respond(upstream, lasting) {
  const out = new Headers()
  for (const name of PASS_BACK) {
    const value = upstream.headers.get(name)
    if (value) out.set(name, value)
  }
  out.set('Cache-Control', lasting && upstream.ok ? 'public, max-age=2592000, immutable' : 'no-store')
  return new Response(upstream.body, { status: upstream.status, headers: out })
}

const notFound = () => new Response('Not found', { status: 404 })
