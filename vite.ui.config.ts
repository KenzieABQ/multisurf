// Runs the interface alone in a browser with fake data, for design work.
// The real app uses electron.vite.config.ts.
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { brandIcon, isBrand } from './src/main/brand'
import { playerSkin } from './src/main/skins'

/** Serves official icons at /brand/<name> and Mojang skins at /skin/<player>, like the app's multisurf:// does. */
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
  server: { port: 5174 }
})
