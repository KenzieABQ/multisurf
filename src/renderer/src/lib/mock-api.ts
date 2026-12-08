// Fake data for working on the interface in a browser (`npm run ui`).
// Never loaded inside the real app.
import type { AddonInfo, Api, AppCommand, AppSettings, BackupInfo, DataTopic, GameRule, LogLine, ResourceSample, ServerConfig, ServerState, ServerSummary } from '@shared/types'
import { bundledBrand } from './brand'

const RULES = 'pvp:b:1 universal_anger:b:0 mob_griefing:b:1 entity_drops:b:1 fire_spread_radius_around_player:i:128 spawn_patrols:b:1 block_drops:b:1 respawn_radius:i:10 tnt_explodes:b:1 global_sound_events:b:1 max_command_forks:i:65536 send_command_feedback:b:1 advance_weather:b:1 mob_drops:b:1 spectators_generate_chunks:b:1 spawn_wandering_traders:b:1 spread_vines:b:1 max_command_sequence_length:i:65536 spawner_blocks_work:b:1 keep_inventory:b:0 projectiles_can_break_blocks:b:1 drowning_damage:b:1 spawn_phantoms:b:1 spawn_mobs:b:1 max_snow_accumulation_height:i:1 spawn_wardens:b:1 player_movement_check:b:1 spawn_monsters:b:1 players_sleeping_percentage:i:100 command_blocks_work:b:1 lava_source_conversion:b:0 command_block_output:b:1 advance_time:b:1 fall_damage:b:1 players_nether_portal_creative_delay:i:0 freeze_damage:b:1 immediate_respawn:b:0 reduced_debug_info:b:0 ender_pearls_vanish_on_death:b:1 forgive_dead_players:b:1 elytra_movement_check:b:1 log_admin_commands:b:1 block_explosion_drop_decay:b:1 players_nether_portal_default_delay:i:80 natural_health_regeneration:b:1 show_advancement_messages:b:1 allow_entering_nether_using_portals:b:1 fire_damage:b:1 tnt_explosion_drop_decay:b:0 show_death_messages:b:1 raids:b:1 locator_bar:b:1 water_source_conversion:b:1 max_entity_cramming:i:24 max_block_modifications:i:32768 limited_crafting:b:0 mob_explosion_drop_decay:b:1 random_tick_speed:i:3'
  .split(' ')
  .map((s): GameRule => {
    const [key, t, v] = s.split(':')
    return t === 'b' ? { key: `minecraft:${key}`, type: 'boolean', value: v === '1' } : { key: `minecraft:${key}`, type: 'integer', value: Number(v) }
  })

type Listener<A extends unknown[]> = (...args: A) => void

interface Fake {
  config: ServerConfig
  state: ServerState
  log: LogLine[]
  online: string[]
  props: Record<string, string>
  whitelist: string[]
  ops: string[]
  banned: string[]
  backups: BackupInfo[]
  addons: AddonInfo[]
}

const PROPS: Record<string, string> = {
  "accepts-transfers": "false",
  "allow-flight": "false",
  "broadcast-console-to-ops": "true",
  "broadcast-rcon-to-ops": "true",
  "bug-report-link": "",
  "chat-spam-threshold-seconds": "10",
  "command-spam-threshold-seconds": "10",
  "difficulty": "normal",
  "enable-code-of-conduct": "false",
  "enable-jmx-monitoring": "false",
  "enable-query": "false",
  "enable-rcon": "false",
  "enable-status": "true",
  "enforce-secure-profile": "true",
  "enforce-whitelist": "false",
  "entity-broadcast-range-percentage": "100",
  "force-gamemode": "false",
  "function-permission-level": "2",
  "gamemode": "survival",
  "generate-structures": "true",
  "generator-settings": "{}",
  "hardcore": "false",
  "hide-online-players": "false",
  "initial-disabled-packs": "",
  "initial-enabled-packs": "vanilla",
  "level-name": "world",
  "level-seed": "",
  "level-type": "minecraft:normal",
  "log-ips": "true",
  "max-chained-neighbor-updates": "1000000",
  "max-players": "10",
  "max-tick-time": "60000",
  "max-world-size": "29999984",
  "motd": "\u00a76\u00a7lSurvival SMP \u00a77\u00b7 \u00a7aseason 3\n\u00a7bCome build with us",
  "network-compression-threshold": "256",
  "online-mode": "true",
  "op-permission-level": "4",
  "pause-when-empty-seconds": "60",
  "player-idle-timeout": "0",
  "prevent-proxy-connections": "false",
  "query.port": "25565",
  "rate-limit": "0",
  "rcon.port": "25575",
  "region-file-compression": "deflate",
  "require-resource-pack": "false",
  "resource-pack": "",
  "resource-pack-id": "",
  "resource-pack-prompt": "",
  "resource-pack-sha1": "",
  "server-ip": "",
  "server-port": "25565",
  "simulation-distance": "10",
  "spawn-protection": "16",
  "status-heartbeat-interval": "0",
  "sync-chunk-writes": "true",
  "text-filtering-config": "",
  "text-filtering-version": "0",
  "use-native-transport": "true",
  "view-distance": "10",
  "white-list": "false"
}

export function installMockApi(): void {
  const updates = new Set<Listener<[ServerSummary]>>()
  const removals = new Set<Listener<[string]>>()
  const logs = new Set<Listener<[string, LogLine[]]>>()
  const data = new Set<Listener<[string, DataTopic]>>()
  const servers = new Map<string, Fake>()
  const statsListeners = new Set<Listener<[string, ResourceSample]>>()
  const stats = new Map<string, ResourceSample[]>()
  const rules = new Map<string, GameRule[]>()
  let appSettings: AppSettings = { openAtLogin: false, menuBarIcon: true, preventSleep: true }
  let linked = true
  let linking = false
  let n = 0

  const line = (text: string, level: LogLine['level'] = 'info'): LogLine => ({ n: ++n, time: Date.now(), text, level })
  const summary = (id: string): ServerSummary => {
    const s = servers.get(id)!
    return {
      config: { ...s.config },
      state: { ...s.state },
      folder: `/Users/you/Library/Application Support/Multisurf/servers/${id}`,
      players: { online: [...s.online], max: Number(s.props['max-players']) },
      motd: s.props.motd,
      iconVersion: null
    }
  }
  const emit = (id: string) => updates.forEach((cb) => cb(summary(id)))
  const changed = (id: string, topic: DataTopic) => data.forEach((cb) => cb(id, topic))
  const log = (id: string, text: string, level?: LogLine['level']) => {
    const l = line(text, level)
    servers.get(id)!.log.push(l)
    logs.forEach((cb) => cb(id, [l]))
  }
  const setState = (id: string, patch: Partial<ServerState>) => {
    const s = servers.get(id)!
    s.state = { ...s.state, ...patch }
    emit(id)
  }
  const config = (id: string, name: string, kind: ServerConfig['kind'], version: string, port: number): ServerConfig => ({
    id,
    name,
    kind,
    version,
    build: kind === 'paper' ? 262 : undefined,
    memoryMb: 2048,
    port,
    javaMajor: 25,
    jvmFlags: [],
    jarFile: 'server.jar',
    eulaAccepted: true,
    createdAt: new Date().toISOString(),
    installed: true,
    backup: { everyHours: 6, keep: 5 },
    startup: { autoStart: true, restartOnCrash: true, dailyRestart: '04:00', javaArgs: '' },
    upnp: false,
    tunnel: id === 'a1b2c3d4' ? { enabled: true, tunnelId: 't1', address: 'maple-river.joinmc.link' } : { enabled: false },
    protected: true
  })
  const hours = (h: number) => Date.now() - h * 3_600_000

  servers.set('a1b2c3d4', {
    config: config('a1b2c3d4', 'Survival SMP', 'paper', '26.3', 25565),
    state: { status: 'running', startedAt: Date.now() - 47 * 60_000 },
    online: ['Alex', 'Sam', 'riley_builds'],
    props: { ...PROPS },
    whitelist: ['Alex', 'Sam', 'riley_builds', 'maple_fox'],
    ops: ['Alex'],
    banned: ['griefer99'],
    backups: [
      { file: 'a--scheduled.zip', createdAt: hours(1.2), sizeBytes: 84_000_000, reason: 'scheduled' },
      { file: 'b--scheduled.zip', createdAt: hours(7.2), sizeBytes: 83_100_000, reason: 'scheduled' },
      { file: 'c--manual.zip', createdAt: hours(30), sizeBytes: 79_500_000, reason: 'manual' },
      { file: 'd--before-import.zip', createdAt: hours(200), sizeBytes: 12_000_000, reason: 'before-import' }
    ],
    addons: [
      { file: 'EssentialsX-2.21.jar', name: 'EssentialsX', version: '2.21.0', description: 'Homes, warps, kits and over 100 everyday commands.', enabled: true, sizeBytes: 3_400_000 },
      { file: 'LuckPerms-5.5.jar', name: 'LuckPerms', version: '5.5.2', description: 'A permissions plugin for Minecraft servers.', enabled: true, sizeBytes: 1_900_000 },
      { file: 'WorldEdit-7.3.jar.disabled', name: 'WorldEdit', version: '7.3.9', description: 'In-game map editor for building fast.', enabled: false, sizeBytes: 6_200_000 }
    ],
    log: [
      line('Starting Survival SMP on port 25565…', 'app'),
      line('[18:02:11 INFO]: Starting minecraft server version 26.3'),
      line('[18:02:12 INFO]: Preparing level "world"'),
      line('[18:02:19 INFO]: Done (7.912s)! For help, type "help"'),
      line('[18:04:02 INFO]: Alex joined the game'),
      line('[18:05:40 INFO]: <Alex> server is up, nice'),
      line('[18:06:12 INFO]: Sam joined the game'),
      line('[18:06:55 INFO]: Sam was slain by Zombie'),
      line('[18:07:02 INFO]: Alex has made the advancement [Stone Age]'),
      line("[18:07:13 WARN]: Can't keep up! Is the server overloaded? Running 2100ms or 42 ticks behind", 'warn'),
      line('[18:07:50 INFO]: riley_builds joined the game'),
      line('> list', 'command'),
      line('[18:08:01 INFO]: There are 3 of a max of 10 players online: Alex, Sam, riley_builds')
    ]
  })
  servers.set('b2c3d4e5', {
    config: config('b2c3d4e5', 'Creative build', 'vanilla', '26.2', 25566),
    state: {
      status: 'crashed',
      problem: {
        code: 'port-in-use',
        title: 'Port 25566 is already in use',
        detail: 'Another server or app on this Mac is using it. Friends will need the new address after the change.',
        fix: { label: 'Use port 25567', action: { type: 'change-port', port: 25567 } }
      }
    },
    online: [],
    props: { ...PROPS, gamemode: 'creative', 'server-port': '25566', motd: 'Creative build' },
    whitelist: [],
    ops: [],
    banned: [],
    backups: [],
    addons: [],
    log: [line('[17:40:02] [Server thread/ERROR]: **** FAILED TO BIND TO PORT!', 'error')]
  })
  servers.set('c3d4e5f6', {
    config: config('c3d4e5f6', 'Modded test', 'fabric', '26.3', 25567),
    state: { status: 'stopped' },
    online: [],
    props: { ...PROPS, 'server-port': '25567', motd: 'Modded test' },
    whitelist: [],
    ops: ['Alex'],
    banned: [],
    backups: [],
    addons: [],
    log: []
  })

  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

  async function boot(id: string) {
    setState(id, { status: 'starting', problem: undefined, startedAt: Date.now() })
    log(id, `Starting ${servers.get(id)!.config.name}…`, 'app')
    for (const text of ['Starting minecraft server version 26.3', 'Preparing level "world"', 'Preparing spawn area: 84%']) {
      await sleep(400)
      log(id, `[18:30:00 INFO]: ${text}`)
    }
    log(id, '[18:30:02 INFO]: Done (2.104s)! For help, type "help"')
    setState(id, { status: 'running' })
  }

  async function halt(id: string) {
    setState(id, { status: 'stopping' })
    log(id, '[18:40:00 INFO]: Saving worlds')
    await sleep(900)
    servers.get(id)!.online = []
    log(id, 'Server stopped.', 'app')
    setState(id, { status: 'stopped', startedAt: undefined })
  }

  const s = (id: string) => servers.get(id)!

  // Fake live graphs for running servers.
  setInterval(() => {
    for (const [id, f] of servers) {
      if (f.state.status !== 'running') continue
      const list = stats.get(id) ?? []
      const prev = list.at(-1)
      const sample: ResourceSample = {
        time: Date.now(),
        cpu: Math.max(4, Math.min(180, (prev?.cpu ?? 30) + (Math.random() - 0.5) * 25)),
        memoryMb: Math.max(900, Math.min(2300, (prev?.memoryMb ?? 1500) + (Math.random() - 0.45) * 80)),
        players: f.online.length
      }
      stats.set(id, [...list.slice(-199), sample])
      statsListeners.forEach((cb) => cb(id, sample))
    }
  }, 1500)

  // A small fake server folder for the Files page.
  const now = Date.now()
  const tree: Record<string, { size?: number; text?: string; modified?: number }> = {
    'server.properties': { text: '#Minecraft server properties\nmotd=\u00a76Survival SMP \u00a77\u00b7 season 3\nmax-players=10\npvp=true\ndifficulty=normal\nview-distance=10\nserver-port=25565\n' },
    'eula.txt': { text: 'eula=true\n' },
    'ops.json': { text: '[\n  {\n    "uuid": "00000000-0000-4000-8000-000000000001",\n    "name": "Alex",\n    "level": 4,\n    "bypassesPlayerLimit": false\n  }\n]\n' },
    'paper.jar': { size: 48_300_000 },
    'server-icon.png': { size: 6_400 },
    'logs/latest.log': { text: '[14:02:11] [Server thread/INFO]: Done (3.42s)! For help, type "help"\n[14:05:09] [Server thread/WARN]: Can\'t keep up!\n' },
    'logs/2026-11-26-1.log.gz': { size: 12_800, modified: now - 86_400_000 },
    'plugins/EssentialsX.jar': { size: 3_200_000 },
    'plugins/Essentials/config.yml': { text: '# EssentialsX config\nops-name-color: \'4\'\nnickname-prefix: \'~\'\nmax-nick-length: 15\nteleport-cooldown: 0\nhome-limit: 3 # per player\nspawn-on-join: false\n' },
    'world/level.dat': { size: 1_900 },
    'world/region/r.0.0.mca': { size: 8_400_000 },
    'config/paper-global.yml': { text: 'chunk-loading-basic:\n  autoconfig-send-distance: true\n  player-max-chunk-load-rate: 100.0\n' },
    '.server-maker/pending.json': { text: '{}' }
  }
  const listDir = (dir: string) => {
    const prefix = dir ? `${dir}/` : ''
    const seen = new Map<string, import('@shared/types').FileEntry>()
    for (const [path, f] of Object.entries(tree)) {
      if (!path.startsWith(prefix)) continue
      const rest = path.slice(prefix.length)
      const name = rest.split('/')[0]
      const folder = rest.includes('/')
      const full = prefix + name
      const prev = seen.get(full)
      if (prev && folder) {
        prev.items = (prev.items ?? 0) + (rest.split('/').length === 2 ? 1 : 0)
        continue
      }
      const ext = name.split('.').pop() ?? ''
      seen.set(full, {
        name,
        path: full,
        kind: folder ? 'folder' : 'file',
        size: folder ? 0 : (f.size ?? new Blob([f.text ?? '']).size),
        items: folder ? (rest.split('/').length === 2 ? 1 : 0) || 1 : undefined,
        modified: f.modified ?? now - Math.floor(Math.random() * 3) * 3_600_000,
        text: !folder && (f.text !== undefined),
        image: !folder && ['png', 'jpg'].includes(ext),
        hidden: name.startsWith('.')
      })
    }
    return [...seen.values()]
  }

  const api: Api = {
    listFiles: async (_id, dir) => listDir(dir),
    readTextFile: async (_id, path) => {
      const f = tree[path]
      if (f?.text === undefined) throw new Error('That file isn’t text. Open it with another app instead.')
      return { path, text: f.text, modified: f.modified ?? now, size: f.text.length }
    },
    writeTextFile: async (_id, path, text) => {
      tree[path] = { ...tree[path], text, modified: Date.now() }
      return tree[path].modified!
    },
    readImageFile: async () => window.api.brandIconUrl('paper'),
    createFile: async (_id, dir, name, kind) => {
      const path = dir ? `${dir}/${name}` : name
      tree[kind === 'folder' ? `${path}/.keep` : path] = kind === 'folder' ? { size: 0 } : { text: '' }
      return path
    },
    renameFile: async (_id, path, name) => {
      const parent = path.split('/').slice(0, -1).join('/')
      const next = parent ? `${parent}/${name}` : name
      for (const key of Object.keys(tree)) {
        if (key === path || key.startsWith(`${path}/`)) {
          tree[next + key.slice(path.length)] = tree[key]
          delete tree[key]
        }
      }
      return next
    },
    duplicateFile: async (_id, path) => {
      const copy = path.replace(/(\.[^./]+)?$/, ' copy$1')
      tree[copy] = { ...tree[path] }
      return copy
    },
    trashFiles: async (_id, paths) => {
      for (const key of Object.keys(tree)) if (paths.some((p) => key === p || key.startsWith(`${p}/`))) delete tree[key]
    },
    uploadFiles: async () => 0,
    exportFiles: async () => false,
    compressFiles: async (_id, paths) => {
      tree[`${paths[0]}.zip`] = { size: 1000 }
      return `${paths[0]}.zip`
    },
    extractZip: async (_id, path) => path.replace(/\.zip$/, ''),
    openFile: async () => {},
    revealFile: async () => {},
    filePath: async (_id, path) => `/Users/you/Library/Application Support/Multisurf/servers/demo/${path}`,
    listServers: async () => [...servers.keys()].map(summary),
    getSystemInfo: async () => ({ totalMemoryMb: 8192, recommendedMemoryMb: 2048, maxMemoryMb: 5120, lanAddress: '192.168.1.24' }),
    listVersions: async (kind) => {
      await sleep(250)
      const ids = kind === 'paper' ? ['26.3', '26.2', '26.1.2', '1.21.11', '1.21.10', '1.20.6'] : ['26.3', '26.2', '26.1.2', '26.1.1', '1.21.11', '1.21.10', '1.20.6']
      return ids.map((id, i) => ({ id, latest: i === 0 }))
    },
    createServer: async (input) => {
      const id = Math.random().toString(16).slice(2, 10)
      servers.set(id, {
        config: { ...config(id, input.name, input.kind, input.version, 25568), memoryMb: input.memoryMb, installed: false },
        state: { status: 'installing' },
        online: [],
        props: { 'server-port': '25568', motd: input.name, 'max-players': '10' },
        whitelist: [],
        ops: [],
        banned: [],
        backups: [],
        addons: [],
        log: []
      })
      void (async () => {
        const total = 56_000_000
        for (let r = 0; r <= total; r += total / 16) {
          setState(id, { install: { step: 'java', label: 'Downloading Java 25', received: r, total } })
          await sleep(110)
        }
        s(id).config.installed = true
        log(id, 'Server is ready.', 'app')
        setState(id, { status: 'stopped', install: undefined })
        if (input.startWhenReady) await boot(id)
      })()
      return summary(id)
    },
    startServer: (id) => boot(id),
    stopServer: (id) => halt(id),
    restartServer: async (id) => {
      await halt(id)
      await boot(id)
    },
    cancelInstall: async (id) => {
      log(id, 'Setup stopped.', 'app')
      setState(id, {
        status: 'stopped',
        install: undefined,
        problem: { code: 'install-failed', title: 'Setup was stopped', detail: 'Nothing was installed yet.', fix: { label: 'Set up again', action: { type: 'retry-install' } } }
      })
    },
    sendCommand: async (id, command) => {
      log(id, `> ${command}`, 'command')
      log(id, command === 'list' ? '[18:31:00 INFO]: There are 0 of a max of 10 players online:' : '[18:31:00 INFO]: Unknown or incomplete command.')
    },
    getLog: async (id) => s(id).log,
    applyFix: async (id, action) => {
      if (action.type === 'change-port') s(id).config.port = action.port
      setState(id, { status: 'stopped', problem: undefined })
    },
    showFolder: async () => {},
    setProtected: async (id, value) => {
      s(id).config.protected = value
      emit(id)
    },
    deleteServer: async (id) => {
      if (s(id).config.protected) throw new Error('Turn off deletion protection first.')
      servers.delete(id)
      removals.forEach((cb) => cb(id))
    },

    getSettings: async (id) => ({
      name: s(id).config.name,
      memoryMb: s(id).config.memoryMb,
      maxMemoryMb: 5120,
      properties: { ...s(id).props },
      pending: [],
      liveKeys: s(id).state.status === 'running' ? ['difficulty', 'gamemode', 'max-players', 'motd', 'view-distance', 'simulation-distance', 'allow-flight', 'white-list'] : [],
      complete: Object.keys(s(id).props).length >= 20,
      startup: { ...s(id).config.startup }
    }),
    saveSettings: async (id, patch) => {
      if (patch.name) s(id).config.name = patch.name
      if (patch.memoryMb) s(id).config.memoryMb = patch.memoryMb
      if (patch.startup) s(id).config.startup = patch.startup
      Object.assign(s(id).props, patch.properties)
      emit(id)
      changed(id, 'settings')
      return { restartNeeded: false, appliedLive: Object.keys(patch.properties ?? {}) }
    },
    getGameRules: async (id) => {
      const running = s(id).state.status === 'running'
      if (!rules.has(id) && s(id).config.installed) rules.set(id, RULES.map((r) => ({ ...r })))
      return { rules: rules.get(id) ?? [], live: running, pending: {}, supported: s(id).config.installed ? true : null }
    },
    setGameRule: async (id, key, value) => {
      rules.set(id, (rules.get(id) ?? []).map((r) => (r.key === key ? { ...r, value } : r)))
      changed(id, 'gamerules')
    },
    changeVersion: async (id, version) => {
      await sleep(1200)
      s(id).config.version = version
      emit(id)
    },
    quickAction: async (id, action) => {
      if (action.type === 'announce') log(id, `Announced: ${action.message}`, 'app')
      if (action.type === 'save') log(id, 'World saved.', 'app')
    },
    getStats: async (id) => stats.get(id) ?? [],
    getNetwork: async (id) => ({
      lanAddress: '192.168.1.24',
      port: s(id).config.port,
      gateway: '192.168.1.1',
      router: { found: true, name: 'Home router', externalIp: '203.0.113.42' },
      cgnat: false,
      upnpEnabled: s(id).config.upnp,
      upnpMapped: s(id).config.upnp && s(id).state.status === 'running'
    }),
    setUpnp: async (id, enabled) => {
      s(id).config.upnp = enabled
      emit(id)
      changed(id, 'network')
    },
    checkReachability: async (id) => {
      await sleep(1200)
      return s(id).config.upnp
        ? { reachable: true, address: '203.0.113.42', detail: 'Friends anywhere can join with this address.' }
        : { reachable: false, address: '203.0.113.42', detail: 'The server can’t be reached from the internet yet. Turn on automatic setup, or forward the port on your router.' }
    },
    openRouterPage: async () => {},
    getTunnel: async (id) => ({
      agentInstalled: true,
      linked: linked,
      linkUrl: linking ? 'https://playit.gg/claim/abc123def0' : null,
      agentRunning: s(id).state.status === 'running' && s(id).config.tunnel.enabled,
      busy: null,
      error: null,
      enabled: s(id).config.tunnel.enabled,
      address: s(id).config.tunnel.address ?? null
    }),
    linkTunnel: async () => {},
    cancelTunnelLink: async () => {
      linking = false
      servers.forEach((_f, sid) => changed(sid, 'network'))
    },
    unlinkTunnel: async () => {
      linked = false
      servers.forEach((f, sid) => {
        f.config.tunnel = { enabled: false }
        emit(sid)
      })
    },
    setTunnelEnabled: async (id, enabled) => {
      s(id).config.tunnel = { ...s(id).config.tunnel, enabled }
      emit(id)
      changed(id, 'network')
      if (enabled && !linked) {
        linking = true
        changed(id, 'network')
        await sleep(2500)
        linking = false
        linked = true
        s(id).config.tunnel = { enabled: true, tunnelId: 't2', address: 'quiet-harbor.joinmc.link' }
        emit(id)
        changed(id, 'network')
      } else if (enabled && !s(id).config.tunnel.address) {
        s(id).config.tunnel = { enabled: true, tunnelId: 't3', address: 'amber-field.joinmc.link' }
        emit(id)
        changed(id, 'network')
      }
    },
    searchModrinth: async (_id, query) => {
      await sleep(250)
      const all = [
        ['EssentialsX', 'The essential plugin suite: homes, warps, kits and more.', 'EssentialsTeam', 24_100_000],
        ['LuckPerms', 'A permissions plugin for Minecraft servers.', 'Luck', 18_400_000],
        ['Simple Voice Chat', 'Proximity voice chat for your server.', 'henkelmax', 78_000_000],
        ['Chunky', 'Pre-generates chunks quickly and safely.', 'pop4959', 9_800_000],
        ['ViaVersion', 'Lets newer clients join older servers.', 'ViaVersion', 31_200_000],
        ['CoreProtect', 'Logs block changes so you can roll back griefing.', 'Intelli', 6_900_000]
      ].filter(([t]) => !query || String(t).toLowerCase().includes(query.toLowerCase()))
      return {
        total: all.length,
        hits: all.map(([title, description, author, downloads], i) => ({
          id: `proj${i}xyz`,
          slug: String(title).toLowerCase().replace(/ /g, '-'),
          title: String(title),
          description: String(description),
          author: String(author),
          downloads: Number(downloads),
          iconUrl: null,
          installed: i === 1
        }))
      }
    },
    installModrinth: async () => {
      await sleep(900)
      return ['Plugin']
    },
    addonProviders: async () => ['modrinth', 'hangar', 'spigot', 'curseforge'],
    searchAddons: (id, _provider, query, offset) => api.searchModrinth(id, query, offset),
    installAddon: async () => {
      await sleep(900)
      return ['Plugin']
    },
    addonProject: async (_id, provider, projectId) => ({
      provider,
      id: projectId,
      title: 'EssentialsX',
      author: 'EssentialsTeam',
      description: 'The essential plugin suite.',
      body: '## Features\n\nHomes, warps, kits and more.',
      iconUrl: null,
      downloads: 24_100_000,
      categories: ['admin tools'],
      gameVersions: ['1.20.6', '1.21.4'],
      loaders: ['paper'],
      gallery: [],
      links: [],
      recentVersions: [],
      pageUrl: 'https://modrinth.com'
    }),
    getAppSettings: async () => appSettings,
    getAppInfo: async () => ({ version: '0.1.0', electron: '45.0.0', arch: 'arm64', dataDir: '/Users/you/Library/Application Support/Multisurf' }),
    showDataFolder: async () => {},
    setAppSettings: async (patch) => (appSettings = { ...appSettings, ...patch }),
    brandIconUrl: (kind) => bundledBrand(kind) ?? `/brand/${kind}`,
    skinUrl: (player) => `/skin/${encodeURIComponent(player)}`,
    chooseServerIcon: async () => false,
    setServerIcon: async () => {},
    removeServerIcon: async () => {},

    getPlayers: async (id) => {
      const f = s(id)
      const entry = (name: string) => ({ name, uuid: name })
      return {
        online: f.online,
        max: Number(f.props['max-players']),
        whitelistEnabled: f.props['white-list'] === 'true',
        whitelist: f.whitelist.map(entry),
        ops: f.ops.map(entry),
        banned: f.banned.map((name) => ({ ...entry(name), detail: 'Breaking houses' })),
        live: f.state.status === 'running'
      }
    },
    playerAction: async (id, action) => {
      const f = s(id)
      if (action.type === 'whitelist') f.props['white-list'] = String(action.enabled)
      else {
        if (action.name.toLowerCase() === 'nobody') throw new Error(`No Minecraft account is called “${action.name}”.`)
        const add = (list: string[]) => (list.includes(action.name) ? list : [...list, action.name])
        const del = (list: string[]) => list.filter((x) => x !== action.name)
        if (action.type === 'allow') f.whitelist = add(f.whitelist)
        if (action.type === 'disallow') f.whitelist = del(f.whitelist)
        if (action.type === 'op') f.ops = add(f.ops)
        if (action.type === 'deop') f.ops = del(f.ops)
        if (action.type === 'ban') f.banned = add(f.banned)
        if (action.type === 'unban') f.banned = del(f.banned)
        if (action.type === 'kick' || action.type === 'ban') f.online = del(f.online)
      }
      emit(id)
      changed(id, 'players')
    },

    getWorld: async (id) => ({
      levelName: 'world',
      exists: s(id).config.installed && s(id).backups.length > 0,
      sizeBytes: 84_200_000,
      lastSaved: Date.now() - 4 * 60_000,
      seed: '',
      levelType: 'minecraft:normal'
    }),
    exportWorld: async () => {
      await sleep(800)
      return true
    },
    importWorld: async () => {
      await sleep(800)
      return true
    },
    resetWorld: async () => {},

    listBackups: async (id) => s(id).backups,
    createBackup: async (id) => {
      await sleep(900)
      s(id).backups.unshift({ file: `${Date.now()}--manual.zip`, createdAt: Date.now(), sizeBytes: 84_500_000, reason: 'manual' })
      changed(id, 'backups')
    },
    restoreBackup: async () => {
      await sleep(800)
    },
    deleteBackup: async (id, file) => {
      s(id).backups = s(id).backups.filter((b) => b.file !== file)
      changed(id, 'backups')
    },
    showBackup: async () => {},
    setBackupSchedule: async (id, schedule) => {
      s(id).config.backup = schedule
      emit(id)
    },

    listAddons: async (id) => s(id).addons,
    addAddons: async () => 0,
    setAddonEnabled: async (id, file, enabled) => {
      s(id).addons = s(id).addons.map((a) => (a.file === file ? { ...a, enabled } : a))
      changed(id, 'addons')
    },
    removeAddon: async (id, file) => {
      s(id).addons = s(id).addons.filter((a) => a.file !== file)
      changed(id, 'addons')
    },
    showAddonsFolder: async () => {},

    copyText: (text) => navigator.clipboard.writeText(text).catch(() => {}),
    openExternal: async (url) => void window.open(url, '_blank'),
    pathForFile: (file) => file.name,

    onServerUpdate: (cb) => (updates.add(cb), () => updates.delete(cb)),
    onServerRemoved: (cb) => (removals.add(cb), () => removals.delete(cb)),
    onLog: (cb) => (logs.add(cb), () => logs.delete(cb)),
    onDataChanged: (cb) => (data.add(cb), () => data.delete(cb)),
    onStats: (cb) => (statsListeners.add(cb), () => statsListeners.delete(cb)),
    onFullScreenChange: () => () => {},
    applyAppearance: async ({ zoom }) => {
      ;(document.body.style as CSSStyleDeclaration & { zoom: string }).zoom = String(zoom)
    },
    onMenuCommand: (cb: (c: AppCommand) => void) => {
      // Stand in for the menu bar's shortcuts in a browser.
      const keys: Record<string, AppCommand> = { '1': 'nav:overview', '2': 'nav:console', '3': 'nav:players', '4': 'nav:world', '5': 'nav:addons', '6': 'nav:backups', '7': 'nav:network', ',': 'nav:settings', n: 'new-server', '.': 'app-settings' }
      const onKey = (e: KeyboardEvent) => {
        if (e.metaKey && e.ctrlKey && e.key === 's') {
          e.preventDefault()
          return cb('toggle-sidebar')
        }
        if (!(e.metaKey || e.ctrlKey) || !keys[e.key]) return
        e.preventDefault()
        cb(keys[e.key])
      }
      window.addEventListener('keydown', onKey)
      return () => window.removeEventListener('keydown', onKey)
    }
  }

  ;(window as unknown as { api: Api }).api = api
}
