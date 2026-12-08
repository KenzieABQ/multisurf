// Every server.properties key, in plain language. A row only shows when the
// server's own file has that key, so each version gets exactly its settings.

export type Field =
  | { key: string; label: string; description?: string; kind: 'switch' }
  | { key: string; label: string; description?: string; kind: 'text' | 'password' | 'mono'; placeholder?: string }
  | { key: string; label: string; description?: string; kind: 'number'; min: number; max: number; unit?: string }
  | { key: string; label: string; description?: string; kind: 'slider'; min: number; max: number; unit: string }
  | { key: string; label: string; description?: string; kind: 'select' | 'segmented'; options: Option[] }

/** A choice; its description says what picking it does. */
export interface Option {
  value: string
  label: string
  description?: string
}

export interface FieldGroup {
  title: string
  description?: string
  fields: Field[]
}

const PERMISSION_LEVELS: Option[] = [
  { value: '1', label: '1 · Bypass spawn protection', description: 'Build near spawn, nothing else' },
  { value: '2', label: '2 · Cheat commands', description: 'Game mode, teleport, give, time and weather' },
  { value: '3', label: '3 · Moderate players', description: 'Also kick, ban and op other players' },
  { value: '4', label: '4 · Everything', description: 'Also stop the server and change its settings' }
]

export const GROUPS: FieldGroup[] = [
  {
    title: 'Gameplay',
    fields: [
      {
        key: 'gamemode',
        label: 'Game mode',
        description: 'What new players start in.',
        kind: 'select',
        options: [
          { value: 'survival', label: 'Survival', description: 'Gather, build and stay alive' },
          { value: 'creative', label: 'Creative', description: 'Every block, flying, no damage' },
          { value: 'adventure', label: 'Adventure', description: 'Can’t break or place blocks, for maps' },
          { value: 'spectator', label: 'Spectator', description: 'Fly through everything and only watch' }
        ]
      },
      { key: 'force-gamemode', label: 'Same game mode for everyone', description: 'Put players back in this game mode each time they join.', kind: 'switch' },
      {
        key: 'difficulty',
        label: 'Difficulty',
        kind: 'segmented',
        options: [
          { value: 'peaceful', label: 'Peaceful', description: 'No hostile mobs, and health and hunger refill.' },
          { value: 'easy', label: 'Easy', description: 'Mobs deal less damage, and hunger never takes your last hearts.' },
          { value: 'normal', label: 'Normal', description: 'The usual game. Starving can take you down to half a heart.' },
          { value: 'hard', label: 'Hard', description: 'Mobs hit harder, zombies break doors, and starving can kill.' }
        ]
      },
      { key: 'hardcore', label: 'Hardcore', description: 'One life. Players become spectators when they die.', kind: 'switch' },
      { key: 'allow-flight', label: 'Allow flying', description: 'Stops the server kicking players who fly with mods or plugins.', kind: 'switch' },
      { key: 'spawn-protection', label: 'Spawn protection', description: 'Only operators can build this many blocks around spawn. 0 turns it off.', kind: 'number', min: 0, max: 512, unit: 'blocks' },
      // Older versions keep these here; newer ones moved them to game rules.
      { key: 'pvp', label: 'Players can hurt each other', description: 'Off, players can’t attack each other.', kind: 'switch' },
      { key: 'allow-nether', label: 'Nether', description: 'Lets players use Nether portals.', kind: 'switch' },
      { key: 'enable-command-block', label: 'Command blocks', description: 'Lets command blocks run. Many adventure maps need them.', kind: 'switch' },
      { key: 'spawn-monsters', label: 'Monsters', description: 'Zombies, creepers and other hostile mobs appear.', kind: 'switch' },
      { key: 'spawn-animals', label: 'Animals', description: 'Cows, sheep, pigs and other animals appear.', kind: 'switch' },
      { key: 'spawn-npcs', label: 'Villagers', description: 'Villagers live in villages.', kind: 'switch' },
      { key: 'announce-player-achievements', label: 'Announce achievements', description: 'Tells everyone in chat when a player earns one.', kind: 'switch' }
    ]
  },
  {
    title: 'Players',
    fields: [
      { key: 'max-players', label: 'How many can join', description: 'Once it’s full, others see “Server is full”. Operators still get in.', kind: 'number', min: 1, max: 1000 },
      { key: 'white-list', label: 'Only allowed players can join', description: 'Manage the list on the Players page.', kind: 'switch' },
      { key: 'enforce-whitelist', label: 'Remove players taken off the list', description: 'Kicks people as soon as they’re removed, instead of at their next join.', kind: 'switch' },
      { key: 'online-mode', label: 'Check accounts with Mojang', description: 'Keep this on. Turned off, anyone can join with any name, including yours.', kind: 'switch' },
      {
        key: 'enforce-secure-profile',
        label: 'Require signed chat',
        description: 'Turn off if friends see chat validation errors when joining.',
        kind: 'switch'
      },
      { key: 'player-idle-timeout', label: 'Kick idle players after', description: '0 never kicks.', kind: 'number', min: 0, max: 1440, unit: 'min' },
      { key: 'pause-when-empty-seconds', label: 'Pause when empty after', description: 'Saves power while no one plays. 0 never pauses.', kind: 'number', min: 0, max: 86400, unit: 'sec' },
      { key: 'hide-online-players', label: 'Hide who’s online', description: 'The server list won’t show player names.', kind: 'switch' },
      { key: 'op-permission-level', label: 'What operators can do', kind: 'select', options: PERMISSION_LEVELS },
      { key: 'function-permission-level', label: 'What datapack functions can do', kind: 'select', options: PERMISSION_LEVELS },
      { key: 'accepts-transfers', label: 'Accept players sent from other servers', description: 'For networks that move players between servers with /transfer.', kind: 'switch' },
      { key: 'prevent-proxy-connections', label: 'Block VPN and proxy connections', description: 'Turns away players whose address doesn’t match their Mojang login.', kind: 'switch' },
      { key: 'log-ips', label: 'Record players’ IP addresses in logs', description: 'Useful against ban dodgers. Off keeps players’ addresses private.', kind: 'switch' },
      { key: 'chat-spam-threshold-seconds', label: 'Chat spam window', description: 'Players who send too many messages in this time get kicked.', kind: 'number', min: 0, max: 600, unit: 'sec' },
      { key: 'command-spam-threshold-seconds', label: 'Command spam window', description: 'The same, for commands.', kind: 'number', min: 0, max: 600, unit: 'sec' },
      { key: 'enable-code-of-conduct', label: 'Show a code of conduct', description: 'Players accept it before joining.', kind: 'switch' }
    ]
  },
  {
    title: 'World',
    description: 'Most of these only affect new worlds. Make one on the World page.',
    fields: [
      { key: 'level-name', label: 'World folder', description: 'Which folder the server loads. A new name makes a new world.', kind: 'text' },
      { key: 'level-seed', label: 'Seed', description: 'Empty means random.', kind: 'mono', placeholder: 'Random' },
      {
        key: 'level-type',
        label: 'World type',
        kind: 'select',
        options: [
          { value: 'minecraft:normal', label: 'Normal', description: 'Hills, oceans and caves as usual' },
          { value: 'minecraft:flat', label: 'Superflat', description: 'Completely flat, good for building' },
          { value: 'minecraft:large_biomes', label: 'Large biomes', description: 'Each biome is 16 times bigger' },
          { value: 'minecraft:amplified', label: 'Amplified', description: 'Towering mountains, needs a fast Mac' },
          { value: 'minecraft:single_biome_surface', label: 'Single biome', description: 'One biome everywhere' }
        ]
      },
      { key: 'generate-structures', label: 'Villages, temples and other structures', description: 'Off makes new land without any buildings.', kind: 'switch' },
      { key: 'generator-settings', label: 'Generator settings', description: 'JSON for custom superflat layers.', kind: 'mono' },
      { key: 'max-world-size', label: 'World border radius', description: 'How far from the middle players can go.', kind: 'number', min: 1, max: 29999984, unit: 'blocks' },
      { key: 'initial-enabled-packs', label: 'Data packs on new worlds', description: 'Comma-separated, such as vanilla.', kind: 'mono' },
      { key: 'initial-disabled-packs', label: 'Data packs off on new worlds', description: 'Comma-separated.', kind: 'mono' },
      {
        key: 'region-file-compression',
        label: 'Region file compression',
        description: 'LZ4 is faster; deflate uses less disk.',
        kind: 'select',
        options: [
          { value: 'deflate', label: 'Deflate', description: 'Smallest files (the default)' },
          { value: 'lz4', label: 'LZ4', description: 'Faster saving and loading, bigger files' },
          { value: 'none', label: 'None', description: 'Fastest, biggest files' }
        ]
      },
      { key: 'sync-chunk-writes', label: 'Write chunks immediately', description: 'Safer on power loss, slower on slow disks.', kind: 'switch' }
    ]
  },
  {
    title: 'Performance',
    fields: [
      { key: 'view-distance', label: 'View distance', description: 'How far players can see. Lower runs faster.', kind: 'slider', min: 3, max: 32, unit: 'chunks' },
      { key: 'simulation-distance', label: 'Simulation distance', description: 'How far away crops grow and mobs move.', kind: 'slider', min: 3, max: 32, unit: 'chunks' },
      {
        key: 'entity-broadcast-range-percentage',
        label: 'Entity visibility range',
        description: 'Lower hides far-away mobs to save bandwidth.',
        kind: 'slider',
        min: 10,
        max: 500,
        unit: '%'
      },
      { key: 'max-tick-time', label: 'Freeze watchdog', description: 'Stops a frozen server after this long. -1 turns it off.', kind: 'number', min: -1, max: 600000, unit: 'ms' },
      { key: 'max-chained-neighbor-updates', label: 'Chained block updates limit', description: 'Caps huge redstone chains so they can’t freeze the server. -1 means no cap.', kind: 'number', min: -1, max: 100000000 },
      { key: 'network-compression-threshold', label: 'Compress packets larger than', description: '-1 turns compression off.', kind: 'number', min: -1, max: 65535, unit: 'bytes' },
      { key: 'rate-limit', label: 'Packet rate limit', description: '0 means no limit.', kind: 'number', min: 0, max: 100000, unit: '/sec' },
      { key: 'use-native-transport', label: 'Faster networking', description: 'Uses the operating system’s network code.', kind: 'switch' }
    ]
  },
  {
    title: 'Network',
    fields: [
      { key: 'server-port', label: 'Port', description: 'Friends add this to the address when it isn’t 25565.', kind: 'number', min: 1024, max: 65535 },
      { key: 'server-ip', label: 'Listen on address', description: 'Leave empty to accept connections on every network.', kind: 'mono', placeholder: 'Every network' },
      { key: 'enable-status', label: 'Show in server lists', description: 'Off, the server looks offline in friends’ lists but they can still join.', kind: 'switch' },
      { key: 'status-heartbeat-interval', label: 'Status update interval', description: 'How often the server list entry refreshes. 0 uses the default.', kind: 'number', min: 0, max: 3600, unit: 'sec' },
      { key: 'enable-query', label: 'Query protocol', description: 'For server-list websites that ask for player counts.', kind: 'switch' },
      { key: 'query.port', label: 'Query port', description: 'Usually the same as the game port.', kind: 'number', min: 1024, max: 65535 }
    ]
  },
  {
    title: 'Resource pack',
    description: 'A pack players download when they join, for custom textures or sounds.',
    fields: [
      { key: 'resource-pack', label: 'Download link', description: 'A direct link to the .zip, such as from Modrinth or a file host.', kind: 'mono', placeholder: 'https://' },
      { key: 'resource-pack-sha1', label: 'SHA-1 checksum', description: 'Lets players skip the download when they already have it.', kind: 'mono' },
      { key: 'resource-pack-id', label: 'Pack ID', description: 'A UUID, so players keep the pack between servers.', kind: 'mono' },
      { key: 'resource-pack-prompt', label: 'Message when asking', description: 'Shown in the prompt players see when they join.', kind: 'text' },
      { key: 'require-resource-pack', label: 'Players must accept it', description: 'Players who decline are disconnected.', kind: 'switch' }
    ]
  },
  {
    title: 'Remote control',
    description: 'For tools that manage a server from elsewhere. Not needed with this app.',
    fields: [
      { key: 'enable-rcon', label: 'RCON', description: 'Lets other programs send console commands over the network.', kind: 'switch' },
      { key: 'rcon.port', label: 'RCON port', kind: 'number', min: 1024, max: 65535 },
      { key: 'rcon.password', label: 'RCON password', description: 'Anyone with it controls the server. Use a long one.', kind: 'password' },
      { key: 'broadcast-rcon-to-ops', label: 'Show RCON commands to operators', kind: 'switch' },
      { key: 'broadcast-console-to-ops', label: 'Show console commands to operators', kind: 'switch' },
      { key: 'enable-jmx-monitoring', label: 'JMX monitoring', description: 'Exposes tick times to Java monitoring tools.', kind: 'switch' }
    ]
  },
  {
    title: 'Other',
    fields: [
      { key: 'bug-report-link', label: 'Bug report link', description: 'Shown to players when something goes wrong.', kind: 'mono', placeholder: 'https://' },
      { key: 'text-filtering-config', label: 'Chat filter settings', kind: 'mono' },
      { key: 'text-filtering-version', label: 'Chat filter version', kind: 'number', min: 0, max: 10 }
    ]
  }
]

export const KNOWN_KEYS = new Set(['motd', ...GROUPS.flatMap((g) => g.fields.map((f) => f.key))])

// ---------------------------------------------------------------- game rules

/** Plain names for the game rules people change most. Anything else gets a readable version of its ID. */
export const GAME_RULES: Record<string, { label: string; description?: string; popular?: boolean }> = {
  keep_inventory: { label: 'Keep inventory after death', popular: true },
  pvp: { label: 'Players can hurt each other', popular: true },
  mob_griefing: { label: 'Mobs can change blocks', description: 'Creepers blowing holes, endermen moving blocks.', popular: true },
  advance_time: { label: 'Day and night cycle', popular: true },
  advance_weather: { label: 'Weather changes', popular: true },
  spawn_monsters: { label: 'Monsters spawn', popular: true },
  spawn_mobs: { label: 'Mobs spawn', popular: true },
  spawn_phantoms: { label: 'Phantoms appear', description: 'When players skip sleep for days.', popular: true },
  fall_damage: { label: 'Fall damage', popular: true },
  fire_damage: { label: 'Fire damage', popular: true },
  drowning_damage: { label: 'Drowning damage' },
  freeze_damage: { label: 'Freezing damage' },
  natural_health_regeneration: { label: 'Health regenerates', popular: true },
  immediate_respawn: { label: 'Skip the death screen', popular: true },
  players_sleeping_percentage: { label: 'Players who must sleep to skip the night', description: 'Percent of online players.', popular: true },
  show_death_messages: { label: 'Death messages in chat', popular: true },
  show_advancement_messages: { label: 'Advancement messages in chat', popular: true },
  command_blocks_work: { label: 'Command blocks work', popular: true },
  allow_entering_nether_using_portals: { label: 'Nether portals work', popular: true },
  locator_bar: { label: 'Locator bar', description: 'Shows where other players are.', popular: true },
  raids: { label: 'Raids', popular: true },
  respawn_radius: { label: 'Spawn area radius', description: 'How far from spawn new players can appear.', popular: true },
  random_tick_speed: { label: 'Growth speed', description: 'How fast crops and plants grow. 3 is normal.', popular: true },
  tnt_explodes: { label: 'TNT explodes' },
  fire_spread_radius_around_player: { label: 'Fire spreads within', description: 'Blocks around players. 0 stops spreading.' },
  spawn_wandering_traders: { label: 'Wandering traders' },
  spawn_patrols: { label: 'Pillager patrols' },
  spawn_wardens: { label: 'Wardens' },
  spawner_blocks_work: { label: 'Mob spawners work' },
  entity_drops: { label: 'Entities drop items' },
  mob_drops: { label: 'Mobs drop loot' },
  block_drops: { label: 'Blocks drop items' },
  ender_pearls_vanish_on_death: { label: 'Ender pearls vanish when the thrower dies' },
  forgive_dead_players: { label: 'Angry mobs forgive dead players' },
  universal_anger: { label: 'Angry mobs attack everyone nearby' },
  send_command_feedback: { label: 'Show command results in chat' },
  command_block_output: { label: 'Command blocks announce in chat' },
  log_admin_commands: { label: 'Log operator commands' },
  reduced_debug_info: { label: 'Limit the debug screen' },
  limited_crafting: { label: 'Only unlocked recipes can be crafted' },
  projectiles_can_break_blocks: { label: 'Projectiles break blocks' },
  lava_source_conversion: { label: 'Lava forms new sources' },
  water_source_conversion: { label: 'Water forms new sources' },
  spread_vines: { label: 'Vines spread' },
  max_snow_accumulation_height: { label: 'Snow layers when snowing' },
  max_entity_cramming: { label: 'Mobs per block before crushing' },
  spectators_generate_chunks: { label: 'Spectators load new areas' },
  global_sound_events: { label: 'World-wide sounds', description: 'Like the Wither spawning.' },
  players_nether_portal_default_delay: { label: 'Nether portal delay (ticks)' },
  players_nether_portal_creative_delay: { label: 'Nether portal delay in creative (ticks)' }
}

export function ruleName(key: string): string {
  return key.replace(/^minecraft:/, '')
}

export function ruleLabel(key: string): string {
  const name = ruleName(key)
  return GAME_RULES[name]?.label ?? name.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase())
}
