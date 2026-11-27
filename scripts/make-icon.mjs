// Renders the app icon: a black tile with the outline of a block (a hexagon, the
// shape of a cube seen corner-on) and "ms" in italic serif, all fading towards the
// bottom. Then builds the macOS .icns from it. Run with: npm run icon
import { execFileSync } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { app, BrowserWindow } from 'electron'

const root = resolve(import.meta.dirname, '..')
const font = pathToFileURL(join(root, 'node_modules/@fontsource/instrument-serif/files/instrument-serif-latin-400-italic.woff2')).href

// The mark, in an 824 box. The same drawing is used in the app (AppIcon) and on the website.
export const MARK = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 824 824" width="824" height="824">
  <defs>
    <linearGradient id="fade" gradientUnits="userSpaceOnUse" x1="0" y1="150" x2="0" y2="690">
      <stop offset="0" stop-color="#fff" stop-opacity="1"/>
      <stop offset="0.45" stop-color="#fff" stop-opacity="0.92"/>
      <stop offset="1" stop-color="#fff" stop-opacity="0.06"/>
    </linearGradient>
  </defs>
  <polygon points="412,150 639,281 639,543 412,674 185,543 185,281" fill="none" stroke="url(#fade)" stroke-width="20" stroke-linejoin="round"/>
  <text x="404" y="492" text-anchor="middle" font-family="MarkSerif" font-style="italic" font-size="292" fill="url(#fade)" letter-spacing="-6">ms</text>
</svg>`

// macOS icons sit in a 1024 canvas: an 824-point rounded square with room around it.
const html = `<!doctype html><html><head><style>
@font-face { font-family: MarkSerif; src: url('${font}') format('woff2'); font-style: italic; font-weight: 400; }
html, body { margin: 0; width: 1024px; height: 1024px; background: transparent; }
.icon {
  position: absolute; left: 100px; top: 100px; width: 824px; height: 824px; border-radius: 186px; overflow: hidden;
  background: radial-gradient(120% 90% at 50% 0%, #121214 0%, #000 60%);
  box-shadow: inset 0 0 0 3px rgba(255,255,255,0.12), inset 0 3px 0 rgba(255,255,255,0.08);
}
</style></head><body><div class="icon">${MARK}</div></body></html>`

// Keep Electron's own files out of ~/Library/Application Support.
app.setPath('userData', join(tmpdir(), 'multisurf-icon-render'))

app.whenReady().then(async () => {
  const page = join(tmpdir(), `multisurf-icon-${process.pid}.html`)
  writeFileSync(page, html)
  const win = new BrowserWindow({ width: 1024, height: 1024, show: false, frame: false, transparent: true, webPreferences: { offscreen: true } })
  await win.loadFile(page)
  await win.webContents.executeJavaScript('document.fonts.load("italic 100px MarkSerif").then(() => document.fonts.ready)')
  await new Promise((r) => setTimeout(r, 300))
  const image = await win.webContents.capturePage({ x: 0, y: 0, width: 1024, height: 1024 })
  const png = image.resize({ width: 1024, height: 1024, quality: 'best' }).toPNG()
  mkdirSync(join(root, 'resources'), { recursive: true })
  writeFileSync(join(root, 'resources/icon.png'), png)

  // Every size macOS asks for, then iconutil packs them.
  const set = join(tmpdir(), `Multisurf-${process.pid}.iconset`)
  rmSync(set, { recursive: true, force: true })
  mkdirSync(set)
  for (const size of [16, 32, 128, 256, 512]) {
    for (const scale of [1, 2]) {
      const px = size * scale
      const name = scale === 1 ? `icon_${size}x${size}.png` : `icon_${size}x${size}@2x.png`
      execFileSync('/usr/bin/sips', ['-z', String(px), String(px), join(root, 'resources/icon.png'), '--out', join(set, name)], { stdio: 'ignore' })
    }
  }
  mkdirSync(join(root, 'build'), { recursive: true })
  execFileSync('/usr/bin/iconutil', ['-c', 'icns', set, '-o', join(root, 'build/icon.icns')])
  rmSync(set, { recursive: true, force: true })
  rmSync(page, { force: true })
  console.log('Wrote resources/icon.png and build/icon.icns')
  app.quit()
})
