// After `npm run dist`: copies the disk images to dist/ under the names the website and
// install.sh download (…/releases/latest/download/Multisurf-arm64.dmg and -x64.dmg).
import { copyFileSync, mkdirSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const targetDir = process.env.CARGO_TARGET_DIR ?? 'src-tauri/target'
mkdirSync('dist', { recursive: true })
for (const [triple, arch] of [['aarch64-apple-darwin', 'arm64'], ['x86_64-apple-darwin', 'x64']]) {
  const dir = join(targetDir, triple, 'release/bundle/dmg')
  const dmg = readdirSync(dir).find((f) => f.endsWith('.dmg'))
  if (!dmg) throw new Error(`No disk image in ${dir}`)
  copyFileSync(join(dir, dmg), join('dist', `Multisurf-${arch}.dmg`))
  console.log(`dist/Multisurf-${arch}.dmg`)
}
