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
