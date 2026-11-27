// Captures the website's hero screenshot from the design preview (npm run ui), which
// shows sample servers. Draws the window's traffic lights in, since the preview
// runs in a browser. Run with: npm run ui, then npm run screenshots
import { mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { app, BrowserWindow } from 'electron'

const root = resolve(import.meta.dirname, '..')
const url = process.env.PREVIEW_URL ?? 'http://localhost:5174/'
const W = 1320
const H = 840
const SCALE = 2

const lights = `
  const bar = document.createElement('div');
  bar.style.cssText = 'position:fixed;left:20px;top:18px;z-index:9999;display:flex;gap:8px;pointer-events:none';
  for (const c of ['#ff5f57', '#febc2e', '#28c840']) {
    const d = document.createElement('span');
    d.style.cssText = 'width:12px;height:12px;border-radius:50%;background:' + c + ';box-shadow:inset 0 0 0 0.5px rgba(0,0,0,0.2)';
    bar.appendChild(d);
  }
  document.body.appendChild(bar);`

app.setPath('userData', join(tmpdir(), 'multisurf-capture'))

app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: W * SCALE, height: H * SCALE, show: false, frame: false, webPreferences: { offscreen: true } })
  await win.loadURL(url)
  await win.webContents.executeJavaScript(`localStorage.clear(); sessionStorage.clear(); localStorage.setItem('appearance', JSON.stringify({ theme: 'dark' })); location.reload()`)
  await new Promise((r) => win.webContents.once('did-finish-load', r))
  win.webContents.setZoomFactor(SCALE)
  // Let sample stats build up a few points and images load.
  await new Promise((r) => setTimeout(r, 9000))
  await win.webContents.executeJavaScript(lights)
  await new Promise((r) => setTimeout(r, 300))
  const image = await win.webContents.capturePage()
  mkdirSync(join(root, 'site/assets'), { recursive: true })
  writeFileSync(join(root, 'site/assets/screenshot.png'), image.toPNG())
  console.log(`Wrote site/assets/screenshot.png (${image.getSize().width}×${image.getSize().height})`)
  app.quit()
})
