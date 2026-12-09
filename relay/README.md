# Modrinth relay

Networks that block modrinth.com also break mod, plugin, shader and modpack installs,
and no public mirror serves Modrinth's files any more (MCIM only redirects back to
cdn.modrinth.com). This Cloudflare Worker relays `api.modrinth.com` (`/v2/...`) and
`cdn.modrinth.com` (`/data/...`) and nothing else. Files are still checked against
Modrinth's hashes on the Mac.

Deploy once (the free plan is enough):

```sh
cd relay
npx wrangler login
npx wrangler deploy
```

Wrangler prints the Worker's address, like `https://multisurf-relay.<you>.workers.dev`.
Put it in `RELAY` in both `src-tauri/src/mirrors.rs` and `src/main/mirrors.ts`, then
build a release. A custom domain (Workers › Settings › Domains) is less likely to be
blocked than workers.dev.

## Remote control

The same Worker is where Macs meet for remote control when they can't reach each other
directly (`remote.js`, a Durable Object per host). It passes the Macs' own end-to-end
TLS and can't read it. Durable Objects are on the free plan; the first deploy with them
creates the `Room` class (see `[[migrations]]` in `wrangler.toml`). Test it locally with
`npx wrangler dev`, then `MULTISURF_RELAY=http://127.0.0.1:8787 cargo test relay -- --ignored`
in `src-tauri`.
