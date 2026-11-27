// Common Minecraft commands and what each argument expects, for autocomplete.
// Not every command or option: the everyday ones, the way the game suggests them.

export type Arg =
  | { name: string; kind: 'player' }
  | { name: string; kind: 'choice'; options: string[] }
  | { name: string; kind: 'item' | 'effect' | 'entity' | 'enchantment' | 'gamerule' }
  | { name: string; kind: 'text' | 'number' | 'position' }

export interface CommandSpec {
  name: string
  description: string
  args?: Arg[]
  /** Sub-commands, chosen by the first argument. */
  branches?: Record<string, Arg[]>
}

const player = (name = 'player'): Arg => ({ name, kind: 'player' })
const text = (name: string): Arg => ({ name, kind: 'text' })
const num = (name: string): Arg => ({ name, kind: 'number' })
const choice = (name: string, options: string[]): Arg => ({ name, kind: 'choice', options })

export const COMMANDS: CommandSpec[] = [
  { name: 'list', description: 'Show who’s online' },
  { name: 'say', description: 'Announce a message to everyone', args: [text('message')] },
  { name: 'msg', description: 'Whisper to one player', args: [player(), text('message')] },
  { name: 'tell', description: 'Whisper to one player', args: [player(), text('message')] },
  { name: 'kick', description: 'Remove a player from the server', args: [player(), text('reason')] },
  { name: 'ban', description: 'Ban a player', args: [player(), text('reason')] },
  { name: 'pardon', description: 'Unban a player', args: [player()] },
  { name: 'op', description: 'Make a player an operator', args: [player()] },
  { name: 'deop', description: 'Remove operator', args: [player()] },
  {
    name: 'whitelist',
    description: 'Manage allowed players',
    branches: { add: [player()], remove: [player()], on: [], off: [], list: [], reload: [] }
  },
  { name: 'gamemode', description: 'Change a player’s game mode', args: [choice('mode', ['survival', 'creative', 'adventure', 'spectator']), player()] },
  { name: 'tp', description: 'Teleport a player', args: [player('who'), player('to player')] },
  { name: 'give', description: 'Give items', args: [player(), { name: 'item', kind: 'item' }, num('count')] },
  { name: 'clear', description: 'Empty a player’s inventory', args: [player()] },
  { name: 'kill', description: 'Kill players or mobs', args: [player('target')] },
  {
    name: 'time',
    description: 'Change the time of day',
    branches: { set: [choice('time', ['day', 'noon', 'night', 'midnight'])], add: [num('ticks')], query: [choice('what', ['daytime', 'gametime', 'day'])] }
  },
  { name: 'weather', description: 'Change the weather', args: [choice('weather', ['clear', 'rain', 'thunder']), num('seconds')] },
  { name: 'difficulty', description: 'Change the difficulty', args: [choice('difficulty', ['peaceful', 'easy', 'normal', 'hard'])] },
  { name: 'gamerule', description: 'View or change a game rule', args: [{ name: 'rule', kind: 'gamerule' }, text('value')] },
  {
    name: 'effect',
    description: 'Give or clear potion effects',
    branches: { give: [player(), { name: 'effect', kind: 'effect' }, num('seconds'), num('level')], clear: [player()] }
  },
  { name: 'enchant', description: 'Enchant the held item', args: [player(), { name: 'enchantment', kind: 'enchantment' }, num('level')] },
  { name: 'xp', description: 'Give experience', branches: { add: [player(), num('amount'), choice('unit', ['points', 'levels'])], set: [player(), num('amount'), choice('unit', ['points', 'levels'])] } },
  { name: 'summon', description: 'Spawn a mob', args: [{ name: 'entity', kind: 'entity' }] },
  { name: 'spawnpoint', description: 'Set where a player respawns', args: [player()] },
  { name: 'setworldspawn', description: 'Set the world spawn to where you stand' },
  { name: 'title', description: 'Show big text on screen', args: [player(), choice('where', ['title', 'subtitle', 'actionbar', 'clear']), text('text')] },
  { name: 'locate', description: 'Find the nearest structure', branches: { structure: [text('structure')], biome: [text('biome')] } },
  { name: 'seed', description: 'Show the world seed' },
  { name: 'save-all', description: 'Save the world now' },
  { name: 'stop', description: 'Save and stop the server' },
  { name: 'help', description: 'List every command' }
]

const ITEMS = [
  'diamond', 'diamond_sword', 'diamond_pickaxe', 'diamond_axe', 'diamond_shovel', 'diamond_helmet', 'diamond_chestplate', 'diamond_leggings', 'diamond_boots',
  'netherite_ingot', 'netherite_sword', 'netherite_pickaxe', 'iron_ingot', 'gold_ingot', 'emerald', 'coal', 'redstone', 'lapis_lazuli',
  'oak_log', 'oak_planks', 'cobblestone', 'stone', 'glass', 'torch', 'crafting_table', 'furnace', 'chest', 'bed', 'white_bed',
  'bread', 'cooked_beef', 'golden_apple', 'enchanted_golden_apple', 'apple', 'carrot', 'bow', 'arrow', 'shield', 'elytra', 'firework_rocket',
  'ender_pearl', 'experience_bottle', 'totem_of_undying', 'name_tag', 'saddle', 'lead', 'bucket', 'water_bucket', 'lava_bucket', 'tnt', 'map', 'compass', 'clock'
]
const EFFECTS = ['speed', 'haste', 'strength', 'jump_boost', 'regeneration', 'resistance', 'fire_resistance', 'water_breathing', 'invisibility', 'night_vision', 'saturation', 'slow_falling', 'glowing', 'slowness', 'weakness', 'poison', 'levitation']
const ENTITIES = ['zombie', 'skeleton', 'creeper', 'spider', 'enderman', 'cow', 'pig', 'sheep', 'chicken', 'horse', 'wolf', 'cat', 'villager', 'iron_golem', 'lightning_bolt', 'ender_dragon', 'wither']
const ENCHANTMENTS = ['sharpness', 'protection', 'efficiency', 'unbreaking', 'mending', 'fortune', 'silk_touch', 'looting', 'power', 'infinity', 'feather_falling', 'fire_aspect', 'knockback', 'respiration', 'depth_strider', 'thorns']
const SELECTORS = [
  { value: '@a', hint: 'everyone' },
  { value: '@p', hint: 'nearest player' },
  { value: '@r', hint: 'a random player' },
  { value: '@s', hint: 'yourself' }
]

export interface Suggestion {
  value: string
  hint?: string
  /** Shown as a small tag, such as "online". */
  tag?: string
  player?: string
}

export interface CompletionContext {
  online: string[]
  known: string[]
  gamerules: string[]
}

export interface Completion {
  suggestions: Suggestion[]
  /** What the current argument is, such as "<player>", shown while typing it. */
  expecting?: string
  /** Characters to replace: the word being typed. */
  start: number
}

/** Works out what fits where the cursor is in a command. */
export function complete(input: string, ctx: CompletionContext): Completion {
  const raw = input.replace(/^\//, '')
  const offset = input.length - raw.length
  const tokens = raw.split(' ')
  const current = tokens.at(-1) ?? ''
  const start = input.length - current.length
  const match = (list: Suggestion[]) => list.filter((s) => s.value.toLowerCase().startsWith(current.toLowerCase()) && s.value !== current)

  if (tokens.length === 1) {
    const suggestions = COMMANDS.filter((c) => c.name.startsWith(current.toLowerCase()) && c.name !== current.toLowerCase()).map((c) => ({ value: c.name, hint: c.description }))
    return { suggestions: current ? suggestions : suggestions.slice(0, 8), start: offset }
  }

  const spec = COMMANDS.find((c) => c.name === tokens[0].toLowerCase())
  if (!spec) return { suggestions: [], start }

  let args = spec.args ?? []
  let index = tokens.length - 2
  if (spec.branches) {
    if (index === 0) {
      return { suggestions: match(Object.keys(spec.branches).map((b) => ({ value: b }))), expecting: '<action>', start }
    }
    args = spec.branches[tokens[1]] ?? []
    index -= 1
  }
  const arg = args[index]
  if (!arg) return { suggestions: [], start }
  const expecting = `<${arg.name}>`

  switch (arg.kind) {
    case 'player': {
      const known = ctx.known.filter((n) => !ctx.online.includes(n))
      const list: Suggestion[] = [
        ...ctx.online.map((n) => ({ value: n, tag: 'online', player: n })),
        ...known.map((n) => ({ value: n, player: n })),
        ...SELECTORS
      ]
      return { suggestions: match(list), expecting, start }
    }
    case 'choice':
      return { suggestions: match(arg.options.map((o) => ({ value: o }))), expecting, start }
    case 'item':
      return { suggestions: match(ITEMS.map((v) => ({ value: v }))).slice(0, 30), expecting, start }
    case 'effect':
      return { suggestions: match(EFFECTS.map((v) => ({ value: v }))), expecting, start }
    case 'entity':
      return { suggestions: match(ENTITIES.map((v) => ({ value: v }))), expecting, start }
    case 'enchantment':
      return { suggestions: match(ENCHANTMENTS.map((v) => ({ value: v }))), expecting, start }
    case 'gamerule':
      return { suggestions: match(ctx.gamerules.map((v) => ({ value: v }))).slice(0, 40), expecting, start }
    default:
      return { suggestions: [], expecting, start }
  }
}

/** A chat line sent under a chosen name, shown in game exactly like player chat. */
export function chatCommand(name: string, message: string): string {
  return `tellraw @a ${JSON.stringify(['', `<${name}> `, message])}`
}
