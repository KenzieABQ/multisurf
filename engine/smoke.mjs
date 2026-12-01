// End-to-end check of the engine over its real protocol.
//
//   MULTISURF_ENGINE_DATA=/tmp/x node engine/smoke.mjs                 checks the engine refuses without the EULA
//   MULTISURF_ENGINE_DATA=/tmp/x node engine/smoke.mjs --accept-eula   you agree to https://aka.ms/MinecraftEULA;
//                                                                   creates, starts, stops and deletes a vanilla server
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'

const engine = spawn(process.execPath, [fileURLToPath(new URL('./dist/engine.cjs', import.meta.url))], { stdio: ['pipe', 'pipe', 'inherit'] })
const waiting = new Map()
const listeners = []
let next = 1
createInterface({ input: engine.stdout }).on('line', (line) => {
  const msg = JSON.parse(line)
  if (msg.id && waiting.has(msg.id)) {
    const { resolve, reject } = waiting.get(msg.id)
    waiting.delete(msg.id)
    msg.error ? reject(new Error(msg.error)) : resolve(msg.result)
  } else if (msg.event) listeners.forEach((l) => l(msg.event, msg.args))
})
const call = (method, ...args) =>
  new Promise((resolve, reject) => {
    const id = next++
    waiting.set(id, { resolve, reject })
    engine.stdin.write(JSON.stringify({ id, method, args }) + '\n')
  })
const until = (pred, ms) =>
  new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timed out')), ms)
    listeners.push((event, args) => {
      if (pred(event, args)) {
        clearTimeout(t)
        resolve(args)
      }
    })
  })

const step = (s) => console.log(`[smoke] ${s}`)
try {
  step(`hello: ${JSON.stringify(await call('engine:hello'))}`)
  const [latest] = await call('versions:list', 'vanilla')
  const eula = process.argv.includes('--accept-eula')
  if (!eula) {
    const refused = await call('servers:create', { name: 'Smoke Test', kind: 'vanilla', version: latest.id, memoryMb: 1024, eulaAccepted: false, startWhenReady: false }).then(
      () => false,
      (err) => /EULA/.test(err.message)
    )
    step(refused ? 'PASS: creation is refused until the EULA is accepted' : 'FAIL: created without the EULA')
    process.exitCode = refused ? 0 : 1
    engine.stdin.end()
    process.exit()
  }
  step(`creating vanilla ${latest.id}`)
  const server = await call('servers:create', { name: 'Smoke Test', kind: 'vanilla', version: latest.id, memoryMb: 1024, eulaAccepted: true, startWhenReady: false })
  const id = server.config.id
  const installed = until((e, [s]) => e === 'servers:update' && s.config.id === id && s.config.installed && s.state.status !== 'installing', 15 * 60_000)
  let last = ''
  listeners.push((e, [s]) => {
    if (e === 'servers:update' && s.config.id === id && s.state.install?.label && s.state.install.label !== last) step((last = s.state.install.label))
  })
  await installed
  step('installed; starting')
  const running = until((e, [s]) => e === 'servers:update' && s.config.id === id && (s.state.status === 'running' || s.state.status === 'crashed'), 5 * 60_000)
  await call('servers:start', id)
  const [s] = await running
  step(`status: ${s.state.status}${s.state.problem ? ` (${s.state.problem.title})` : ''}`)
  await call('servers:command', id, 'list')
  await new Promise((r) => setTimeout(r, 1500))
  step(`log tail: ${(await call('servers:log', id)).slice(-2).map((l) => l.text).join(' | ')}`)
  await call('servers:stop', id)
  step('stopped')
  // New servers are protected from deletion (a Multisurf safeguard); lift it for the test.
  await call('servers:protect', id, false)
  await call('servers:delete', id, { keepBackup: false })
  step(`deleted; servers left: ${(await call('servers:list')).length}`)
  step('PASS')
} catch (err) {
  step(`FAIL: ${err.stack ?? err}`)
  process.exitCode = 1
} finally {
  engine.stdin.end()
}
