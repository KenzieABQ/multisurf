// Publishes a new version in one step: bumps the version everywhere, builds and signs
// both Macs, checks the signatures the way the updater will, commits, tags, pushes and
// creates the GitHub release. Copies of Multisurf see it within the hour, or as soon
// as their window comes to the front.
//
//   npm run release -- 0.3.11 notes.md
//
// notes.md is the release notes (Markdown). Needs a clean working tree for the files
// it commits, `gh` signed in, and the signing key at ~/.tauri/multisurf.key.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const [version, notesArg] = process.argv.slice(2)
if (!/^\d+\.\d+\.\d+$/.test(version ?? '') || !notesArg) {
  console.error('Usage: npm run release -- <x.y.z> <notes.md>')
  process.exit(1)
}
const notes = resolve(notesArg)
if (!existsSync(notes)) {
  console.error(`No release notes at ${notes}`)
  process.exit(1)
}

const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { cwd: root, stdio: 'inherit', ...opts })
const out = (cmd, args) => execFileSync(cmd, args, { cwd: root, encoding: 'utf8' }).trim()

const files = ['package.json', 'package-lock.json', 'src-tauri/Cargo.toml', 'src-tauri/Cargo.lock', 'src-tauri/tauri.conf.json']
if (out('git', ['status', '--porcelain', '--', ...files])) {
  console.error('Commit or undo the changes in the version files first.')
  process.exit(1)
}
const current = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')).version
console.log(`Releasing ${current} → ${version}`)

const swap = (file, from, to) => {
  const path = resolve(root, file)
  const text = readFileSync(path, 'utf8')
  const next = text.replace(from, to)
  if (next === text) throw new Error(`Couldn't find the version in ${file}`)
  writeFileSync(path, next)
}
swap('package.json', `"version": "${current}"`, `"version": "${version}"`)
swap('package-lock.json', new RegExp(`("name": "multisurf",\\s*"version": )"${current}"`, 'g'), `$1"${version}"`)
swap('src-tauri/tauri.conf.json', `"version": "${current}"`, `"version": "${version}"`)
swap('src-tauri/Cargo.toml', new RegExp(`^version = "${current}"`, 'm'), `version = "${version}"`)
swap('src-tauri/Cargo.lock', new RegExp(`(name = "multisurf"\\nversion = )"${current}"`), `$1"${version}"`)

run('npm', ['run', 'dist'], { env: { ...process.env, RELEASE_NOTES: notes } })
run('cargo', ['test', '--quiet', 'release_signatures_verify', '--', '--ignored'], { cwd: resolve(root, 'src-tauri') })

run('git', ['add', '--', ...files])
run('git', ['commit', '-m', version])
run('git', ['tag', `v${version}`])
run('git', ['push', 'origin', 'HEAD', `v${version}`])
run('gh', ['release', 'create', `v${version}`, '--verify-tag', '--title', `Multisurf ${version}`, '--notes-file', notes, ...['Multisurf-arm64.dmg', 'Multisurf-x64.dmg', 'Multisurf-arm64.app.tar.gz', 'Multisurf-x64.app.tar.gz', 'latest.json'].map((f) => `dist/${f}`)])
console.log(`Multisurf ${version} is out.`)
