import type { LogLine } from './types'

// Turns console lines into the events people care about on the Overview page.

export type ActivityKind = 'join' | 'leave' | 'chat' | 'death' | 'advancement' | 'server' | 'problem' | 'remote'

export interface Activity {
  n: number
  time: number
  kind: ActivityKind
  player?: string
  text: string
}

const NAME = '([A-Za-z0-9_]{2,16})'
const BODY = /\]: (.*)$/

const DEATH_VERBS = [
  'was slain by',
  'was shot by',
  'was killed',
  'was blown up',
  'was fireballed',
  'was pummeled',
  'was squashed',
  'was impaled',
  'was stung',
  'was skewered',
  'was poked',
  'was frozen',
  'was struck by lightning',
  'was squished',
  'was obliterated',
  'was doomed to fall',
  'was roasted',
  'was burned',
  'drowned',
  'died',
  'starved to death',
  'suffocated',
  'blew up',
  'burned to death',
  'hit the ground too hard',
  'fell from a high place',
  'fell off',
  'fell out of the world',
  'fell into',
  'went up in flames',
  'walked into',
  'tried to swim in lava',
  'withered away',
  'froze to death',
  'experienced kinetic energy',
  'discovered the floor was lava',
  'left the confines of this world',
  'didn’t want to live',
  "didn't want to live"
]
const DEATH = new RegExp(`^${NAME} (${DEATH_VERBS.map((v) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})\\b`)

export function activityOf(line: LogLine): Activity | null {
  const base = { n: line.n, time: line.time }
  if (line.level === 'app') {
    if (line.by) return { ...base, kind: 'remote', text: line.text }
    if (/^(Starting|Server stopped|Server is ready|Daily restart|Announced|World saved)/.test(line.text)) {
      return { ...base, kind: 'server', text: line.text.replace(/…$/, '') }
    }
    return null
  }
  if (line.level === 'command') return null
  const body = BODY.exec(line.text)?.[1]?.trim()
  if (!body) return null
  if (/^Done \(/.test(body)) return { ...base, kind: 'server', text: 'Server is ready for players' }

  let m = new RegExp(`^${NAME} joined the game$`).exec(body)
  if (m) return { ...base, kind: 'join', player: m[1], text: `${m[1]} joined` }
  m = new RegExp(`^${NAME} left the game$`).exec(body)
  if (m) return { ...base, kind: 'leave', player: m[1], text: `${m[1]} left` }
  m = new RegExp(`^(?:\\[Not Secure\\] )?<${NAME}> (.+)$`).exec(body)
  if (m) return { ...base, kind: 'chat', player: m[1], text: m[2] }
  m = new RegExp(`^${NAME} has (made the advancement|completed the challenge|reached the goal) \\[(.+)\\]$`).exec(body)
  if (m) return { ...base, kind: 'advancement', player: m[1], text: `${m[1]} earned ${m[3]}` }
  m = DEATH.exec(body)
  if (m) return { ...base, kind: 'death', player: m[1], text: body }
  if (line.level === 'error' || /Can't keep up!/.test(body)) {
    return { ...base, kind: 'problem', text: /Can't keep up!/.test(body) ? 'The server fell behind for a moment' : body }
  }
  return null
}
