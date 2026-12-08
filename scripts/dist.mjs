// Builds the signed release for both Macs, in parallel. Used by `npm run dist`.
//
// The web UI and the engine are built once, then the two architectures compile side by
// side, each in its own Cargo target folder so they don't wait on each other's lock.
// Then collect-release.mjs gathers the files into dist/.
import { spawn, execFileSync } from 'node:child_process'
import { homedir } from 'node:os'
import { resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const env = {
  ...process.env,
  TAURI_SIGNING_PRIVATE_KEY: process.env.TAURI_SIGNING_PRIVATE_KEY ?? resolve(homedir(), '.tauri/multisurf.key'),
  TAURI_SIGNING_PRIVATE_KEY_PASSWORD: process.env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD ?? ''
}
const run = (cmd, args, extra = {}) => execFileSync(cmd, args, { cwd: root, stdio: 'inherit', env: { ...env, ...extra } })

export const TARGETS = {
  'aarch64-apple-darwin': resolve(root, 'src-tauri/target'),
  'x86_64-apple-darwin': resolve(root, 'src-tauri/target-x64')
}

const started = Date.now()
run('npm', ['run', 'engine:build'])
run('npm', ['run', 'build'])
for (const triple of Object.keys(TARGETS)) run('node', ['engine/sea.mjs'], { TAURI_ENV_TARGET_TRIPLE: triple })

// Both builds at once; their output is prefixed so it stays readable.
const noPrebuild = JSON.stringify({ build: { beforeBuildCommand: '' } })
const builds = Object.entries(TARGETS).map(
  ([triple, targetDir]) =>
    new Promise((done, fail) => {
      const tag = triple.startsWith('aarch64') ? '[arm64]' : '[x64]  '
      const child = spawn('npx', ['tauri', 'build', '--target', triple, '--config', noPrebuild], {
        cwd: root,
        env: { ...env, CARGO_TARGET_DIR: targetDir },
        stdio: ['ignore', 'pipe', 'pipe']
      })
      const print = (stream, out) => {
        let rest = ''
        stream.on('data', (chunk) => {
          const lines = (rest + chunk).split('\n')
          rest = lines.pop()
          for (const line of lines) out.write(`${tag} ${line}\n`)
        })
      }
      print(child.stdout, process.stdout)
      print(child.stderr, process.stderr)
      child.on('close', (code) => (code === 0 ? done() : fail(new Error(`${triple} build failed (exit ${code})`))))
    })
)
await Promise.all(builds)
run('node', ['scripts/collect-release.mjs'])
console.log(`Built both Macs in ${Math.round((Date.now() - started) / 1000)} s`)
