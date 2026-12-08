import { useMemo, type ReactNode } from 'react'
import { AlertTriangle, ArrowRight, Check, Coffee, FolderOpen, Loader2, Plus, UserPlus, WifiOff } from 'lucide-react'
import { api, kindLabel, LOADER_LABEL } from '@/lib/api'
import type { Launcher, View } from '@/lib/useLauncher'
import { CopyButton } from '@/components/bits'
import { Fact, GameLogRow } from '@/components/gamelog'
import { AccountAvatar, GAME_STATUS, InstanceAvatar, VersionAvatar } from '@/components/version-icons'
import { Page, Panel } from '@/components/layout'
import { PowerControls, gameStatus } from '@/components/LaunchControls'
import { BlockIcon, ServerAvatar } from '@/components/icons'
import { PlayOnServerButton } from '@/components/ServerPlay'
import { Button } from '@/components/ui/button'
import { useEngineStatus } from '@/lib/engine-status'
import { useServersContext } from '@/lib/servers-context'
import { openAppSettings } from '@/screens/servers/AppSettingsDialog'
import { KIND_TECH, STATUS as SERVER_STATUS } from '@/lib/status'
import { Progress } from '@/components/ui/progress'
import { Select } from '@/components/ui/select'
import { cn, formatAgo, formatBytes, formatMemory, tildify } from '@/lib/utils'
import { openNewInstanceWizard } from '@/screens/LibraryPage'
import { useNewLook } from '@/lib/appearance'

interface Props {
  launcher: Launcher
  onNavigate: (view: View) => void
  onNewAccount: () => void
  onOpenServer: (id: string) => void
  onNewServer: () => void
}

/**
 * The game at a glance, laid out like Multisurf's Overview: who and what you'll
 * play with the buttons that run it, then a dashboard. The left column is what's
 * happening (attention, progress, console); the right is the account and the facts.
 */
export function PlayPage({ launcher, onNavigate, onNewAccount, onOpenServer, onNewServer }: Props) {
  const { versions, selectedVersion, selectedInstance, settings, game, instances } = launcher
  const current = versions?.versions.find((v) => v.id === selectedVersion)
  const status = gameStatus(launcher)
  const s = GAME_STATUS[status]

  // Quick picks: latest, what's installed, then recent releases.
  const options = useMemo(() => {
    if (!versions) return []
    const seen = new Set<string>()
    const out: { value: string; label: string }[] = []
    // Instances first: they're what you set up to play.
    for (const i of instances ?? []) out.push({ value: `instance:${i.id}`, label: `${i.name}  ·  ${LOADER_LABEL[i.loader]} ${i.minecraft}` })
    const add = (id: string | null | undefined, label?: string) => {
      if (!id || seen.has(id)) return
      seen.add(id)
      out.push({ value: id, label: label ?? id })
    }
    add(versions.latestRelease, `${versions.latestRelease}  ·  Latest`)
    if (settings?.showSnapshots) add(versions.latestSnapshot, `${versions.latestSnapshot}  ·  Snapshot`)
    add(selectedVersion)
    versions.versions.filter((v) => v.installed).forEach((v) => add(v.id, `${v.id}  ·  Installed`))
    versions.versions
      .filter((v) => v.kind === 'release')
      .slice(0, 20)
      .forEach((v) => add(v.id))
    return out
  }, [versions, settings?.showSnapshots, selectedVersion, instances])

  const showConsole = launcher.lines.length > 0 || status !== 'ready'

  return (
    <Page title="Play" className="max-w-[1100px]">
      {/* What Play starts. */}
      <section className="ms-panel relative mt-2 overflow-hidden rounded-[16px]">
        <div className="relative flex flex-wrap items-center gap-x-6 gap-y-4 p-5">
          <div className="flex min-w-0 flex-1 items-center gap-4">
            {selectedInstance ? <InstanceAvatar instance={selectedInstance} size={64} /> : <VersionAvatar kind={current?.kind} size={64} />}
            <div className="min-w-0">
              <h1 className="truncate text-2xl font-semibold tracking-[-0.015em]">{selectedInstance ? selectedInstance.name : `Minecraft ${selectedVersion ?? ''}`}</h1>
              <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-base text-fg-2">
                <span className={cn('size-2 rounded-full', s.dot, s.pulse && 'animate-pulse')} aria-hidden="true" />
                <span className={s.text}>{status === 'running' ? `Running as ${game.game?.username}` : s.label}</span>
                {selectedInstance ? (
                  <>
                    <span>
                      · {LOADER_LABEL[selectedInstance.loader]} {selectedInstance.minecraft}
                    </span>
                    {selectedInstance.modpack && <span>· {selectedInstance.modpack.versionNumber}</span>}
                    <span>· {selectedInstance.lastPlayed ? `Played ${formatAgo(selectedInstance.lastPlayed * 1000)}` : 'Not played yet'}</span>
                  </>
                ) : (
                  <>
                    {current && <span>· {kindLabel(current.kind)}</span>}
                    {current && <span>· {current.installed ? 'Downloaded' : 'Downloads on first play'}</span>}
                  </>
                )}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Select
              aria-label="What to play"
              options={options}
              value={selectedInstance ? `instance:${selectedInstance.id}` : (selectedVersion ?? '')}
              onValueChange={(v) => launcher.select(v.startsWith('instance:') ? { instance: v.slice(9) } : { version: v })}
              disabled={status !== 'ready'}
              className="h-9 w-[190px]"
            />
            <PowerControls launcher={launcher} />
          </div>
        </div>
        {status === 'launching' && <LaunchProgress launcher={launcher} />}
      </section>

      <div className="@container mt-4">
        <div className="grid grid-cols-1 gap-4 @3xl:grid-cols-[minmax(0,1fr)_320px]">
          <div className="flex min-w-0 flex-col gap-4">
            <NeedsAttention launcher={launcher} onNewAccount={onNewAccount} />
            <ChooseGame launcher={launcher} onNavigate={onNavigate} />
            {showConsole && <ConsolePanel launcher={launcher} onNavigate={onNavigate} />}
          </div>
          <div className="flex min-w-0 flex-col gap-4">
            <AccountPanel launcher={launcher} onNavigate={onNavigate} onNewAccount={onNewAccount} />
            <ServersPanel onOpenServer={onOpenServer} onNewServer={onNewServer} />
            <Details launcher={launcher} />
          </div>
        </div>
      </div>
    </Page>
  )
}

// ------------------------------------------------------------ choose

interface Tile {
  key: string
  icon: ReactNode
  name: string
  detail: string
  selected: boolean
  choose: () => void
}

/** Instances (most recently played first) and the latest versions, each one click from playing. */
function ChooseGame({ launcher, onNavigate }: Pick<Props, 'launcher' | 'onNavigate'>) {
  const { instances, versions, selectedInstance, selectedVersion, settings } = launcher
  const ready = gameStatus(launcher) === 'ready'
  const tiles: Tile[] = []
  for (const i of [...(instances ?? [])].sort((a, b) => (b.lastPlayed ?? 0) - (a.lastPlayed ?? 0)).slice(0, 5)) {
    tiles.push({
      key: `instance:${i.id}`,
      icon: <InstanceAvatar instance={i} size={40} />,
      name: i.name,
      detail: `${LOADER_LABEL[i.loader]} ${i.minecraft} · ${i.lastPlayed ? formatAgo(i.lastPlayed * 1000) : 'new'}`,
      selected: selectedInstance?.id === i.id,
      choose: () => void launcher.select({ instance: i.id })
    })
  }
  const version = (id: string | null | undefined, kind: 'release' | 'snapshot', label: string) => {
    if (!id) return
    const v = versions?.versions.find((x) => x.id === id)
    tiles.push({
      key: id,
      icon: <VersionAvatar kind={v?.kind ?? kind} size={40} />,
      name: `Minecraft ${id}`,
      detail: v?.installed ? label : `${label}, not downloaded`,
      selected: !selectedInstance && selectedVersion === id,
      choose: () => void launcher.select({ version: id })
    })
  }
  version(versions?.latestRelease, 'release', 'Latest release')
  // The version picked on its own, when it isn't the latest.
  if (!selectedInstance && selectedVersion && selectedVersion !== versions?.latestRelease && selectedVersion !== versions?.latestSnapshot) version(selectedVersion, 'release', 'Chosen version')
  if (settings?.showSnapshots) version(versions?.latestSnapshot, 'snapshot', 'Latest snapshot')

  return (
    <Panel
      title="Choose what to play"
      action={
        <Button variant="ghost" size="sm" onClick={() => onNavigate('library')}>
          Library
        </Button>
      }
    >
      <ul className="grid grid-cols-1 gap-2 @xl:grid-cols-2">
        {tiles.map((t) => (
          <li key={t.key}>
            <button
              onClick={t.choose}
              onDoubleClick={async () => {
                if (!ready || !launcher.activeProfile) return
                await t.choose()
                void launcher.play()
              }}
              disabled={!ready && !t.selected}
              aria-pressed={t.selected}
              title="Double-click to play"
              className={cn(
                'group flex w-full items-center gap-3 rounded-[12px] p-2.5 text-left transition-[background-color,box-shadow] duration-150 active:scale-[0.99] disabled:opacity-60',
                t.selected ? 'bg-selected shadow-[inset_0_0_0_1.5px_var(--color-accent)]' : 'bg-fill hover:bg-fill-strong'
              )}
            >
              {t.icon}
              <span className="min-w-0 flex-1 leading-tight">
                <span className="block truncate text-base font-medium">{t.name}</span>
                <span className="mt-0.5 block truncate text-sm text-fg-2">{t.detail}</span>
              </span>
              {t.selected && <Check className="mr-1 size-4 shrink-0 text-accent" aria-label="Chosen" />}
            </button>
          </li>
        ))}
        <li>
          <button
            onClick={() => {
              openNewInstanceWizard()
              onNavigate('library')
            }}
            className="flex w-full items-center gap-3 rounded-[12px] p-2.5 text-left text-fg-2 transition-colors [box-shadow:inset_0_0_0_1px_var(--color-line-strong)] hover:bg-hover hover:text-fg"
          >
            <Plus className="mx-2.5 size-5 shrink-0" />
            <span className="min-w-0 flex-1 leading-tight">
              <span className="block text-base font-medium text-fg">New instance</span>
              <span className="mt-0.5 block truncate text-sm">With mods, or plain</span>
            </span>
          </button>
        </li>
      </ul>
    </Panel>
  )
}

function LaunchProgress({ launcher }: { launcher: Launcher }) {
  const { progress, status } = launcher
  const pct = progress && progress.total > 0 && status?.phase === 'downloading' ? (progress.done / progress.total) * 100 : undefined
  return (
    <div className="relative animate-fade-in border-t border-separator px-5 py-4">
      <div className="flex max-w-xl items-baseline justify-between gap-4">
        <span className="text-base font-medium">{status?.message ?? 'Getting things ready'}</span>
        <span className="text-sm tabular-nums text-fg-3">
          {progress && status?.phase === 'downloading' ? `${progress.done.toLocaleString()} of ${progress.total.toLocaleString()}` : ''}
        </span>
      </div>
      <Progress value={pct} className="mt-2.5 max-w-xl" />
      <p className="mt-2.5 text-sm text-fg-3">
        {progress && progress.downloaded > 0
          ? `Downloaded ${progress.downloaded.toLocaleString()} files (${formatBytes(progress.bytes)}). The rest were already here.`
          : 'Files you already have are checked and skipped. Later launches take a second or two.'}
      </p>
    </div>
  )
}

// ------------------------------------------------------------- attention

interface Item {
  key: string
  icon: ReactNode
  title: string
  detail: string
  action?: { label: string; run: () => void }
}

/** The Java a Minecraft version needs (Mojang's javaVersion), by its version number. */
function javaFor(mc: string): number {
  const m = /^(\d+)\.(\d+)(?:\.(\d+))?/.exec(mc)
  if (!m) return 21
  const [a, b, c] = [Number(m[1]), Number(m[2]), Number(m[3] ?? 0)]
  if (a >= 26) return 25
  if (a !== 1) return 21
  if (b > 20 || (b === 20 && c >= 5)) return 21
  if (b >= 18) return 17
  if (b === 17) return 16
  return 8
}

function NeedsAttention({ launcher, onNewAccount }: Pick<Props, 'launcher' | 'onNewAccount'>) {
  const { activeProfile, javas, versions, javaScanning } = launcher
  const items: Item[] = []

  if (!activeProfile) {
    items.push({
      key: 'account',
      icon: <UserPlus className="text-info" />,
      title: 'Add an offline account to play',
      detail: 'Just a username. It works in single-player, on LAN and on offline-mode servers.',
      action: { label: 'Add account', run: onNewAccount }
    })
  }
  const mc = launcher.selectedInstance?.minecraft ?? launcher.selectedVersion
  const needed = mc ? javaFor(mc) : null
  const downloading = needed ? launcher.javaJobs[String(needed)] : undefined
  if (needed && javas && !javaScanning && !launcher.settings?.javaPath && !javas.some((j) => j.major >= needed && j.arch !== 'x86_64')) {
    items.push({
      key: 'java',
      icon: <Coffee className="text-warning" />,
      title: `Minecraft ${mc} needs Java ${needed}`,
      detail: downloading
        ? `Downloading Java ${needed}${downloading.total ? `: ${Math.round((downloading.received / downloading.total) * 100)}%` : '…'}`
        : 'Download it now, or Play gets it by itself. It’s Temurin from Adoptium, for Apple silicon.',
      action: downloading ? undefined : { label: `Download Java ${needed}`, run: () => void launcher.installJava(needed) }
    })
  } else if (javas && javas.length > 0 && !javas.some((j) => j.arch === 'arm64')) {
    items.push({
      key: 'rosetta',
      icon: <AlertTriangle className="text-warning" />,
      title: 'Only x86_64 Java is installed',
      detail: 'Minecraft will run under Rosetta 2. A native arm64 JDK is noticeably faster.',
      action: { label: 'Java settings', run: () => openAppSettings('java') }
    })
  }
  if (versions?.offline) {
    items.push({
      key: 'offline',
      icon: <WifiOff className="text-fg-2" />,
      title: 'Mojang can’t be reached',
      detail: 'Versions you’ve already played still launch. New ones need a connection.',
      action: { label: 'Try again', run: launcher.refreshVersions }
    })
  }

  if (!items.length) return null
  return (
    <Panel title="Needs attention" meta={items.length > 1 ? `${items.length} things` : undefined} flush>
      <div className="divide-y divide-separator">
        {items.map((item) => (
          <div key={item.key} className="flex items-center gap-3.5 px-4 py-3">
            <span className="[&_svg]:size-[18px]">{item.icon}</span>
            <div className="min-w-0 flex-1">
              <div className="text-base font-medium">{item.title}</div>
              <div className="text-sm text-fg-3">{item.detail}</div>
            </div>
            {item.action && (
              <Button size="sm" onClick={item.action.run}>
                {item.action.label}
              </Button>
            )}
          </div>
        ))}
      </div>
    </Panel>
  )
}

// ----------------------------------------------------------------- console

function ConsolePanel({ launcher, onNavigate }: { launcher: Launcher; onNavigate: (v: View) => void }) {
  // The new look stretches the console down its column, so it shows more of the log.
  const newLook = useNewLook()
  const tail = launcher.lines.slice(newLook ? -40 : -9)
  return (
    <Panel
      className="ms-console"
      title="Console"
      meta={launcher.game.running ? `pid ${launcher.game.game?.pid}` : undefined}
      action={
        <Button variant="ghost" size="sm" onClick={() => onNavigate('console')}>
          Open console
        </Button>
      }
    >
      <div
        className="ms-console-well selectable min-h-[150px] rounded-[10px] well px-1 py-2 font-mono"
        style={{ fontSize: 'calc(var(--console-size) - 1px)', lineHeight: '1.6' }}
      >
        {tail.length === 0 ? (
          <p className="px-1.5 font-sans text-sm text-fg-3">Launcher and game messages show up here.</p>
        ) : (
          tail.map((l) => <GameLogRow key={l.id} line={l} truncate />)
        )}
      </div>
    </Panel>
  )
}

// ----------------------------------------------------------------- account

function AccountPanel({ launcher, onNavigate, onNewAccount }: Pick<Props, 'launcher' | 'onNavigate' | 'onNewAccount'>) {
  const p = launcher.activeProfile
  return (
    <Panel
      title="Account"
      meta="offline"
      action={
        <Button variant="ghost" size="sm" onClick={() => onNavigate('accounts')}>
          All accounts
        </Button>
      }
      flush
    >
      {p ? (
        <div className="px-1.5 pb-1.5">
          <div className="flex h-12 items-center gap-3 rounded-[10px] pl-2.5 pr-1">
            <AccountAvatar name={p.username} size={30} />
            <div className="min-w-0 flex-1 leading-tight">
              <div className="selectable truncate text-base font-medium">{p.username}</div>
              <div className="text-xs text-fg-3">Offline account</div>
            </div>
          </div>
          <div className="group flex h-11 items-center gap-3 rounded-[10px] pl-2.5 pr-1 hover:bg-hover">
            <div className="min-w-0 flex-1 leading-tight">
              <div className="text-xs text-fg-3">UUID</div>
              <div className="selectable truncate font-mono text-sm">{p.uuid}</div>
            </div>
            <span className="opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
              <CopyButton value={p.uuid} label="Copy UUID" small />
            </span>
          </div>
        </div>
      ) : (
        <button
          onClick={onNewAccount}
          className="flex w-full items-center justify-between gap-2 px-4 pb-3 text-left text-sm text-fg-2 transition-colors hover:text-fg"
        >
          Add an offline account
          <ArrowRight className="size-3.5" />
        </button>
      )}
    </Panel>
  )
}

// ----------------------------------------------------------------- servers

/** Your servers, with a one-click way in: Play joins a running one, Start and play boots it first. */
function ServersPanel({ onOpenServer, onNewServer }: Pick<Props, 'onOpenServer' | 'onNewServer'>) {
  const { servers, loaded } = useServersContext()
  const engine = useEngineStatus()
  const known = loaded || engine?.hasServers === false

  if (known && servers.length === 0) {
    return (
      <Panel title="Servers" flush>
        <button onClick={onNewServer} className="group flex w-full items-center gap-3 px-4 pb-4 pt-0.5 text-left">
          <BlockIcon kind="paper" size={34} />
          <div className="min-w-0 flex-1 leading-tight">
            <div className="text-base font-medium">Host your own server</div>
            <div className="text-sm text-fg-3">Play with friends on a world that runs on this Mac.</div>
          </div>
          <ArrowRight className="size-3.5 text-fg-3 transition-colors group-hover:text-fg" />
        </button>
      </Panel>
    )
  }

  const shown = [...servers].sort((a, b) => Number(b.state.status === 'running') - Number(a.state.status === 'running')).slice(0, 4)
  return (
    <Panel
      title="Servers"
      meta={loaded ? `${servers.filter((s) => s.state.status === 'running').length} running` : undefined}
      action={
        <Button variant="ghost" size="sm" onClick={onNewServer}>
          New server
        </Button>
      }
      flush
    >
      {!loaded ? (
        <p className="flex items-center gap-2 px-4 pb-4 text-sm text-fg-3">
          <Loader2 className="size-3.5 animate-spin" /> Loading servers…
        </p>
      ) : (
        <ul className="px-1.5 pb-1.5">
          {shown.map((s) => (
            <li key={s.config.id} className="flex h-12 items-center gap-2.5 rounded-[10px] pl-2.5 pr-1 hover:bg-hover">
              <button onClick={() => onOpenServer(s.config.id)} className="flex min-w-0 flex-1 items-center gap-2.5 text-left" title="Open server">
                <ServerAvatar id={s.config.id} kind={s.config.kind} iconVersion={s.iconVersion} size={28} status={s.state.status} />
                <span className="min-w-0 flex-1 leading-tight">
                  <span className="block truncate text-base font-medium">{s.config.name}</span>
                  <span className="block truncate text-xs text-fg-3" title={SERVER_STATUS[s.state.status].label}>
                    {KIND_TECH[s.config.kind]} {s.config.version}
                  </span>
                </span>
              </button>
              <PlayOnServerButton server={s} size="sm" />
            </li>
          ))}
        </ul>
      )}
    </Panel>
  )
}

// ----------------------------------------------------------------- details

function Details({ launcher }: { launcher: Launcher }) {
  const { settings, javas, system } = launcher
  const java = settings?.javaPath
    ? (javas?.find((j) => j.path === settings.javaPath) ?? null)
    : null
  const arm = javas?.filter((j) => j.arch === 'arm64') ?? []
  const javaText = settings?.javaPath
    ? java
      ? `Java ${java.major} · ${java.arch}`
      : 'Custom'
    : javas
      ? arm.length
        ? `Automatic · ${arm.map((j) => j.major).join(', ')}`
        : 'Automatic'
      : '…'

  return (
    <Panel
      title="Details"
      action={
        <Button variant="ghost" size="sm" onClick={() => openAppSettings('game')}>
          Settings
        </Button>
      }
    >
      <dl className="flex flex-col">
        <Fact label="Java">{javaText}</Fact>
        <Fact label="Memory">{settings ? `${formatMemory(settings.minMemoryMb)} – ${formatMemory(settings.maxMemoryMb)}` : '…'}</Fact>
        <Fact label="Native LWJGL">{settings?.patchLwjglArm64 ? 'On for 1.13–1.18' : 'Off'}</Fact>
        <Fact label="Downloads">{settings ? `${settings.concurrency} at once` : '…'}</Fact>
        <Fact label="Game folder">
          <button
            className="inline-flex max-w-full items-center gap-1.5 truncate text-fg transition-colors hover:text-accent"
            onClick={() => api.openFolder('game')}
            title="Show in Finder"
          >
            <FolderOpen className="size-3.5 shrink-0 text-fg-3" />
            <span className="truncate">{settings?.gameDir ? tildify(settings.gameDir) : 'Default'}</span>
          </button>
        </Fact>
        <Fact label="Mac">{system ? `${system.arch === 'arm64' ? 'Apple Silicon' : system.arch} · ${formatMemory(system.totalMemoryMb)}` : '…'}</Fact>
      </dl>
    </Panel>
  )
}
