import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { promisify } from 'node:util'
import type {
  CreateServerInput,
  DataTopic,
  FixAction,
  InstallProgress,
  LogLevel,
  LogLine,
  QuickAction,
  ResourceSample,
  ServerConfig,
  ServerKind,
  ServerState,
  ServerStatus,
  ServerSummary,
  StartupOptions
} from '@shared/types'
import { isModKind, isPluginKind } from '@shared/types'
import { exists, mtimeOf } from './files'
import { downloadFile } from './http'
import type { JavaManager } from './java'
import { diagnose, isReadyLine, levelOf, portInUse, stripAnsi } from './log-parse'
import { ManagementClient, newSecret } from './mgmt'
import { Properties } from './properties'
import { ServerKits, type Kit } from './server-kits'
import { cacheDirs, prefetchPaperclip } from './paperclip'
import { javaTrustArgs } from './trust'
import { resolveServerDownload, type ServerDownload } from './versions'

const runFile = promisify(execFile)

const DEFAULT_PORT = 25565
const LOG_LIMIT = 1000
const PID_FILE = '.server-maker.pid'
export const ICON_FILE = 'server-icon.png'
/** How long a server gets to save and exit after `stop` before we escalate. */
const STOP_GRACE_MS = 60_000
const TERM_GRACE_MS = 30_000

const PENDING_FILE = join('.server-maker', 'pending.json')
const STATS_EVERY_MS = 3000
const STATS_KEEP = 200
export const DEFAULT_STARTUP: StartupOptions = { autoStart: false, restartOnCrash: false, dailyRestart: null, javaArgs: '' }

/** Settings and game rules changed while a server couldn't take them; applied at its next start. */
export interface Pending {
  properties: Record<string, string>
  gamerules: Record<string, boolean | number>
}

const JOINED = /\]: ([A-Za-z0-9_]{2,16}) joined the game$/
const LEFT = /\]: ([A-Za-z0-9_]{2,16}) left the game$/

interface Entry {
  config: ServerConfig
  state: ServerState
  child?: ChildProcess
  /** PID of a server left running by an earlier app session. */
  detachedPid?: number
  detachedWatch?: NodeJS.Timeout
  stopRequested: boolean
  restartAfterStop: boolean
  killTimers: NodeJS.Timeout[]
  log: LogLine[]
  logCounter: number
  pendingLog: LogLine[]
  flushTimer?: NodeJS.Timeout
  exitWaiters: (() => void)[]
  online: Set<string>
  maxPlayers: number
  /** Set while the server is being set up, so it can be stopped. */
  setup?: AbortController
  motd: string
  iconVersion: number | null
  mgmt?: ManagementClient
  stats: ResourceSample[]
  statsTimer?: NodeJS.Timeout
  crashTimes: number[]
  lastDailyRestart?: string
}

export interface ManagerOptions {
  /** App data folder. Servers live in `<root>/servers/<id>`. */
  root: string
  java: JavaManager
  maxMemoryMb: number
  /** Moves a folder somewhere recoverable, such as the Trash. */
  trash: (path: string) => Promise<void>
  /** First port to try for new servers. Tests use a different range from real servers. */
  firstPort?: number
}

export interface ManagerEvents {
  update: [ServerSummary]
  removed: [string]
  log: [string, LogLine[]]
  /** Something shown on a page changed, such as the ban list or the backups. */
  data: [string, DataTopic]
  stats: [string, ResourceSample]
}

const PRODUCT: Record<ServerKind, string> = {
  vanilla: 'Minecraft',
  paper: 'Paper',
  purpur: 'Purpur',
  folia: 'Folia',
  spigot: 'Spigot',
  fabric: 'Fabric',
  quilt: 'Quilt',
  forge: 'Forge',
  neoforge: 'NeoForge'
}

export class ServerManager extends EventEmitter<ManagerEvents> {
  private entries = new Map<string, Entry>()
  private saving: Promise<void> = Promise.resolve()

  /** Saved server files, so servers can be created without the download sites. */
  readonly kits: ServerKits

  constructor(readonly opts: ManagerOptions) {
    super()
    this.kits = new ServerKits(join(opts.root, 'server-kits'))
    this.setMaxListeners(50)
  }

  private get storeFile(): string {
    return join(this.opts.root, 'servers.json')
  }

  folderOf(id: string): string {
    return join(this.opts.root, 'servers', id)
  }

  // ---------------------------------------------------------------- loading

  async load(): Promise<void> {
    let configs: ServerConfig[] = []
    try {
      configs = JSON.parse(await readFile(this.storeFile, 'utf8')).servers ?? []
    } catch {
      configs = []
    }
    for (const stored of configs) {
      const config: ServerConfig = {
        ...stored,
        backup: stored.backup ?? { everyHours: 0, keep: 5 },
        startup: { ...DEFAULT_STARTUP, ...stored.startup },
        upnp: stored.upnp ?? false,
        tunnel: stored.tunnel ?? { enabled: false },
        protected: stored.protected ?? true
      }
      const entry = this.newEntry(config)
      if (!config.installed) {
        entry.state.problem = {
          code: 'install-failed',
          title: 'Setup didn’t finish',
          detail: 'The app closed before this server finished downloading.',
          fix: { label: 'Finish setup', action: { type: 'retry-install' } }
        }
      }
      this.entries.set(config.id, entry)
      await this.refreshMeta(entry)
      await this.adoptLeftover(entry)
    }
  }

  /** Finds a server still running from an earlier session so it isn't started twice. */
  private async adoptLeftover(entry: Entry): Promise<void> {
    const pidFile = join(this.folderOf(entry.config.id), PID_FILE)
    let pid: number
    try {
      pid = JSON.parse(await readFile(pidFile, 'utf8')).pid
    } catch {
      return
    }
    const ours = isAlive(pid) && (await commandOf(pid)).includes(markerFor(entry.config.id))
    if (!ours) {
      await rm(pidFile, { force: true })
      return
    }
    entry.detachedPid = pid
    entry.state = { status: 'running', detached: true }
    this.pushLog(entry, 'This server was already running when the app opened. Restart it to see new console messages.', 'app')
    entry.detachedWatch = setInterval(() => {
      if (isAlive(pid)) return
      clearInterval(entry.detachedWatch)
      entry.detachedPid = undefined
      void rm(pidFile, { force: true })
      this.finishExit(entry, { status: 'stopped' })
    }, 2000)
  }

  list(): ServerSummary[] {
    return [...this.entries.values()].map((e) => this.summary(e))
  }

  getLog(id: string): LogLine[] {
    return this.get(id).log
  }

  hasRunning(): boolean {
    return [...this.entries.values()].some((e) => isActive(e.state.status))
  }

  // ------------------------------------------------- helpers for feature modules

  configOf(id: string): ServerConfig {
    return this.get(id).config
  }

  statusOf(id: string): ServerStatus {
    return this.get(id).state.status
  }

  onlineOf(id: string): string[] {
    return [...this.get(id).online]
  }

  /** True when the server runs and this app holds its console. */
  isAttached(id: string): boolean {
    const entry = this.get(id)
    return !!entry.child && (entry.state.status === 'running' || entry.state.status === 'starting')
  }

  assertStopped(id: string, what: string): void {
    const status = this.get(id).state.status
    if (isActive(status) || status === 'installing') throw new Error(`Stop the server before you ${what}.`)
  }

  async updateConfig(id: string, patch: Partial<ServerConfig>): Promise<void> {
    const entry = this.get(id)
    Object.assign(entry.config, patch)
    await this.save()
    this.emitUpdate(entry)
  }

  /** Sends a command as if typed in the console. */
  runCommand(id: string, command: string): void {
    const entry = this.get(id)
    if (!entry.child?.stdin) throw new Error('Start the server first.')
    this.pushLog(entry, `> ${command}`, 'command')
    entry.child.stdin.write(`${command}\n`)
  }

  /** Resolves with the first console line matching `pattern`. */
  waitForLog(id: string, pattern: RegExp, timeoutMs: number): Promise<string> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.off('log', onLog)
        reject(new Error('The server didn’t answer in time.'))
      }, timeoutMs)
      const onLog = (sid: string, lines: LogLine[]) => {
        if (sid !== id) return
        const hit = lines.find((l) => pattern.test(l.text))
        if (!hit) return
        clearTimeout(timer)
        this.off('log', onLog)
        resolve(hit.text)
      }
      this.on('log', onLog)
    })
  }

  /**
   * Runs `fn` while a running server has saving switched off and everything flushed
   * to disk, so files copied in `fn` are consistent. Stopped servers run `fn` directly.
   */
  async withSavesPaused<T>(id: string, task: string, fn: () => Promise<T>): Promise<T> {
    const entry = this.get(id)
    this.setState(entry, { task })
    try {
      if (!this.isAttached(id) || entry.state.status !== 'running') return await fn()
      const saved = this.waitForLog(id, /Saved the game|All dimensions are saved/i, 120_000)
      saved.catch(() => {}) // Awaited below; this only stops an early failure from going unhandled.
      this.runCommand(id, 'save-off')
      this.runCommand(id, 'save-all flush')
      await saved
      try {
        return await fn()
      } finally {
        if (this.isAttached(id)) this.runCommand(id, 'save-on')
      }
    } finally {
      this.setState(entry, { task: undefined })
    }
  }

  setTask(id: string, task: string | undefined): void {
    this.setState(this.get(id), { task })
  }

  emitData(id: string, topic: DataTopic): void {
    this.emit('data', id, topic)
  }

  async readProperties(id: string): Promise<Properties> {
    try {
      return new Properties(await readFile(join(this.folderOf(id), 'server.properties'), 'utf8'))
    } catch {
      return new Properties()
    }
  }

  async writeProperties(id: string, props: Properties): Promise<void> {
    await writeAtomic(join(this.folderOf(id), 'server.properties'), props.toString())
    await this.refreshMeta(this.get(id))
    this.emitUpdate(this.get(id))
  }

  /** Re-reads the bits of the server folder the summary shows. */
  async refreshMeta(entry: Entry): Promise<void> {
    const props = await this.readProperties(entry.config.id)
    entry.maxPlayers = Number(props.get('max-players')) || 20
    entry.motd = props.get('motd') ?? ''
    entry.iconVersion = await mtimeOf(join(this.folderOf(entry.config.id), ICON_FILE))
  }

  async refresh(id: string): Promise<void> {
    const entry = this.get(id)
    await this.refreshMeta(entry)
    this.emitUpdate(entry)
  }

  isPortTaken(port: number, exceptId: string): boolean {
    return [...this.entries.values()].some((e) => e.config.id !== exceptId && e.config.port === port)
  }

  // --------------------------------------------------------------- creation

  async create(input: CreateServerInput): Promise<ServerSummary> {
    const name = input.name.trim()
    if (!name) throw new Error('Give your server a name.')
    if (name.length > 40) throw new Error('Keep the name under 40 characters.')
    if (!input.eulaAccepted) throw new Error('You need to accept the Minecraft EULA to run a server.')

    const id = randomBytes(4).toString('hex')
    const config: ServerConfig = {
      id,
      name,
      kind: input.kind,
      version: input.version,
      memoryMb: clamp(Math.round(input.memoryMb), 1024, this.opts.maxMemoryMb),
      port: await this.pickPort(this.opts.firstPort ?? DEFAULT_PORT),
      javaMajor: 0,
      jvmFlags: [],
      jarFile: 'server.jar',
      eulaAccepted: true,
      createdAt: new Date().toISOString(),
      installed: false,
      backup: { everyHours: 0, keep: 5 },
      startup: { ...DEFAULT_STARTUP },
      upnp: false,
      tunnel: { enabled: false },
      protected: true
    }
    await mkdir(this.folderOf(id), { recursive: true })
    const entry = this.newEntry(config)
    entry.state = { status: 'installing' }
    this.entries.set(id, entry)
    await this.save()
    this.emitUpdate(entry)
    void this.install(id, input.startWhenReady)
    return this.summary(entry)
  }

  /** Stops a setup in progress: downloads are cancelled and the installer is ended. */
  cancelInstall(id: string): void {
    const entry = this.get(id)
    if (!entry.setup) throw new Error('This server isn’t being set up.')
    this.pushLog(entry, 'Stopping setup…', 'app')
    entry.setup.abort()
  }

  private async install(id: string, startAfter: boolean): Promise<void> {
    const entry = this.get(id)
    const { config } = entry
    const folder = this.folderOf(id)
    const product = PRODUCT[config.kind]
    this.setState(entry, { status: 'installing', problem: undefined })
    const setup = new AbortController()
    entry.setup = setup
    const { signal } = setup
    // Java downloads are shared with other servers, so stopping only stops waiting for them.
    const stopped = new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(new Error('Setup was stopped.')), { once: true }))
    stopped.catch(() => {}) // Handled where it's raced; never an unhandled rejection.
    const orStop = <T>(job: Promise<T>) => Promise.race([job, stopped])

    try {
      this.progress(entry, { step: 'server', label: `Finding ${product} ${config.version}`, received: 0, total: 0 })
      let dl: ServerDownload | undefined
      let kit: Kit | undefined
      try {
        dl = await orStop(resolveServerDownload(config.kind, config.version))
      } catch (err) {
        if (signal.aborted) throw err
        kit = await this.kits.get(config.kind, config.version)
        if (!kit) throw offlineError(product, config.version, err)
        this.pushLog(entry, `Couldn’t reach ${product}’s download site (${message(err)}). Using the saved ${product} ${config.version} files.`, 'app')
      }
      const javaMajor = dl?.javaMajor ?? kit!.javaMajor
      config.javaMajor = javaMajor
      config.jvmFlags = dl?.jvmFlags ?? kit!.jvmFlags
      config.build = dl ? dl.build : kit!.build
      config.loaderVersion = dl ? dl.loader : kit!.loader
      config.jarFile = dl?.fileName ?? kit!.jarFile
      config.argsFile = kit?.argsFile
      await this.save()

      let java = this.opts.java.javaPath(javaMajor)
      if (!(await this.opts.java.isInstalled(javaMajor))) {
        this.pushLog(entry, `Downloading Java ${javaMajor}…`, 'app')
        java = await orStop(
          this.opts.java.ensure(javaMajor, (received, total) =>
            this.progress(entry, { step: 'java', label: `Downloading Java ${javaMajor}`, received, total })
          )
        ).catch((err: unknown) => {
          if (signal.aborted) throw err
          throw new Error(`Java ${javaMajor} isn’t on this Mac and couldn’t be downloaded (${message(err)}). On a Mac with internet, include Java ${javaMajor} in Library › Export…, then import it here.`)
        })
      }

      if (kit) {
        this.progress(entry, { step: 'server', label: `Copying saved ${product} ${config.version} files`, received: 0, total: 0 })
        await this.kits.apply(kit, folder)
      } else if (dl) {
        this.pushLog(entry, `Downloading ${product} ${config.version}…`, 'app')
        await downloadFile(dl.url, join(folder, config.jarFile), {
          sha1: dl.sha1,
          sha256: dl.sha256,
          md5: dl.md5,
          signal,
          onProgress: (received, total) =>
            this.progress(entry, { step: 'server', label: `Downloading ${product} ${config.version}`, received, total })
        })

        if (dl.extras?.length) {
          let done = 0
          for (const extra of dl.extras) {
            if (signal.aborted) throw new Error('Setup was stopped.')
            this.progress(entry, { step: 'server', label: `Downloading ${product} libraries`, received: done++, total: dl.extras.length })
            await downloadFile(extra.url, join(folder, extra.path), { sha1: extra.sha1, signal })
          }
        }
        if (dl.argsFile) {
          await writeFile(join(folder, dl.argsFile.path), dl.argsFile.text)
          config.argsFile = dl.argsFile.path
        }
        for (const f of dl.writeFiles ?? []) await writeFile(join(folder, f.path), f.text)
        if (dl.buildTools) {
          // BuildTools compiles Spigot, so it needs a full JDK, not just the runtime.
          const jdk = await orStop(
            this.opts.java.ensureJdk(javaMajor, (received, total) =>
              this.progress(entry, { step: 'java', label: `Downloading the Java ${javaMajor} build kit`, received, total })
            )
          )
          await this.runBuildTools(entry, jdk, dl.buildTools.version, signal)
          config.jarFile = 'server.jar'
          await this.save()
        }

        if (dl.installer) {
          await this.runInstaller(entry, java, product, signal)
          if (!(await exists(join(folder, dl.installer.argsFile)))) throw new Error(`${product}’s installer finished, but didn’t create its launch files.`)
          config.argsFile = dl.installer.argsFile
          await rm(join(folder, config.jarFile), { force: true })
          await rm(join(folder, 'installer.jar.log'), { force: true })
          await this.save()
        }
      }

      if (signal.aborted) throw new Error('Setup was stopped.')
      entry.setup = undefined
      this.progress(entry, { step: 'files', label: 'Writing settings', received: 0, total: 0 })
      await writeEula(folder)
      if (isPluginKind(config.kind)) await mkdir(join(folder, 'plugins'), { recursive: true })
      if (isModKind(config.kind)) await mkdir(join(folder, 'mods'), { recursive: true })
      const props = await this.readProperties(id)
      props.set('server-port', config.port)
      if (!props.get('motd') || props.get('motd') === 'A Minecraft Server') props.set('motd', config.name)
      if (props.get('max-players') === undefined) props.set('max-players', 10)
      await this.writeProperties(id, props)

      config.installed = true
      await this.save()
      this.pushLog(entry, 'Server is ready.', 'app')
      this.setState(entry, { status: 'stopped', install: undefined })
    } catch (err) {
      entry.setup = undefined
      if (signal.aborted) {
        this.pushLog(entry, 'Setup stopped.', 'app')
        this.setState(entry, {
          status: 'stopped',
          install: undefined,
          problem: {
            code: 'install-failed',
            title: 'Setup was stopped',
            detail: 'Nothing was installed yet. Set it up again when you’re ready, or delete the server.',
            fix: { label: 'Set up again', action: { type: 'retry-install' } }
          }
        })
        return
      }
      this.pushLog(entry, `Setup failed: ${message(err)}`, 'app')
      this.setState(entry, {
        status: 'stopped',
        install: undefined,
        problem: {
          code: 'install-failed',
          title: 'Setup didn’t finish',
          detail: message(err),
          fix: { label: 'Try again', action: { type: 'retry-install' } }
        }
      })
      return
    }
    if (startAfter) await this.start(id)
  }

  /** Once a server type and version has run, its files are kept so it can be set up offline later. */
  private async saveKit(entry: Entry): Promise<void> {
    const { config } = entry
    try {
      await this.kits.save(this.folderOf(config.id), {
        kind: config.kind,
        version: config.version,
        javaMajor: config.javaMajor,
        jvmFlags: config.jvmFlags,
        build: config.build,
        loader: config.loaderVersion,
        jarFile: config.jarFile,
        argsFile: config.argsFile
      })
    } catch (err) {
      this.pushLog(entry, `Couldn’t save this server’s files for offline setup: ${message(err)}`, 'app')
    }
  }

  /**
   * Spigot can't be downloaded: Spigot's BuildTools builds it on this Mac from Mojang's
   * server and Spigot's patches, which takes a few minutes and needs git (Apple's
   * developer tools). The result is server.jar; the work folder is removed after.
   */
  private async runBuildTools(entry: Entry, java: string, version: string, signal: AbortSignal): Promise<void> {
    const folder = this.folderOf(entry.config.id)
    try {
      await new Promise<void>((resolve, reject) => {
        const git = spawn('/usr/bin/git', ['--version'], { stdio: 'ignore' })
        git.on('error', reject)
        git.on('close', (code) => (code === 0 ? resolve() : reject(new Error('git isn’t set up'))))
      })
    } catch {
      throw new Error('Spigot is built on your Mac with git, which comes with Apple’s developer tools. Install them by running “xcode-select --install” in Terminal, then try again. Or choose Paper or Purpur, which run Spigot plugins and need no building.')
    }
    const work = join(folder, '.buildtools')
    await mkdir(work, { recursive: true })
    await rename(join(folder, 'BuildTools.jar'), join(work, 'BuildTools.jar'))
    this.progress(entry, { step: 'server', label: 'Building Spigot (this takes a few minutes)', received: 0, total: 0 })
    this.pushLog(entry, `Building Spigot ${version} with BuildTools…`, 'app')
    const trust = await javaTrustArgs(java, (line) => this.pushLog(entry, line, 'app'))
    await new Promise<void>((resolve, reject) => {
      const child = spawn(java, [...trust, '-jar', 'BuildTools.jar', '--rev', version, '--compile', 'spigot', '--output-dir', folder, '--final-name', 'server.jar'], {
        cwd: work,
        stdio: ['ignore', 'pipe', 'pipe']
      })
      const stop = () => child.kill()
      signal.addEventListener('abort', stop, { once: true })
      const tail: string[] = []
      const onLine = (line: string) => {
        tail.push(line)
        if (tail.length > 30) tail.shift()
        const step = /^\s*(Downloading|Cloning|Applying|Compiling|Building|Patching|Decompiling|Remapping|Extracting|Starting)\b/i.exec(line)
        if (step) this.progress(entry, { step: 'server', label: `Building Spigot: ${line.trim().slice(0, 60)}`, received: 0, total: 0 })
      }
      createInterface({ input: child.stdout! }).on('line', onLine)
      createInterface({ input: child.stderr! }).on('line', onLine)
      child.on('error', reject)
      child.on('close', (code) => {
        signal.removeEventListener('abort', stop)
        if (signal.aborted) return reject(new Error('Setup was stopped.'))
        if (code === 0) return resolve()
        for (const line of tail.slice(-12)) this.pushLog(entry, line, 'app')
        reject(new Error(`Spigot’s BuildTools stopped (exit code ${code}). Its last lines are in the console. If this network blocks spigotmc.org, choose Paper or Purpur instead.`))
      })
    })
    await rm(work, { recursive: true, force: true })
    if (!(await exists(join(folder, 'server.jar')))) throw new Error('BuildTools finished, but didn’t make server.jar.')
  }

  /** Forge and NeoForge install themselves: their installer downloads Minecraft and the libraries. */
  private runInstaller(entry: Entry, java: string, product: string, signal?: AbortSignal): Promise<void> {
    const folder = this.folderOf(entry.config.id)
    this.progress(entry, { step: 'server', label: `Installing ${product} (this takes a minute)`, received: 0, total: 0 })
    this.pushLog(entry, `Running ${product}’s installer…`, 'app')
    return javaTrustArgs(java, (line) => this.pushLog(entry, line, 'app')).then((trust) => new Promise((resolve, reject) => {
      const child = spawn(java, [...trust, '-jar', 'installer.jar', '--installServer'], { cwd: folder, stdio: ['ignore', 'pipe', 'pipe'] })
      const tail: string[] = []
      const onLine = (line: string) => {
        tail.push(line)
        if (tail.length > 30) tail.shift()
        if (/^(Downloading|Extracting|Processing|Considering|Task:)/i.test(line)) {
          this.progress(entry, { step: 'server', label: `Installing ${product}: ${line.slice(0, 60)}`, received: 0, total: 0 })
        }
      }
      createInterface({ input: child.stdout! }).on('line', onLine)
      createInterface({ input: child.stderr! }).on('line', onLine)
      const timer = setTimeout(() => child.kill('SIGKILL'), 15 * 60_000)
      const stop = () => child.kill('SIGTERM')
      if (signal?.aborted) stop()
      signal?.addEventListener('abort', stop, { once: true })
      child.on('error', (err) => {
        clearTimeout(timer)
        reject(err)
      })
      child.on('close', (code) => {
        clearTimeout(timer)
        if (code === 0) return resolve()
        const reason = tail.filter((l) => /error|exception|failed/i.test(l)).at(-1)
        reject(new Error(`${product}’s installer failed${reason ? `: ${reason}` : ` (exit code ${code})`}.`))
      })
    }))
  }

  // ------------------------------------------------------------- lifecycle

  async start(id: string): Promise<void> {
    const entry = this.get(id)
    if (isActive(entry.state.status) || entry.state.status === 'installing') return
    const { config } = entry
    const folder = this.folderOf(id)

    if (!config.installed || !(await exists(join(folder, config.argsFile ?? config.jarFile)))) {
      await this.install(id, true)
      return
    }
    this.setState(entry, { problem: undefined })

    // server.properties is the source of truth for the port, in case it was edited by hand.
    const props = await this.readProperties(id)
    const filePort = Number(props.get('server-port'))
    if (Number.isInteger(filePort) && filePort > 0 && filePort !== config.port) {
      config.port = filePort
      await this.save()
    }

    if (!config.eulaAccepted) {
      this.setState(entry, { problem: diagnose(['You need to agree to the EULA'], await this.crashContext(entry)) })
      return
    }
    await writeEula(folder)
    await this.prepareStart(entry, props)

    if (!(await isPortFree(config.port))) {
      this.setState(entry, { problem: portInUse(config.port, await this.nextFreePort(config.port)) })
      return
    }

    let java: string
    try {
      if (!(await this.opts.java.isInstalled(config.javaMajor))) {
        this.setState(entry, { status: 'installing' })
        java = await this.opts.java.ensure(config.javaMajor, (received, total) =>
          this.progress(entry, { step: 'java', label: `Downloading Java ${config.javaMajor}`, received, total })
        )
        this.setState(entry, { status: 'stopped', install: undefined })
      } else {
        java = this.opts.java.javaPath(config.javaMajor)
      }
    } catch (err) {
      this.setState(entry, {
        status: 'stopped',
        install: undefined,
        problem: {
          code: 'wrong-java',
          title: `Java ${config.javaMajor} couldn’t be downloaded`,
          detail: message(err),
          fix: { label: 'Try again', action: { type: 'reinstall-java' } }
        }
      })
      return
    }

    // Paper fetches Minecraft from Mojang with Java on first run, which fails on
    // networks that inspect HTTPS. Fetch it here instead, where there are fallbacks.
    if (!config.argsFile) {
      try {
        await prefetchPaperclip(folder, join(folder, config.jarFile), {
          searchDirs: await cacheDirs(this.opts.root),
          log: (line) => this.pushLog(entry, line, 'app'),
          onProgress: (received, total) =>
            this.setState(entry, { status: 'installing', install: { step: 'server', label: 'Downloading Minecraft', received, total } })
        })
      } catch (err) {
        this.setState(entry, {
          status: 'stopped',
          install: undefined,
          problem: {
            code: 'install-failed',
            title: 'Minecraft couldn’t be downloaded',
            detail: `${message(err)} If this network blocks Mojang, start this server once on another network, or import its server files from Library › Import….`
          }
        })
        return
      }
      if ((entry.state.status as ServerStatus) === 'installing') this.setState(entry, { status: 'stopped', install: undefined })
    }

    const mem = config.memoryMb
    const trust = await javaTrustArgs(java, (line) => this.pushLog(entry, line, 'app'))
    const args = [
      `-Xmx${mem}M`,
      `-Xms${isPluginKind(config.kind) ? mem : Math.min(mem, 1024)}M`,
      ...config.jvmFlags,
      // Lets Paper fetch Minecraft, and players sign in, on Macs whose admin inspects HTTPS.
      ...trust,
      ...parseJavaArgs(config.startup.javaArgs),
      `-D${markerFor(id)}`,
      // Forge and NeoForge list their libraries in a file their installer wrote.
      ...(config.argsFile ? [`@${config.argsFile}`] : ['-jar', config.jarFile]),
      'nogui'
    ]

    await this.refreshMeta(entry)
    entry.online.clear()
    this.pushLog(entry, `Starting ${config.name} on port ${config.port}…`, 'app')
    const child = spawn(java, args, { cwd: folder, stdio: ['pipe', 'pipe', 'pipe'] })
    entry.child = child
    entry.stopRequested = false
    this.setState(entry, { status: 'starting', startedAt: Date.now(), detached: false })
    if (child.pid) void writeFile(join(folder, PID_FILE), JSON.stringify({ pid: child.pid }))

    child.stdin?.on('error', () => {
      // The server closed its input while exiting. Nothing to do.
    })
    createInterface({ input: child.stdout! }).on('line', (line) => {
      const text = stripAnsi(line)
      this.pushLog(entry, text)
      if (entry.state.status === 'starting' && isReadyLine(text)) {
        this.setState(entry, { status: 'running' })
        void this.saveKit(entry)
        void this.connectManagement(entry)
        this.startStats(entry)
      }
      this.trackPlayers(entry, text)
    })
    createInterface({ input: child.stderr! }).on('line', (line) => {
      const text = stripAnsi(line)
      this.pushLog(entry, text, levelOf(text) === 'error' ? 'error' : 'warn')
    })

    child.on('error', (err) => {
      if (entry.child !== child) return
      entry.child = undefined
      this.pushLog(entry, `Couldn’t start Java: ${err.message}`, 'app')
      this.finishExit(entry, {
        status: 'crashed',
        problem: {
          code: 'wrong-java',
          title: 'Java couldn’t start',
          detail: err.message,
          fix: { label: 'Reinstall Java', action: { type: 'reinstall-java' } }
        }
      })
    })

    child.on('close', async (code, signal) => {
      if (entry.child !== child) return
      entry.child = undefined
      await rm(join(folder, PID_FILE), { force: true })
      const clean = entry.stopRequested || code === 0
      this.pushLog(entry, clean ? 'Server stopped.' : `Server stopped unexpectedly (${signal ?? `exit code ${code}`}).`, 'app')
      if (clean) {
        this.finishExit(entry, { status: 'stopped' })
        if (entry.restartAfterStop) {
          entry.restartAfterStop = false
          await this.start(id)
        }
      } else {
        const tail = entry.log.slice(-120).map((l) => l.text)
        this.finishExit(entry, { status: 'crashed', problem: diagnose(tail, await this.crashContext(entry)) })
        await this.maybeRestartAfterCrash(entry)
      }
    })
  }

  private trackPlayers(entry: Entry, text: string): void {
    const joined = JOINED.exec(text)?.[1]
    const left = LEFT.exec(text)?.[1]
    if (joined) entry.online.add(joined)
    if (left) entry.online.delete(left)
    if (joined || left) {
      this.emitUpdate(entry)
      this.emitData(entry.config.id, 'players')
    }
  }

  /** Resolves once the server has exited. */
  async stop(id: string): Promise<void> {
    const entry = this.get(id)
    if (!isActive(entry.state.status)) return
    const exited = new Promise<void>((resolve) => entry.exitWaiters.push(resolve))

    if (entry.state.status !== 'stopping') {
      const finishedLoading = entry.state.status === 'running'
      entry.stopRequested = true
      this.setState(entry, { status: 'stopping' })

      if (entry.detachedPid) {
        // No console to type into, so ask the JVM to shut down. Minecraft saves worlds on SIGTERM.
        const pid = entry.detachedPid
        signalPid(pid, 'SIGTERM')
        entry.killTimers.push(setTimeout(() => signalPid(pid, 'SIGKILL'), STOP_GRACE_MS))
      } else if (entry.child) {
        const child = entry.child
        if (finishedLoading) {
          child.stdin?.write('stop\n')
        } else {
          // Still loading, so the console may not be listening yet.
          child.kill('SIGTERM')
        }
        entry.killTimers.push(
          setTimeout(() => child.kill('SIGTERM'), STOP_GRACE_MS),
          setTimeout(() => child.kill('SIGKILL'), STOP_GRACE_MS + TERM_GRACE_MS)
        )
      }
    }
    await exited
  }

  async restart(id: string): Promise<void> {
    const entry = this.get(id)
    if (entry.state.status === 'running' && !entry.detachedPid) {
      entry.restartAfterStop = true
      await this.stop(id)
    } else if (isActive(entry.state.status)) {
      await this.stop(id)
      await this.start(id)
    } else {
      await this.start(id)
    }
  }

  async stopAll(): Promise<void> {
    await Promise.all([...this.entries.values()].filter((e) => isActive(e.state.status)).map((e) => this.stop(e.config.id)))
  }

  sendCommand(id: string, raw: string): void {
    const entry = this.get(id)
    const command = raw.trim().replace(/^\//, '')
    if (!command) return
    if (!entry.child || !['starting', 'running'].includes(entry.state.status)) {
      throw new Error('Start the server to send commands.')
    }
    if (/^stop(\s|$)/i.test(command)) {
      this.pushLog(entry, `> ${command}`, 'command')
      void this.stop(id)
      return
    }
    this.runCommand(id, command)
  }

  // ------------------------------------------------------------------ fixes

  async applyFix(id: string, action: FixAction): Promise<void> {
    const entry = this.get(id)
    const { config } = entry
    switch (action.type) {
      case 'change-port': {
        this.assertStopped(id, 'change its port')
        const props = await this.readProperties(id)
        props.set('server-port', action.port)
        await this.writeProperties(id, props)
        config.port = action.port
        await this.save()
        this.pushLog(entry, `Port changed to ${action.port}.`, 'app')
        this.setState(entry, { problem: undefined })
        return
      }
      case 'set-memory':
        config.memoryMb = clamp(action.memoryMb, 1024, this.opts.maxMemoryMb)
        await this.save()
        this.pushLog(entry, `Memory set to ${config.memoryMb} MB.`, 'app')
        this.setState(entry, { problem: undefined })
        return
      case 'accept-eula':
        config.eulaAccepted = true
        await writeEula(this.folderOf(id))
        await this.save()
        this.setState(entry, { problem: undefined })
        return
      case 'reinstall-java':
        this.assertStopped(id, 'reinstall Java')
        this.setState(entry, { status: 'installing', problem: undefined })
        try {
          await this.opts.java.remove(config.javaMajor)
          await this.opts.java.ensure(config.javaMajor, (received, total) =>
            this.progress(entry, { step: 'java', label: `Downloading Java ${config.javaMajor}`, received, total })
          )
          this.setState(entry, { status: 'stopped', install: undefined })
        } catch (err) {
          this.setState(entry, {
            status: 'stopped',
            install: undefined,
            problem: {
              code: 'wrong-java',
              title: `Java ${config.javaMajor} couldn’t be downloaded`,
              detail: message(err),
              fix: { label: 'Try again', action: { type: 'reinstall-java' } }
            }
          })
        }
        return
      case 'retry-install':
        await this.install(id, false)
        return
      case 'open-console':
        return
    }
  }

  async remove(id: string): Promise<void> {
    const entry = this.get(id)
    if (entry.config.protected) throw new Error('Turn off deletion protection first.')
    this.assertStopped(id, 'delete it')
    clearInterval(entry.detachedWatch)
    await this.opts.trash(this.folderOf(id))
    this.entries.delete(id)
    await this.save()
    this.emit('removed', id)
  }


  // ------------------------------------------------------- management API

  /** True while the app holds a management API connection to this server. */
  isLive(id: string): boolean {
    return !!this.get(id).mgmt
  }

  /** Calls the server's management API. Throws when it isn't connected. */
  rpc<T = unknown>(id: string, method: string, params: unknown[] = []): Promise<T> {
    const mgmt = this.get(id).mgmt
    if (!mgmt) throw new Error('This server isn’t connected right now.')
    return mgmt.call<T>(method, params)
  }

  async readPending(id: string): Promise<Pending> {
    try {
      const p = JSON.parse(await readFile(join(this.folderOf(id), PENDING_FILE), 'utf8'))
      return { properties: p.properties ?? {}, gamerules: p.gamerules ?? {} }
    } catch {
      return { properties: {}, gamerules: {} }
    }
  }

  async writePending(id: string, pending: Pending): Promise<void> {
    await mkdir(join(this.folderOf(id), '.server-maker'), { recursive: true })
    await writeAtomic(join(this.folderOf(id), PENDING_FILE), JSON.stringify(pending, null, 2))
  }

  /** Applies settings saved while running, and turns on the management API with a fresh secret. */
  private async prepareStart(entry: Entry, props: Properties): Promise<void> {
    const id = entry.config.id
    const pending = await this.readPending(id)
    for (const [key, value] of Object.entries(pending.properties)) props.set(key, value)
    props.set('management-server-enabled', true)
    props.set('management-server-host', 'localhost')
    props.set('management-server-port', await freePort())
    props.set('management-server-secret', newSecret())
    // Plain WebSocket is fine here: the API only listens on this Mac.
    props.set('management-server-tls-enabled', false)
    await this.writeProperties(id, props)
    if (Object.keys(pending.properties).length) await this.writePending(id, { ...pending, properties: {} })
  }

  private async connectManagement(entry: Entry): Promise<void> {
    const id = entry.config.id
    const props = await this.readProperties(id)
    const port = Number(props.get('management-server-port'))
    const secret = props.get('management-server-secret')
    if (!port || !secret || props.get('management-server-enabled') !== 'true') return
    for (let attempt = 0; attempt < 5 && entry.child && entry.state.status === 'running'; attempt++) {
      try {
        const mgmt = await ManagementClient.connect(port, secret)
        entry.mgmt = mgmt
        mgmt.on('notification', (method, params) => this.onNotification(entry, method, params))
        mgmt.on('close', () => {
          if (entry.mgmt === mgmt) {
            entry.mgmt = undefined
            this.emitUpdate(entry)
          }
        })
        // The API's player list is exact, unlike reading join messages from the log.
        const players = await mgmt.call<{ name: string }[]>('minecraft:players').catch(() => null)
        if (players) entry.online = new Set(players.map((p) => p.name))
        await this.applyPendingGameRules(entry)
        this.emitUpdate(entry)
        this.emitData(id, 'gamerules')
        this.emitData(id, 'settings')
        return
      } catch {
        // Versions before 1.21.9 have no management API. Everything still works through the console.
        await new Promise((r) => setTimeout(r, 1000))
      }
    }
  }

  private onNotification(entry: Entry, method: string, params: unknown[]): void {
    const id = entry.config.id
    const player = (params[0] as { name?: string } | undefined)?.name
    if (method === 'minecraft:notification/players/joined' && player) entry.online.add(player)
    if (method === 'minecraft:notification/players/left' && player) entry.online.delete(player)
    if (method.includes('/players/')) {
      this.emitUpdate(entry)
      this.emitData(id, 'players')
    }
    if (/\/(allowlist|operators|bans|ip_bans)\//.test(method)) this.emitData(id, 'players')
    if (method.includes('/gamerules/')) this.emitData(id, 'gamerules')
  }

  private async applyPendingGameRules(entry: Entry): Promise<void> {
    const id = entry.config.id
    const pending = await this.readPending(id)
    const rules = Object.entries(pending.gamerules)
    if (!rules.length || !entry.mgmt) return
    for (const [key, value] of rules) {
      await entry.mgmt.call('minecraft:gamerules/update', [{ key, value }]).catch(() => {})
    }
    this.pushLog(entry, `Applied ${rules.length} game rule ${rules.length === 1 ? 'change' : 'changes'} made while the server was stopped.`, 'app')
    await this.writePending(id, { ...pending, gamerules: {} })
  }

  // ---------------------------------------------------------------- stats

  statsOf(id: string): ResourceSample[] {
    return this.get(id).stats
  }

  private startStats(entry: Entry): void {
    clearInterval(entry.statsTimer)
    entry.stats = []
    const sample = async () => {
      const pid = entry.child?.pid
      if (!pid) return
      try {
        const { stdout } = await runFile('/bin/ps', ['-o', 'rss=,%cpu=', '-p', String(pid)])
        const [rss, cpu] = stdout.trim().split(/\s+/).map(Number)
        const s: ResourceSample = { time: Date.now(), cpu: Math.round(cpu * 10) / 10, memoryMb: Math.round(rss / 1024), players: entry.online.size }
        entry.stats.push(s)
        if (entry.stats.length > STATS_KEEP) entry.stats.shift()
        this.emit('stats', entry.config.id, s)
      } catch {
        // Process just exited.
      }
    }
    void sample()
    entry.statsTimer = setInterval(sample, STATS_EVERY_MS)
  }

  // ------------------------------------------------------------ automation

  /** Starts servers marked to start with the app. */
  async autoStartAll(): Promise<void> {
    for (const e of this.entries.values()) {
      if (e.config.startup.autoStart && e.config.installed && e.state.status === 'stopped') {
        this.pushLog(e, 'Starting because “Start when the app opens” is on.', 'app')
        await this.start(e.config.id)
      }
    }
  }

  private async maybeRestartAfterCrash(entry: Entry): Promise<void> {
    if (!entry.config.startup.restartOnCrash) return
    const now = Date.now()
    entry.crashTimes = entry.crashTimes.filter((t) => now - t < 10 * 60_000)
    entry.crashTimes.push(now)
    if (entry.crashTimes.length > 3) {
      this.pushLog(entry, 'Stopped restarting: the server crashed three times in ten minutes.', 'app')
      return
    }
    this.pushLog(entry, 'Restarting in 5 seconds because “Restart after a crash” is on.', 'app')
    await new Promise((r) => setTimeout(r, 5000))
    if (entry.state.status === 'crashed') await this.start(entry.config.id)
  }

  /** Called every 30 seconds for daily restarts. */
  tickSchedules(now = new Date()): void {
    const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
    const day = now.toDateString()
    for (const e of this.entries.values()) {
      const at = e.config.startup.dailyRestart
      if (!at || at !== hhmm || e.lastDailyRestart === day || e.state.status !== 'running' || !e.child) continue
      e.lastDailyRestart = day
      void this.dailyRestart(e)
    }
  }

  private async dailyRestart(entry: Entry): Promise<void> {
    const id = entry.config.id
    try {
      this.runCommand(id, 'say The server restarts in 1 minute.')
      await new Promise((r) => setTimeout(r, 50_000))
      this.runCommand(id, 'say The server restarts in 10 seconds.')
      await new Promise((r) => setTimeout(r, 10_000))
      this.pushLog(entry, 'Daily restart.', 'app')
      await this.restart(id)
    } catch {
      // Stopped in the meantime.
    }
  }

  // --------------------------------------------------------- quick actions

  async quickAction(id: string, action: QuickAction): Promise<void> {
    const entry = this.get(id)
    if (!entry.child || entry.state.status !== 'running') throw new Error('Start the server first.')
    switch (action.type) {
      case 'save':
        if (entry.mgmt) await entry.mgmt.call('minecraft:server/save', [true])
        else this.runCommand(id, 'save-all flush')
        this.pushLog(entry, 'World saved.', 'app')
        return
      case 'announce': {
        const message = action.message.replace(/[\r\n]+/g, ' ').trim().slice(0, 256)
        if (!message) throw new Error('Type a message first.')
        if (entry.mgmt) {
          await entry.mgmt.call('minecraft:server/system_message', [{ message: { literal: message }, overlay: false }])
          this.pushLog(entry, `Announced: ${message}`, 'app')
        } else this.runCommand(id, `say ${message}`)
        return
      }
      case 'time':
        this.runCommand(id, `time set ${action.value === 'day' ? 'day' : 'night'}`)
        return
      case 'weather':
        this.runCommand(id, `weather ${action.value === 'rain' ? 'rain' : 'clear'}`)
        return
    }
  }

  // --------------------------------------------------------------- versions

  /** Downloads a different Minecraft version for a stopped server. The caller backs up first. */
  async changeVersion(id: string, version: string): Promise<void> {
    this.assertStopped(id, 'change its version')
    const entry = this.get(id)
    const previous = entry.config.version
    entry.config.version = version
    await this.save()
    this.pushLog(entry, `Changing from ${previous} to ${version}…`, 'app')
    await this.install(id, false)
    if (entry.state.problem?.code === 'install-failed') {
      const detail = entry.state.problem.detail
      entry.config.version = previous
      await this.save()
      this.setState(entry, { problem: undefined })
      throw new Error(`Couldn’t switch to ${version}: ${detail}`)
    }
  }

  // ---------------------------------------------------------------- helpers

  private get(id: string): Entry {
    const entry = this.entries.get(id)
    if (!entry) throw new Error('That server no longer exists.')
    return entry
  }

  private newEntry(config: ServerConfig): Entry {
    return {
      config,
      state: { status: 'stopped' },
      stopRequested: false,
      restartAfterStop: false,
      killTimers: [],
      log: [],
      logCounter: 0,
      pendingLog: [],
      exitWaiters: [],
      online: new Set(),
      maxPlayers: 10,
      motd: '',
      iconVersion: null,
      stats: [],
      crashTimes: []
    }
  }

  private summary(entry: Entry): ServerSummary {
    return {
      config: { ...entry.config, startup: { ...entry.config.startup }, backup: { ...entry.config.backup }, tunnel: { ...entry.config.tunnel } },
      state: { ...entry.state, live: !!entry.mgmt },
      folder: this.folderOf(entry.config.id),
      players: { online: [...entry.online], max: entry.maxPlayers },
      motd: entry.motd,
      iconVersion: entry.iconVersion
    }
  }

  private setState(entry: Entry, patch: Partial<ServerState>): void {
    entry.state = { ...entry.state, ...patch }
    this.emitUpdate(entry)
  }

  private finishExit(entry: Entry, patch: Partial<ServerState>): void {
    entry.mgmt?.close()
    entry.mgmt = undefined
    clearInterval(entry.statsTimer)
    entry.statsTimer = undefined
    entry.killTimers.forEach(clearTimeout)
    entry.killTimers = []
    entry.stopRequested = false
    entry.online.clear()
    this.setState(entry, { startedAt: undefined, detached: false, task: undefined, ...patch })
    entry.exitWaiters.splice(0).forEach((resolve) => resolve())
  }

  private progress(entry: Entry, install: InstallProgress): void {
    this.setState(entry, { install })
  }

  private emitUpdate(entry: Entry): void {
    this.emit('update', this.summary(entry))
  }

  /** Adds what someone did from another Mac to the console and the activity feed. */
  note(id: string, text: string, by: string): void {
    this.pushLog(this.get(id), text.slice(0, 300), 'app', by.slice(0, 64))
  }

  private pushLog(entry: Entry, text: string, level?: LogLevel, by?: string): void {
    const line: LogLine = { n: ++entry.logCounter, time: Date.now(), text, level: level ?? levelOf(text), ...(by ? { by } : {}) }
    entry.log.push(line)
    if (entry.log.length > LOG_LIMIT * 1.2) entry.log.splice(0, entry.log.length - LOG_LIMIT)
    entry.pendingLog.push(line)
    // Batch lines so a chatty server doesn't flood the interface.
    entry.flushTimer ??= setTimeout(() => {
      entry.flushTimer = undefined
      const lines = entry.pendingLog.splice(0)
      if (lines.length) this.emit('log', entry.config.id, lines)
    }, 50)
  }

  private async crashContext(entry: Entry) {
    return {
      port: entry.config.port,
      memoryMb: entry.config.memoryMb,
      javaMajor: entry.config.javaMajor,
      nextFreePort: await this.nextFreePort(entry.config.port),
      maxMemoryMb: this.opts.maxMemoryMb
    }
  }

  private async pickPort(preferred: number): Promise<number> {
    const taken = this.takenPorts()
    if (!taken.has(preferred) && (await isPortFree(preferred))) return preferred
    return this.nextFreePort(preferred)
  }

  async nextFreePort(from: number): Promise<number> {
    const taken = this.takenPorts()
    for (let port = from + 1; port < from + 200 && port < 65536; port++) {
      if (!taken.has(port) && (await isPortFree(port))) return port
    }
    return from + 1
  }

  private takenPorts(): Set<number> {
    return new Set([...this.entries.values()].map((e) => e.config.port))
  }

  private save(): Promise<void> {
    // Chain writes so two quick saves can't interleave.
    this.saving = this.saving.then(async () => {
      await mkdir(this.opts.root, { recursive: true })
      const servers = [...this.entries.values()].map((e) => e.config)
      await writeAtomic(this.storeFile, JSON.stringify({ version: 1, servers }, null, 2))
    })
    return this.saving
  }
}

// ------------------------------------------------------------------ utilities

export function isActive(status: ServerStatus): boolean {
  return status === 'starting' || status === 'running' || status === 'stopping'
}

function markerFor(id: string): string {
  return `servermaker.id=${id}`
}

export function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n))
}

export function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

export async function writeAtomic(path: string, data: string | Buffer): Promise<void> {
  const tmp = `${path}.tmp`
  await writeFile(tmp, data)
  await rename(tmp, path)
}

async function writeEula(folder: string): Promise<void> {
  // Only called after the user ticked the EULA box in the app.
  await writeFile(
    join(folder, 'eula.txt'),
    `# Accepted in Multisurf on ${new Date().toISOString()}\n# https://aka.ms/MinecraftEULA\neula=true\n`
  )
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM'
  }
}

function signalPid(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(pid, signal)
  } catch {
    // Already gone.
  }
}

async function commandOf(pid: number): Promise<string> {
  try {
    const { stdout } = await runFile('/bin/ps', ['-o', 'command=', '-p', String(pid)])
    return stdout
  } catch {
    return ''
  }
}

/** Splits extra Java arguments, keeping only flags, so a stray word can’t replace the server jar. */
export function parseJavaArgs(raw: string): string[] {
  return raw
    .split(/\s+/)
    .map((a) => a.trim())
    .filter((a) => /^-[A-Za-z]/.test(a) && !/^-(jar|cp|classpath)$/i.test(a))
}

/** Any free port, chosen by the system. */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer()
    probe.once('error', reject)
    probe.listen(0, '127.0.0.1', () => {
      const port = (probe.address() as { port: number }).port
      probe.close(() => resolve(port))
    })
  })
}

export function isPortFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = createServer()
    probe.once('error', () => resolve(false))
    probe.once('listening', () => probe.close(() => resolve(true)))
    probe.listen(port)
  })
}

function offlineError(product: string, version: string, cause: unknown): Error {
  return new Error(
    `Couldn’t reach ${product}’s download site (${message(cause)}), and there are no saved ${product} ${version} files on this Mac. ` +
      `On a Mac with internet, run a ${product} ${version} server once, then include it in Library › Export… and import that file here.`
  )
}
