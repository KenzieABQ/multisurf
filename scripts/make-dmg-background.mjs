// Renders the background of the install window that opens with the disk image:
// black, an arrow from the app to Applications, and one line of instructions.
// Run with: npm run dmg-background
import { execFileSync } from 'node:child_process'
import { rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { app, BrowserWindow } from 'electron'

const root = resolve(import.meta.dirname, '..')
const inter = pathToFileURL(join(root, 'node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2')).href

// Matches the window in electron-builder.yml: 560 × 380, icons centred at y 188.
const html = `<!doctype html><html><head><style>
@font-face { font-family: Inter; src: url('${inter}') format('woff2'); font-weight: 100 900; }
html, body { margin: 0; width: 560px; height: 380px; overflow: hidden; }
body { background: radial-gradient(90% 70% at 50% 0%, #111114 0%, #000 70%); font-family: Inter; color: #fff; }
.arrow { position: absolute; left: 232px; top: 170px; }
.hint { position: absolute; left: 0; right: 0; bottom: 42px; text-align: center; font-size: 13px; color: rgba(255,255,255,0.45); letter-spacing: -0.005em; }
.hint b { color: rgba(255,255,255,0.8); font-weight: 500; }
</style></head><body>
<svg class="arrow" width="96" height="36" viewBox="0 0 96 36" fill="none">
  <defs><linearGradient id="g" x1="0" x2="1"><stop offset="0" stop-color="#fff" stop-opacity="0.08"/><stop offset="1" stop-color="#fff" stop-opacity="0.55"/></linearGradient></defs>
  <path d="M4 18 H86 M74 7 L88 18 L74 29" stroke="url(#g)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
</svg>
<div class="hint">Drag <b>Multisurf</b> into <b>Applications</b> to install it</div>
</body></html>`

app.setPath('userData', join(tmpdir(), 'multisurf-dmg-render'))
// Each size gets its own window; closing the first mustn't quit.
app.on('window-all-closed', () => {})

app.whenReady().then(async () => {
  const page = join(tmpdir(), `multisurf-dmg-${process.pid}.html`)
  writeFileSync(page, html)
  const shots = []
  for (const scale of [1, 2]) {
    const win = new BrowserWindow({ width: 560 * scale, height: 380 * scale, show: false, frame: false, webPreferences: { offscreen: true, zoomFactor: scale } })
    await win.loadFile(page)
    win.webContents.setZoomFactor(scale)
    await win.webContents.executeJavaScript('document.fonts.ready')
    await new Promise((r) => setTimeout(r, 300))
    const image = await win.webContents.capturePage()
    const out = join(tmpdir(), `multisurf-dmg-${process.pid}@${scale}x.png`)
    writeFileSync(out, image.resize({ width: 560 * scale, height: 380 * scale, quality: 'best' }).toPNG())
    shots.push(out)
    win.destroy()
  }
  // One TIFF holding both sizes, so the window is sharp on Retina screens.
  execFileSync('/usr/bin/tiffutil', ['-cathidpicheck', shots[0], shots[1], '-out', join(root, 'build/background.tiff')])
  for (const f of [...shots, page]) rmSync(f, { force: true })
  console.log('Wrote build/background.tiff')
  app.quit()
})
