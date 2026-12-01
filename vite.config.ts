// The interface, for the Tauri window (`npm run dev`) and on its own in a browser with
// fake servers for design work (`npm run ui`, http://localhost:1420).
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { brandIcon, isBrand } from './src/main/brand'
import { playerSkin } from './src/main/skins'

/** In the browser, serves official icons at /brand/<name> and skins at /skin/<player>, as the app's multisurf:// does. */
function brandIcons(): Plugin {
  return {
    name: 'brand-icons',
    configureServer(server) {
      server.middlewares.use('/brand', async (req, res) => {
        const kind = (req.url ?? '').replace(/^\//, '')
        if (!isBrand(kind)) return void res.writeHead(404).end()
        try {
          const png = await brandIcon(join(tmpdir(), 'multisurf-brand'), kind)
          res.writeHead(200).end(png)
        } catch {
          res.writeHead(404).end()
        }
      })
      server.middlewares.use('/skin', async (req, res) => {
        const player = decodeURIComponent((req.url ?? '').replace(/^\//, ''))
        const png = await playerSkin(join(tmpdir(), 'multisurf-skins'), player).catch(() => null)
        if (!png) return void res.writeHead(404).end()
        res.writeHead(200, { 'Content-Type': 'image/png' }).end(png)
      })
    }
  }
}

export default defineConfig({
  root: resolve('src/renderer'),
  resolve: {
    alias: {
      '@': resolve('src/renderer/src'),
      '@shared': resolve('src/shared')
    }
  },
  plugins: [react(), tailwindcss(), brandIcons()],
  clearScreen: false,
  server: { port: 1420, strictPort: true, watch: { ignored: ['**/src-tauri/**', '**/engine/**'] } },
  envPrefix: ['VITE_', 'TAURI_ENV_'],
  build: {
    outDir: resolve('out/renderer'),
    emptyOutDir: true,
    // WKWebView on macOS 12.3+ (Safari 15.4+).
    target: 'safari15.4',
    sourcemap: !!process.env.TAURI_ENV_DEBUG
  }
})
