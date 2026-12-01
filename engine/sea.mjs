// Packs the engine into one self-contained executable with Node's Single Executable
// Applications feature, so the app doesn't need Node installed. Writes
// src-tauri/binaries/multisurf-engine-<target>, which Tauri bundles (bundle.externalBin)
// as Contents/MacOS/multisurf-engine.
//
// Builds for the target Tauri is building (TAURI_ENV_TARGET_TRIPLE), or this Mac. For
// the other architecture it fetches the same Node version from nodejs.org and checks
// it against the published SHA-256 sums.
//
//   npm run engine:build && npm run engine:sea
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const host = process.arch === 'arm64' ? 'aarch64-apple-darwin' : 'x86_64-apple-darwin'
const target = process.env.TAURI_ENV_TARGET_TRIPLE || host
if (!/^(aarch64|x86_64)-apple-darwin$/.test(target)) throw new Error(`Unsupported target ${target}`)
const out = resolve(here, `../src-tauri/binaries/multisurf-engine-${target}`)
const work = resolve(here, 'dist/sea')
const run = (cmd, args) => execFileSync(cmd, args, { stdio: 'inherit' })

/** A Node binary for the target: this one, or the official build for the other architecture. */
async function nodeFor(triple) {
  if (triple === host) return process.execPath
  const arch = triple.startsWith('aarch64') ? 'arm64' : 'x64'
  const name = `node-${process.version}-darwin-${arch}`
  const dir = resolve(here, 'dist', name)
  const bin = resolve(dir, 'bin/node')
  if (existsSync(bin)) return bin
  const base = `https://nodejs.org/dist/${process.version}`
  const sums = await (await fetch(`${base}/SHASUMS256.txt`)).text()
  const expected = sums.split('\n').find((l) => l.endsWith(`  ${name}.tar.gz`))?.split(' ')[0]
  if (!expected) throw new Error(`No checksum published for ${name}`)
  console.log(`Downloading ${name}…`)
  const data = Buffer.from(await (await fetch(`${base}/${name}.tar.gz`)).arrayBuffer())
  const actual = createHash('sha256').update(data).digest('hex')
  if (actual !== expected) throw new Error(`Checksum mismatch for ${name}`)
  mkdirSync(resolve(here, 'dist'), { recursive: true })
  const archive = resolve(here, 'dist', `${name}.tar.gz`)
  writeFileSync(archive, data)
  run('/usr/bin/tar', ['-xzf', archive, '-C', resolve(here, 'dist')])
  rmSync(archive)
  return bin
}

rmSync(work, { recursive: true, force: true })
mkdirSync(work, { recursive: true })
mkdirSync(dirname(out), { recursive: true })

const config = resolve(work, 'sea-config.json')
const blob = resolve(work, 'engine.blob')
// No code cache: the blob stays portable between architectures.
writeFileSync(config, JSON.stringify({ main: resolve(here, 'dist/engine.cjs'), output: blob, disableExperimentalSEAWarning: true, useCodeCache: false }))
run(process.execPath, ['--experimental-sea-config', config])

copyFileSync(await nodeFor(target), out)
run('/usr/bin/codesign', ['--remove-signature', out])
run(process.execPath, [
  resolve(here, '../node_modules/postject/dist/cli.js'),
  out,
  'NODE_SEA_BLOB',
  blob,
  '--sentinel-fuse',
  'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2',
  '--macho-segment-name',
  'NODE_SEA'
])
run('/usr/bin/codesign', ['--sign', '-', '--force', out])
console.log(`engine (${target}) → ${out} (${(readFileSync(out).length / 1048576).toFixed(0)} MB)`)
