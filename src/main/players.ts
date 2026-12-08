import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { PlayerAction, PlayerEntry, PlayersData } from '@shared/types'
import { writeAtomic, type ServerManager } from './server-manager'
import { request } from './http'

// While a server runs, player changes go through its console so the server stays
// in charge of its own files. While it's stopped, the files are edited directly.

const NAME = /^[A-Za-z0-9_]{2,16}$/
const LIST_FILES = { whitelist: 'whitelist.json', ops: 'ops.json', banned: 'banned-players.json' } as const

interface StoredPlayer {
  uuid: string
  name: string
  level?: number
  bypassesPlayerLimit?: boolean
  created?: string
  source?: string
  expires?: string
  reason?: string
}

async function readList(m: ServerManager, id: string, file: string): Promise<StoredPlayer[]> {
  try {
    const parsed = JSON.parse(await readFile(join(m.folderOf(id), file), 'utf8'))
    return Array.isArray(parsed) ? parsed.filter((p) => typeof p?.name === 'string') : []
  } catch {
    return []
  }
}

async function writeList(m: ServerManager, id: string, file: string, list: StoredPlayer[]): Promise<void> {
  await writeAtomic(join(m.folderOf(id), file), JSON.stringify(list, null, 2))
}

const toEntry = (p: StoredPlayer, detail?: string): PlayerEntry => ({ name: p.name, uuid: p.uuid, detail })

export async function getPlayers(m: ServerManager, id: string): Promise<PlayersData> {
  const [whitelist, ops, banned, props] = await Promise.all([
    readList(m, id, LIST_FILES.whitelist),
    readList(m, id, LIST_FILES.ops),
    readList(m, id, LIST_FILES.banned),
    m.readProperties(id)
  ])
  return {
    online: m.onlineOf(id),
    max: Number(props.get('max-players')) || 20,
    whitelistEnabled: props.get('white-list') === 'true',
    whitelist: whitelist.map((p) => toEntry(p)),
    ops: ops.map((p) => toEntry(p)),
    banned: banned.map((p) => toEntry(p, p.reason && p.reason !== 'Banned by an operator.' ? p.reason : undefined)),
    live: m.isAttached(id)
  }
}

export async function playerAction(m: ServerManager, id: string, action: PlayerAction): Promise<void> {
  if (action.type === 'whitelist') return setWhitelist(m, id, action.enabled)

  const name = action.name.trim()
  if (!NAME.test(name)) throw new Error('Player names are up to 16 letters, numbers or underscores.')

  if (m.isLive(id)) {
    try {
      await liveAction(m, id, action.type, name)
      m.emitData(id, 'players')
      return
    } catch {
      // Fall through to the console, which every version understands.
    }
  }

  if (m.isAttached(id)) {
    const command = {
      allow: `whitelist add ${name}`,
      disallow: `whitelist remove ${name}`,
      op: `op ${name}`,
      deop: `deop ${name}`,
      ban: `ban ${name}`,
      unban: `pardon ${name}`,
      kick: `kick ${name}`
    }[action.type]
    m.runCommand(id, command)
    // The server rewrites its list files right away; give it a moment, then refresh.
    setTimeout(() => m.emitData(id, 'players'), 600)
    return
  }

  if (m.statusOf(id) === 'running') throw new Error('Restart the server from this app to manage players while it runs.')
  if (action.type === 'kick') throw new Error('Start the server to kick players.')

  const same = (p: StoredPlayer) => p.name.toLowerCase() === name.toLowerCase()
  const edit = async (file: string, change: (list: StoredPlayer[]) => Promise<StoredPlayer[]>) => {
    await writeList(m, id, file, await change(await readList(m, id, file)))
    m.emitData(id, 'players')
  }

  switch (action.type) {
    case 'allow':
      return edit(LIST_FILES.whitelist, async (list) => (list.some(same) ? list : [...list, await lookup(name)]))
    case 'disallow':
      return edit(LIST_FILES.whitelist, async (list) => list.filter((p) => !same(p)))
    case 'op':
      return edit(LIST_FILES.ops, async (list) =>
        list.some(same) ? list : [...list, { ...(await lookup(name)), level: 4, bypassesPlayerLimit: false }]
      )
    case 'deop':
      return edit(LIST_FILES.ops, async (list) => list.filter((p) => !same(p)))
    case 'ban':
      return edit(LIST_FILES.banned, async (list) =>
        list.some(same)
          ? list
          : [
              ...list,
              {
                ...(await lookup(name)),
                created: minecraftDate(new Date()),
                source: 'Server',
                expires: 'forever',
                reason: 'Banned by an operator.'
              }
            ]
      )
    case 'unban':
      return edit(LIST_FILES.banned, async (list) => list.filter((p) => !same(p)))
  }
}

/** The management API answers with the updated list, so the page never shows a stale one. */
async function liveAction(m: ServerManager, id: string, type: Exclude<PlayerAction['type'], 'whitelist'>, name: string): Promise<void> {
  const player = { name }
  switch (type) {
    case 'allow':
      return void (await m.rpc(id, 'minecraft:allowlist/add', [[player]]))
    case 'disallow':
      return void (await m.rpc(id, 'minecraft:allowlist/remove', [[player]]))
    case 'op':
      return void (await m.rpc(id, 'minecraft:operators/add', [[{ player, permissionLevel: 4, bypassesPlayerLimit: false }]]))
    case 'deop':
      return void (await m.rpc(id, 'minecraft:operators/remove', [[player]]))
    case 'ban':
      return void (await m.rpc(id, 'minecraft:bans/add', [[{ player, reason: 'Banned by an operator.', source: 'Multisurf' }]]))
    case 'unban':
      return void (await m.rpc(id, 'minecraft:bans/remove', [[player]]))
    case 'kick':
      return void (await m.rpc(id, 'minecraft:players/kick', [[{ player, message: { literal: 'Kicked by an operator.' } }]]))
  }
}

async function setWhitelist(m: ServerManager, id: string, enabled: boolean): Promise<void> {
  if (m.isLive(id)) {
    try {
      await m.rpc(id, 'minecraft:serversettings/use_allowlist/set', [enabled])
      m.emitData(id, 'players')
      return
    } catch {
      // Fall back to the console below.
    }
  }
  if (m.isAttached(id)) {
    m.runCommand(id, `whitelist ${enabled ? 'on' : 'off'}`)
    setTimeout(() => m.emitData(id, 'players'), 600)
    return
  }
  const props = await m.readProperties(id)
  props.set('white-list', enabled)
  // Also remove players who aren't on the list when it's switched on mid-game.
  props.set('enforce-whitelist', enabled)
  await m.writeProperties(id, props)
  m.emitData(id, 'players')
}

/** Looks up a player's account ID, the same lookup the server itself would do. */
async function lookup(name: string): Promise<StoredPlayer> {
  let res: Response
  try {
    res = await request(`https://api.mojang.com/users/profiles/minecraft/${encodeURIComponent(name)}`, { timeoutMs: 10_000 })
  } catch {
    throw new Error('Couldn’t reach Mojang to look up that player. Check your internet connection.')
  }
  if (res.status === 404 || res.status === 204) throw new Error(`No Minecraft account is called “${name}”.`)
  if (!res.ok) throw new Error('Mojang’s player lookup isn’t answering. Try again in a minute.')
  const body = (await res.json()) as { id: string; name: string }
  const h = body.id.replace(/-/g, '')
  const uuid = `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
  return { uuid, name: body.name }
}

/** The date format Minecraft writes in its ban list, such as "2026-11-26 13:05:22 +0700". */
export function minecraftDate(d: Date): string {
  const pad = (n: number) => String(Math.abs(n)).padStart(2, '0')
  const offset = -d.getTimezoneOffset()
  const sign = offset >= 0 ? '+' : '-'
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ` +
    `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())} ` +
    `${sign}${pad(Math.floor(Math.abs(offset) / 60))}${pad(Math.abs(offset) % 60)}`
  )
}
