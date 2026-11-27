import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { GameRule, GameRulesData } from '@shared/types'
import { writeAtomic, type ServerManager } from './server-manager'

// Game rules live in the world, not in server.properties. A running server reports
// them through its management API; the app remembers the last list so the page
// still works while the server is stopped, and queues changes for the next start.

const CACHE = join('.server-maker', 'gamerules.json')

export async function getGameRules(m: ServerManager, id: string): Promise<GameRulesData> {
  const pending = (await m.readPending(id)).gamerules
  if (m.isLive(id)) {
    const rules = (await m.rpc<GameRule[]>(id, 'minecraft:gamerules')).filter(isRule)
    await mkdir(join(m.folderOf(id), '.server-maker'), { recursive: true })
    await writeAtomic(join(m.folderOf(id), CACHE), JSON.stringify(rules))
    return { rules, live: true, pending, supported: true }
  }
  let rules: GameRule[] = []
  try {
    rules = JSON.parse(await readFile(join(m.folderOf(id), CACHE), 'utf8')).filter(isRule)
  } catch {
    // Never seen running with the API.
  }
  // The app writes management-server-enabled before every start. Versions without the
  // API drop keys they don't know when they rewrite the file, so its absence after a run means no support.
  const props = await m.readProperties(id)
  const hasRun = props.keys().length >= 20
  const supported = rules.length ? true : hasRun && props.get('management-server-enabled') === undefined ? false : null
  return { rules, live: false, pending, supported }
}

export async function setGameRule(m: ServerManager, id: string, key: string, value: boolean | number): Promise<void> {
  if (!/^[a-z0-9_.:-]+$/.test(key)) throw new Error('That isn’t a game rule.')
  if (typeof value !== 'boolean' && !Number.isInteger(value)) throw new Error('Game rules are on/off or whole numbers.')
  if (m.isLive(id)) {
    await m.rpc(id, 'minecraft:gamerules/update', [{ key, value }])
    m.emitData(id, 'gamerules')
    return
  }
  const pending = await m.readPending(id)
  pending.gamerules[key] = value
  await m.writePending(id, pending)
  m.emitData(id, 'gamerules')
}

function isRule(r: unknown): r is GameRule {
  const o = r as GameRule
  return typeof o?.key === 'string' && (o.type === 'boolean' || o.type === 'integer')
}
