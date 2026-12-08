// After `npm run dist`: gathers everything a GitHub release needs into dist/.
//
//   Multisurf-arm64.dmg, Multisurf-x64.dmg       what the website and install.sh download
//   Multisurf-arm64.app.tar.gz (+ x64)            signed updates the app installs itself
//   latest.json                                   what installed copies check for updates
//
// Release notes for latest.json come from RELEASE_NOTES (a file path), if set.
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

// Where each architecture was built (scripts/dist.mjs builds them in separate folders).
const TARGET_DIRS = { 'aarch64-apple-darwin': 'src-tauri/target', 'x86_64-apple-darwin': 'src-tauri/target-x64' }
const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
const base = `https://github.com/KenzieABQ/multisurf/releases/download/v${version}`
const platforms = {}

mkdirSync('dist', { recursive: true })
for (const [triple, arch, platform] of [
  ['aarch64-apple-darwin', 'arm64', 'darwin-aarch64'],
  ['x86_64-apple-darwin', 'x64', 'darwin-x86_64']
]) {
  const bundle = join(TARGET_DIRS[triple], triple, 'release/bundle')
  const dmg = readdirSync(join(bundle, 'dmg')).find((f) => f.endsWith('.dmg'))
  if (!dmg) throw new Error(`No disk image for ${triple}`)
  copyFileSync(join(bundle, 'dmg', dmg), join('dist', `Multisurf-${arch}.dmg`))

  const tarball = join(bundle, 'macos', 'Multisurf.app.tar.gz')
  if (!existsSync(tarball) || !existsSync(`${tarball}.sig`)) {
    throw new Error(`No signed update for ${triple}. Build with TAURI_SIGNING_PRIVATE_KEY set (npm run dist does).`)
  }
  const name = `Multisurf-${arch}.app.tar.gz`
  copyFileSync(tarball, join('dist', name))
  platforms[platform] = { signature: readFileSync(`${tarball}.sig`, 'utf8').trim(), url: `${base}/${name}` }
  console.log(`dist/Multisurf-${arch}.dmg, dist/${name}`)
}

const notes = process.env.RELEASE_NOTES ? readFileSync(process.env.RELEASE_NOTES, 'utf8').trim() : `Multisurf ${version}`
writeFileSync(join('dist', 'latest.json'), `${JSON.stringify({ version, notes, pub_date: new Date().toISOString(), platforms }, null, 2)}\n`)
console.log('dist/latest.json')
