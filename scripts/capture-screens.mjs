// Takes the website's and README's screenshots from the design preview, which runs the
// interface in a browser with sample servers and live Modrinth results. Draws the
// window's traffic lights in, since the preview has no window.
//
//   npm run ui                                   (in another terminal)
//   npm i --no-save playwright-core && npx playwright-core install chromium-headless-shell
//   node scripts/capture-screens.mjs [discover,project,playing,library,servers]
//
// Writes site/assets/screens/<name>.webp (needs `cwebp`, from `brew install webp`) and
// site/assets/screenshot.png, the link preview, from Discover.
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright-core'

const root = resolve(import.meta.dirname, '..')
const url = process.env.PREVIEW_URL ?? 'http://localhost:1420/'
const only = process.argv[2]?.split(',')
const want = (n) => !only || only.includes(n)
const tmp = mkdtempSync(join(tmpdir(), 'multisurf-screens-'))

const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {})
const page = await browser.newPage({ viewport: { width: 1320, height: 840 }, deviceScaleFactor: 2, colorScheme: 'dark' })
page.on('pageerror', (e) => console.log('Page error:', e.message))

const lights = () => {
  if (document.getElementById('lights')) return
  const bar = document.createElement('div')
  bar.id = 'lights'
  bar.style.cssText = 'position:fixed;left:20px;top:20px;z-index:99999;display:flex;gap:8px;pointer-events:none'
  for (const c of ['#ff5f57', '#febc2e', '#28c840']) {
    const d = document.createElement('span')
    d.style.cssText = `width:12px;height:12px;border-radius:50%;background:${c};box-shadow:inset 0 0 0 0.5px rgba(0,0,0,0.25)`
    bar.appendChild(d)
  }
  document.body.appendChild(bar)
}
const wait = (ms) => page.waitForTimeout(ms)
const side = (name) => page.locator('aside').getByRole('button', { name: new RegExp(`^${name}\\b`) }).first().click()
const shot = async (name) => {
  await page.evaluate(lights)
  await wait(400)
  const png = join(tmp, `${name}.png`)
  await page.screenshot({ path: png })
  execFileSync('cwebp', ['-quiet', '-q', '86', '-m', '6', png, '-o', join(root, `site/assets/screens/${name}.webp`)])
  if (name === 'discover') copyFileSync(png, join(root, 'site/assets/screenshot.png'))
  console.log(`Wrote site/assets/screens/${name}.webp`)
}

await page.goto(url)
await page.evaluate(() => {
  localStorage.clear()
  sessionStorage.clear()
})
await page.reload()
await wait(2500)

if (want('servers')) {
  await page.locator('aside').getByText('Servers', { exact: true }).first().click()
  await wait(12000) // let the sample graphs build up
  await shot('servers')
  await page.locator('aside').getByText('Play', { exact: true }).first().click()
  await wait(600)
}

if (want('discover') || want('project')) {
  await side('Discover')
  await wait(3500)
  if (want('discover')) await shot('discover')
  if (want('project')) {
    await page.getByRole('button', { name: /Fabulously Optimized/ }).first().click()
    await wait(5000)
    await shot('project')
    await page.keyboard.press('Escape')
    await wait(500)
  }
}

if (want('library')) {
  await side('Library')
  await wait(800)
  await page.getByText('Fabulously Optimized').first().click()
  await wait(2500)
  await shot('library')
}

if (want('playing')) {
  await side('Play')
  await wait(800)
  await page.locator('main').getByRole('button', { name: 'Play', exact: true }).first().click()
  await wait(9000)
  await shot('playing')
}

await browser.close()
rmSync(tmp, { recursive: true, force: true })
