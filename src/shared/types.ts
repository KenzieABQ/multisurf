// Types shared by the main process, the preload bridge and the interface.

export type ServerKind = 'vanilla' | 'paper' | 'purpur' | 'folia' | 'spigot' | 'fabric' | 'quilt' | 'forge' | 'neoforge'

/** Server types that run Bukkit/Paper plugins from a plugins folder. */
export const PLUGIN_KINDS: readonly ServerKind[] = ['paper', 'purpur', 'folia', 'spigot']
/** Server types that run mods from a mods folder. */
export const MOD_KINDS: readonly ServerKind[] = ['fabric', 'quilt', 'forge', 'neoforge']
export const ALL_KINDS: readonly ServerKind[] = ['vanilla', ...PLUGIN_KINDS, ...MOD_KINDS]
export const isPluginKind = (kind: ServerKind): boolean => PLUGIN_KINDS.includes(kind)
export const isModKind = (kind: ServerKind): boolean => MOD_KINDS.includes(kind)

/** Where add-ons come from. */
export type AddonProvider = 'modrinth' | 'curseforge' | 'hangar' | 'spigot'

export type ServerStatus = 'installing' | 'stopped' | 'starting' | 'running' | 'stopping' | 'crashed'

export type Section = 'overview' | 'console' | 'players' | 'settings' | 'world' | 'addons' | 'backups' | 'network' | 'files'

export interface BackupSchedule {
  /** 0 turns automatic backups off. */
  everyHours: 0 | 1 | 6 | 12 | 24
  /** How many automatic backups to keep. Manual ones are never deleted automatically. */
  keep: number
}

export interface StartupOptions {
  /** Start this server when the app opens. */
  autoStart: boolean
  /** Start again after a crash, up to three times in ten minutes. */
  restartOnCrash: boolean
  /** Daily restart time as "HH:MM", or null. */
  dailyRestart: string | null
  /** Extra Java arguments, such as -XX flags. */
  javaArgs: string
}

export interface ServerConfig {
  id: string
  name: string
  kind: ServerKind
  version: string
  /** Paper build number. */
  build?: number
  /** Fabric loader version. */
  loaderVersion?: string
  memoryMb: number
  port: number
  javaMajor: number
  /** Extra JVM flags, such as Paper's recommended ones. */
  jvmFlags: string[]
  /** Jar file name inside the server folder. */
  jarFile: string
  /** Forge and NeoForge start from an arguments file their installer writes, instead of a jar. */
  argsFile?: string
  /** Deleting needs this switched off first. */
  protected: boolean
  eulaAccepted: boolean
  createdAt: string
  /** False until the first install finishes. */
  installed: boolean
  backup: BackupSchedule
  startup: StartupOptions
  /** Ask the router to forward the port while the server runs. */
  upnp: boolean
  tunnel: TunnelConfig
}

/** A playit.gg tunnel: a public address that works without changing router settings. */
export interface TunnelConfig {
  enabled: boolean
  tunnelId?: string
  /** The address friends type, such as "maple-river.joinmc.link". */
  address?: string
}

export interface TunnelStatus {
  agentInstalled: boolean
  /** A playit.gg account has approved this Mac's agent. */
  linked: boolean
  /** While waiting for approval: the playit.gg page to approve it on. */
  linkUrl: string | null
  agentRunning: boolean
  /** A step in progress, such as "Downloading playit". */
  busy: string | null
  error: string | null
  enabled: boolean
  address: string | null
}

export type FixAction =
  | { type: 'change-port'; port: number }
  | { type: 'reinstall-java' }
  | { type: 'set-memory'; memoryMb: number }
  | { type: 'accept-eula' }
  | { type: 'retry-install' }
  | { type: 'open-console' }

export interface Problem {
  code: 'port-in-use' | 'wrong-java' | 'out-of-memory' | 'not-enough-memory' | 'eula' | 'install-failed' | 'crash'
  title: string
  detail: string
  fix?: { label: string; action: FixAction }
}

export interface InstallProgress {
  step: 'java' | 'server' | 'files'
  label: string
  received: number
  total: number
}

export interface ServerState {
  status: ServerStatus
  startedAt?: number
  /** Running from an earlier app session, so the console isn't attached. */
  detached?: boolean
  problem?: Problem
  install?: InstallProgress
  /** A long task, such as a backup, that the interface should show. */
  task?: string
  /** Connected to the server's management API, so changes apply without a restart. */
  live?: boolean
}

export interface ServerSummary {
  config: ServerConfig
  state: ServerState
  folder: string
  players: { online: string[]; max: number }
  motd: string
  /** Changes whenever server-icon.png changes. Null when there is no icon. */
  iconVersion: number | null
}

export type LogLevel = 'info' | 'warn' | 'error' | 'command' | 'app'

export interface LogLine {
  n: number
  time: number
  text: string
  level: LogLevel
  /** The paired Mac this came from, for what someone did remotely ("Sam’s MacBook stopped the server"). */
  by?: string
}

export interface VersionOption {
  id: string
  latest: boolean
  /** Snapshots and pre-releases are only shown when asked for. */
  snapshot?: boolean
}

export interface CreateServerInput {
  name: string
  kind: ServerKind
  version: string
  memoryMb: number
  eulaAccepted: boolean
  startWhenReady: boolean
}

export interface SystemInfo {
  totalMemoryMb: number
  recommendedMemoryMb: number
  maxMemoryMb: number
  lanAddress: string | null
}

// ------------------------------------------------------------------ settings

export interface SettingsData {
  name: string
  memoryMb: number
  maxMemoryMb: number
  /** The file's values with changes waiting for a restart already applied. */
  properties: Record<string, string>
  /** Keys changed while running that take effect on the next start. */
  pending: string[]
  /** Keys a running server can change without a restart. */
  liveKeys: string[]
  /** True once the server has written its full settings file, after the first start. */
  complete: boolean
  startup: StartupOptions
}

export interface SettingsPatch {
  name?: string
  memoryMb?: number
  properties?: Record<string, string>
  startup?: StartupOptions
}

export interface SaveResult {
  /** Changes that wait for the next start. */
  restartNeeded: boolean
  /** Keys applied to the running server right away. */
  appliedLive: string[]
}

export interface GameRule {
  key: string
  type: 'boolean' | 'integer'
  value: boolean | number
}

export interface GameRulesData {
  rules: GameRule[]
  /** Read from the running server just now, rather than remembered from last time. */
  live: boolean
  /** Changes made while stopped, applied when the server next starts. */
  pending: Record<string, boolean | number>
  /** False for versions without the management API (before 1.21.9). Null until the server has run once. */
  supported: boolean | null
}

export type QuickAction =
  | { type: 'save' }
  | { type: 'announce'; message: string }
  | { type: 'time'; value: 'day' | 'night' }
  | { type: 'weather'; value: 'clear' | 'rain' }

export interface ResourceSample {
  time: number
  /** Percent of one CPU core, so it can go above 100. */
  cpu: number
  memoryMb: number
  players: number
}

// ------------------------------------------------------------------- network

export interface NetworkInfo {
  lanAddress: string | null
  port: number
  gateway: string | null
  router: { found: boolean; name?: string; externalIp?: string }
  /** The router's internet address is itself private, so port forwarding can't work. */
  cgnat: boolean
  upnpEnabled: boolean
  upnpMapped: boolean
  upnpError?: string
}

export interface ReachabilityResult {
  reachable: boolean
  address: string
  detail: string
}

// ------------------------------------------------------------------ modrinth

export interface ModrinthHit {
  id: string
  slug: string
  title: string
  description: string
  iconUrl: string | null
  downloads: number
  author: string
  installed: boolean
  /** Which catalog it's from (Modrinth when missing). */
  provider?: AddonProvider
  /** Its page on the provider's website. */
  pageUrl?: string
  /** Can't be installed from the app (the author hosts it elsewhere, or it's paid): open its page instead. */
  external?: boolean
}

/** A project's page in the add-on browser: the same for every provider. */
export interface AddonProject {
  provider: AddonProvider
  id: string
  title: string
  author: string
  description: string
  /** Markdown or HTML. */
  body: string
  iconUrl: string | null
  downloads: number
  followers?: number
  updated?: string
  published?: string
  categories: string[]
  gameVersions: string[]
  loaders: string[]
  gallery: { url: string; title?: string; featured?: boolean }[]
  links: { label: string; url: string }[]
  recentVersions: { id: string; name: string; type?: string; loaders: string[]; gameVersions: string[]; date: string }[]
  license?: string
  pageUrl: string
  /** Extra facts for the side panel, like whether the client needs it. */
  facts?: { label: string; value: string }[]
}

export const PROVIDER_LABEL: Record<AddonProvider, string> = { modrinth: 'Modrinth', curseforge: 'CurseForge', hangar: 'Hangar', spigot: 'SpigotMC' }

export interface ModrinthPage {
  hits: ModrinthHit[]
  total: number
}

export interface AppSettings {
  openAtLogin: boolean
  menuBarIcon: boolean
  preventSleep: boolean
}

// --------------------------------------------------------------------- files

export interface FileEntry {
  name: string
  /** Relative to the server folder, with forward slashes. */
  path: string
  kind: 'file' | 'folder'
  /** Bytes, for files. */
  size: number
  /** How many things a folder holds. */
  items?: number
  modified: number
  /** The built-in editor can open it. */
  text: boolean
  image: boolean
  hidden: boolean
}

export interface TextFile {
  path: string
  text: string
  /** When it last changed on disk, to catch edits made elsewhere before saving. */
  modified: number
  size: number
}

export interface AppInfo {
  version: string
  electron: string
  /** "arm64" on Apple silicon. */
  arch: string
  /** Where servers, backups and downloads are kept. */
  dataDir: string
}

// ------------------------------------------------------------------- players

export interface PlayerEntry {
  name: string
  uuid: string
  /** Extra text, such as a ban reason. */
  detail?: string
}

export interface PlayersData {
  online: string[]
  max: number
  whitelistEnabled: boolean
  whitelist: PlayerEntry[]
  ops: PlayerEntry[]
  banned: PlayerEntry[]
  /** Commands go through the console while running; otherwise files are edited directly. */
  live: boolean
}

export type PlayerAction =
  | { type: 'allow' | 'disallow' | 'op' | 'deop' | 'ban' | 'unban' | 'kick'; name: string }
  | { type: 'whitelist'; enabled: boolean }

// --------------------------------------------------------------------- world

export interface WorldInfo {
  levelName: string
  exists: boolean
  sizeBytes: number
  lastSaved: number | null
  seed: string
  levelType: string
}

export interface NewWorldOptions {
  seed: string
  levelType: string
}

export type BackupReason = 'manual' | 'scheduled' | 'before-import' | 'before-reset' | 'before-restore' | 'before-update' | 'before-delete'

export interface BackupInfo {
  file: string
  createdAt: number
  sizeBytes: number
  reason: BackupReason
}

// ------------------------------------------------------------------- add-ons

export interface AddonInfo {
  file: string
  name: string
  version?: string
  description?: string
  authors?: string
  enabled: boolean
  sizeBytes: number
}

// ------------------------------------------------------------------- native

export interface ConfirmOptions {
  message: string
  detail?: string
  confirmLabel: string
  destructive?: boolean
}

export type MenuItemSpec = { id: string; label: string; enabled?: boolean } | { type: 'separator' }

export type AppCommand = 'new-server' | 'start' | 'stop' | 'restart' | 'show-folder' | 'app-settings' | 'toggle-sidebar' | 'find' | `nav:${Section}` | `select:${string}`

export type DataTopic = 'players' | 'world' | 'backups' | 'addons' | 'settings' | 'gamerules' | 'network'

export interface Api {
  listServers(): Promise<ServerSummary[]>
  getSystemInfo(): Promise<SystemInfo>
  /** Releases, plus snapshots (marked) where the server type has them. */
  listVersions(kind: ServerKind): Promise<VersionOption[]>
  createServer(input: CreateServerInput): Promise<ServerSummary>
  startServer(id: string): Promise<void>
  stopServer(id: string): Promise<void>
  restartServer(id: string): Promise<void>
  /** Stops a server’s setup while it downloads or installs. */
  cancelInstall(id: string): Promise<void>
  sendCommand(id: string, command: string): Promise<void>
  getLog(id: string): Promise<LogLine[]>
  applyFix(id: string, action: FixAction): Promise<void>
  showFolder(id: string): Promise<void>
  /** Moves the server to the Trash, after a last backup unless told not to. Refused while protected. */
  deleteServer(id: string, options: { keepBackup: boolean }): Promise<void>
  setProtected(id: string, value: boolean): Promise<void>

  getSettings(id: string): Promise<SettingsData>
  saveSettings(id: string, patch: SettingsPatch): Promise<SaveResult>
  getGameRules(id: string): Promise<GameRulesData>
  setGameRule(id: string, key: string, value: boolean | number): Promise<void>
  changeVersion(id: string, version: string): Promise<void>
  chooseServerIcon(id: string): Promise<boolean>
  setServerIcon(id: string, path: string): Promise<void>
  removeServerIcon(id: string): Promise<void>

  getPlayers(id: string): Promise<PlayersData>
  playerAction(id: string, action: PlayerAction): Promise<void>

  getWorld(id: string): Promise<WorldInfo>
  exportWorld(id: string): Promise<boolean>
  /** Opens a picker when no path is given. */
  importWorld(id: string, path?: string): Promise<boolean>
  resetWorld(id: string, options: NewWorldOptions): Promise<void>

  listBackups(id: string): Promise<BackupInfo[]>
  createBackup(id: string): Promise<void>
  restoreBackup(id: string, file: string): Promise<void>
  deleteBackup(id: string, file: string): Promise<void>
  showBackup(id: string, file: string): Promise<void>
  setBackupSchedule(id: string, schedule: BackupSchedule): Promise<void>

  listAddons(id: string): Promise<AddonInfo[]>
  /** Opens a picker when no paths are given. Returns how many were added. */
  addAddons(id: string, paths?: string[]): Promise<number>
  setAddonEnabled(id: string, file: string, enabled: boolean): Promise<void>
  removeAddon(id: string, file: string): Promise<void>
  showAddonsFolder(id: string): Promise<void>

  /** Files inside a server's folder. Paths are relative to it; "" is the folder itself. */
  listFiles(id: string, dir: string): Promise<FileEntry[]>
  readTextFile(id: string, path: string): Promise<TextFile>
  /** Returns the new modified time. With `expected`, refuses if the file changed on disk meanwhile. */
  writeTextFile(id: string, path: string, text: string, expected?: number): Promise<number>
  /** A data URL, for previews. */
  readImageFile(id: string, path: string): Promise<string>
  createFile(id: string, dir: string, name: string, kind: 'file' | 'folder'): Promise<string>
  renameFile(id: string, path: string, name: string): Promise<string>
  duplicateFile(id: string, path: string): Promise<string>
  trashFiles(id: string, paths: string[]): Promise<void>
  /** Copies files in from elsewhere; opens a picker when no paths are given. Returns how many. */
  uploadFiles(id: string, dir: string, sources?: string[]): Promise<number>
  /** Saves copies to a folder the user picks. */
  exportFiles(id: string, paths: string[]): Promise<boolean>
  compressFiles(id: string, paths: string[]): Promise<string>
  extractZip(id: string, path: string): Promise<string>
  /** Opens with the default app for that kind of file. */
  openFile(id: string, path: string): Promise<void>
  revealFile(id: string, path: string): Promise<void>
  /** The full path on this Mac, for copying. */
  filePath(id: string, path: string): Promise<string>

  quickAction(id: string, action: QuickAction): Promise<void>
  getStats(id: string): Promise<ResourceSample[]>

  getNetwork(id: string): Promise<NetworkInfo>
  setUpnp(id: string, enabled: boolean): Promise<void>
  /** Checks the direct address, or the playit.gg address with via "tunnel". */
  checkReachability(id: string, via?: 'direct' | 'tunnel'): Promise<ReachabilityResult>
  openRouterPage(id: string): Promise<void>

  getTunnel(id: string): Promise<TunnelStatus>
  /** Starts linking a playit.gg account and opens its approval page. */
  linkTunnel(): Promise<void>
  cancelTunnelLink(): Promise<void>
  unlinkTunnel(): Promise<void>
  setTunnelEnabled(id: string, enabled: boolean): Promise<void>

  searchModrinth(id: string, query: string, offset: number): Promise<ModrinthPage>
  installModrinth(id: string, projectId: string): Promise<string[]>
  /** The catalogs that have add-ons for this server type. */
  addonProviders(id: string): Promise<AddonProvider[]>
  searchAddons(id: string, provider: AddonProvider, query: string, offset: number): Promise<ModrinthPage>
  installAddon(id: string, provider: AddonProvider, projectId: string): Promise<string[]>
  addonProject(id: string, provider: AddonProvider, projectId: string): Promise<AddonProject>

  getAppInfo(): Promise<AppInfo>
  showDataFolder(): Promise<void>
  getAppSettings(): Promise<AppSettings>
  setAppSettings(patch: Partial<AppSettings>): Promise<AppSettings>
  /** Where the interface loads the official icon for a server type. */
  brandIconUrl(kind: ServerKind | 'playit' | 'modrinth' | 'snapshot' | 'curseforge' | 'hangar'): string
  /** A player's skin texture, from Mojang, by name or account ID. */
  skinUrl(player: string): string

  copyText(text: string): Promise<void>
  openExternal(url: string): Promise<void>
  pathForFile(file: File): string

  onServerUpdate(cb: (server: ServerSummary) => void): () => void
  onServerRemoved(cb: (id: string) => void): () => void
  onLog(cb: (id: string, lines: LogLine[]) => void): () => void
  onDataChanged(cb: (id: string, topic: DataTopic) => void): () => void
  onMenuCommand(cb: (command: AppCommand) => void): () => void
  onStats(cb: (id: string, sample: ResourceSample) => void): () => void
  /** Matches native menus, dialogs and the window background, and sets the interface size. */
  applyAppearance(prefs: { theme: 'system' | 'light' | 'dark'; zoom: number }): Promise<void>
  /** Full screen hides the traffic lights, so the title bar can use that space. */
  onFullScreenChange(cb: (fullScreen: boolean) => void): () => void
}
