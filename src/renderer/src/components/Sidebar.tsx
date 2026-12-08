import * as Menu from '@radix-ui/react-dropdown-menu'
import {
  ArrowUpCircle,
  Archive,
  Blocks,
  Boxes,
  Compass,
  Loader2,
  Check,
  ChevronRight,
  ChevronsUpDown,
  Cog,
  FolderOpen,
  Gamepad2,
  Globe2,
  Laptop,
  LayoutGrid,
  Layers,
  Network,
  Plus,
  Puzzle,
  Server,
  Settings2,
  SquareTerminal,
  Users
} from 'lucide-react'
import * as Tooltip from '@radix-ui/react-tooltip'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { isPluginKind, type Section, type ServerSummary } from '@shared/types'
import { ADDON_NOUN, KIND_TECH, STATUS } from '@/lib/status'
import type { Launcher, View } from '@/lib/useLauncher'
import { useUpdates } from '@/lib/updates'
import { roleLabel, setTarget, useAccess, useRemoteMacs, useTarget, type RemoteMac } from '@/lib/remote'
import { openAppSettings } from '@/screens/servers/AppSettingsDialog'
import { cn, formatMemory, formatUptime } from '@/lib/utils'
import { useScrollFade } from '@/lib/scroll-fade'
import { confirmed } from './overlays'
import { HistoryButtons, SidebarToggle, Wordmark } from './chrome'
import { ServerAvatar } from './icons'
import { NightSky } from './NightSky'
import { Segmented } from './ui/segmented'
import { Tip } from './ui/tooltip'
import { AccountAvatar } from './version-icons'

export type Mode = 'play' | 'servers'

interface Props {
  mode: Mode
  onMode: (mode: Mode) => void
  launcher: Launcher
  playView: View
  onPlayView: (view: View) => void
  servers: ServerSummary[]
  currentServer: ServerSummary | null
  section: Section
  onSection: (section: Section) => void
  onSelectServer: (id: string) => void
  creatingServer: boolean
  onNewServer: () => void
  onNewAccount: () => void
  settingsOpen: boolean
  onSettings: () => void
  /** The instance the Library shows; null for the list. */
  libraryInstance: string | null
  onLibraryInstance: (id: string | null) => void
  /** The folder Play's Files shows. */
  filesScope: string
  onFilesScope: (scope: string) => void
}

interface NavChild {
  id: string
  label: string
  icon?: ReactNode
}

interface NavItem<T> {
  id: T
  label: string
  icon: ReactNode
  shortcut: string
  badge?: ReactNode
  /** A heading shown above the first item of each group. */
  group?: string
  /** One line on what the page is for, in its tooltip. */
  hint?: string
  /** The page's sections, shown as a tree under it. */
  children?: NavChild[]
  /** Which child is showing, when the page is. */
  activeChild?: string | null
  onChild?: (id: string) => void
}

/**
 * One sidebar for both halves of the app. A mode switch at the top picks Play (the
 * launcher) or Servers (Multisurf); the card below it switches accounts or servers,
 * and a status line at the foot shows what the other half is doing.
 */
export function Sidebar(p: Props) {
  const { launcher, mode, servers } = p
  const running = servers.filter((s) => s.state.status === 'running' || s.state.status === 'starting')

  return (
    <aside className="ms-sidebar relative flex h-full w-full flex-col border-r border-line">
      <NightSky className="absolute inset-x-0 top-0 h-[150px]" />
      <div
        data-tauri-drag-region
        className="relative flex h-[var(--titlebar-h)] shrink-0 items-center gap-1 pl-[var(--traffic-w)] pr-2 transition-[padding] duration-200"
      >
        <SidebarToggle />
        <HistoryButtons />
      </div>
      {/* The name gets a row of its own under the window buttons, so it's never cut off. */}
      <div data-tauri-drag-region className="relative px-4 pb-3 pt-0.5">
        <Wordmark />
      </div>

      <div className="relative px-3 pt-1">
        <Segmented
          label="Mode"
          value={mode}
          onValueChange={p.onMode}
          className="w-full bg-tint/[0.06] backdrop-blur-sm [&>button]:flex-1 [&>button]:justify-center [&_svg]:size-3.5"
          options={[
            { value: 'play', label: 'Play', icon: <Gamepad2 /> },
            { value: 'servers', label: 'Servers', icon: <Server /> }
          ]}
        />
      </div>

      <div className="relative mt-3 px-3">
        {mode === 'play' ? (
          <AccountSwitcher launcher={launcher} onNew={p.onNewAccount} />
        ) : (
          <>
            <MacSwitcher />
            <ServerSwitcher servers={servers} current={p.creatingServer ? null : p.currentServer} onSelect={p.onSelectServer} onNew={p.onNewServer} />
          </>
        )}
      </div>

      {mode === 'play' ? <PlayNav {...p} /> : p.currentServer && !p.creatingServer ? <ServerNav {...p} server={p.currentServer} /> : null}

      <div className="relative mt-auto flex flex-col gap-0.5 px-3 pb-3">
        <UpdateLink servers={servers} />
        {mode === 'play' && running.length > 0 && (
          <CrossLink
            icon={
              running.length === 1 ? (
                <ServerAvatar id={running[0].config.id} kind={running[0].config.kind} iconVersion={running[0].iconVersion} size={18} />
              ) : (
                <Server className="size-4 text-fg-2" />
              )
            }
            label={running.length === 1 ? `${running[0].config.name} is running` : `${running.length} servers running`}
            card={<ServersCard servers={running} onOpen={(id) => (p.onMode('servers'), p.onSelectServer(id))} />}
            onClick={() => {
              p.onMode('servers')
              if (running.length === 1) p.onSelectServer(running[0].config.id)
            }}
          />
        )}
        {mode === 'servers' && (launcher.game.running || launcher.game.launching) && (
          <CrossLink
            icon={
              launcher.game.running ? (
                <AccountAvatar name={launcher.game.game?.username ?? ''} size={18} />
              ) : (
                <Loader2 className="size-4 animate-spin text-fg-2" />
              )
            }
            label={launcher.game.running ? `Playing ${launcher.game.game?.version} as ${launcher.game.game?.username}` : 'Opening Minecraft…'}
            card={<GameCard launcher={launcher} />}
            onClick={() => {
              p.onMode('play')
              p.onPlayView('console')
            }}
          />
        )}
        <Tip content="Settings" shortcut={mode === 'servers' ? '⇧⌘,' : '⌘,'} side="right">
          <button
            onClick={p.onSettings}
            className={cn(
              'flex h-8 w-full items-center gap-3 rounded-lg px-2.5 text-left text-base transition-colors [&>svg]:size-[18px]',
              p.settingsOpen ? 'bg-selected text-fg [&>svg]:text-fg' : 'text-fg-2 hover:bg-hover hover:text-fg [&>svg]:text-fg-3'
            )}
          >
            <Cog />
            Settings
          </button>
        </Tip>
      </div>
    </aside>
  )
}

function NavList<T extends string>({
  items,
  selected,
  onSelect,
  label
}: {
  items: NavItem<T>[]
  selected: T | null
  onSelect: (id: T) => void
  label: string
}) {
  // Pages the user opened or closed by hand; the others follow whether they're showing.
  const [toggled, setToggled] = useState<Record<string, boolean>>({})
  const fade = useScrollFade<HTMLElement>()
  return (
    <nav ref={fade} className="scroll-fade relative mt-4 flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-3 pb-2" aria-label={label}>
      {items.map((item, index) => {
        const on = selected === item.id
        const kids = item.children ?? []
        const open = kids.length > 0 && (toggled[item.id] ?? on)
        const childOn = on && kids.some((c) => c.id === item.activeChild)
        const heading = item.group && item.group !== items[index - 1]?.group ? item.group : null
        return (
          <div key={item.id} className="flex flex-col gap-0.5">
            {heading && <div className="px-2.5 pb-1 pt-4 text-xs font-medium text-fg-3">{heading}</div>}
            <Tip
              content={
                item.hint ? (
                  <span className="flex max-w-[220px] flex-col gap-0.5">
                    <span className="font-medium">{item.label}</span>
                    <span className="text-fg-2">{item.hint}</span>
                  </span>
                ) : (
                  item.label
                )
              }
              shortcut={item.shortcut}
              side="right"
            >
              <button
                onClick={() => {
                  onSelect(item.id)
                  if (on && kids.length) setToggled((t) => ({ ...t, [item.id]: !open }))
                  else if (kids.length) setToggled((t) => ({ ...t, [item.id]: true }))
                }}
                aria-current={on && !childOn ? 'page' : undefined}
                aria-expanded={kids.length ? open : undefined}
                className={cn(
                  'group/nav flex h-8 shrink-0 items-center gap-3 rounded-lg px-2.5 text-left text-base transition-colors [&>svg]:size-[18px] [&>svg]:shrink-0',
                  on && !childOn
                    ? 'bg-selected text-fg [&>svg]:text-fg'
                    : on
                      ? 'font-medium text-fg hover:bg-hover [&>svg]:text-fg'
                      : 'text-fg-2 hover:bg-hover hover:text-fg [&>svg]:text-fg-3'
                )}
              >
                {item.icon}
                <span className="flex-1 truncate">{item.label}</span>
                {item.badge && <span className="text-sm font-normal text-fg-3">{item.badge}</span>}
                {kids.length > 0 && (
                  <span
                    role="presentation"
                    onClick={(e) => {
                      e.stopPropagation()
                      setToggled((t) => ({ ...t, [item.id]: !open }))
                    }}
                    className="-mr-1 flex size-5 items-center justify-center rounded text-fg-3 hover:bg-hover hover:text-fg"
                  >
                    <ChevronRight className={cn('size-3.5 transition-transform duration-150', open && 'rotate-90')} />
                  </span>
                )}
              </button>
            </Tip>
            {open && (
              <ul className="relative ml-[19px] flex flex-col gap-px border-l border-tint/[0.1] py-0.5 pl-2" aria-label={`${item.label} sections`}>
                {kids.map((child) => {
                  const active = on && child.id === item.activeChild
                  return (
                    <li key={child.id} className="relative">
                      {active && <span className="absolute -left-[9px] top-1.5 bottom-1.5 w-[2px] rounded-full bg-fg-2" aria-hidden="true" />}
                      <button
                        onClick={() => {
                          onSelect(item.id)
                          item.onChild?.(child.id)
                        }}
                        aria-current={active ? 'page' : undefined}
                        className={cn(
                          'flex h-7 w-full items-center gap-2 rounded-md px-2 text-left text-sm transition-colors [&>svg]:size-3.5 [&>svg]:shrink-0',
                          active ? 'bg-selected font-medium text-fg [&>svg]:text-fg' : 'text-fg-2 hover:bg-hover hover:text-fg [&>svg]:text-fg-3'
                        )}
                      >
                        {child.icon}
                        <span className="min-w-0 flex-1 truncate">{child.label}</span>
                      </button>
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
        )
      })}
    </nav>
  )
}

function PlayNav(p: Props) {
  const { launcher } = p
  const problems = launcher.lines.some((l) => l.stream === 'launcher' && l.text.startsWith('✖'))
  const installed = launcher.versions?.versions.filter((v) => v.installed).length
  const instances = launcher.instances ?? []
  const items: NavItem<View>[] = [
    { id: 'play', label: 'Play', icon: <Gamepad2 />, shortcut: '⌘1', hint: 'Pick a version or instance and start Minecraft.' },
    {
      id: 'library',
      label: 'Library',
      icon: <Boxes />,
      shortcut: '⌘2',
      hint: 'Instances: separate game folders with their own mods, worlds and settings.',
      badge: Object.keys(launcher.libraryJobs).length ? (
        <Loader2 className="size-3.5 animate-spin" aria-label="Installing" />
      ) : launcher.instances?.length ? (
        <span className="tabular-nums">{launcher.instances.length}</span>
      ) : null,
      children: instances.length ? [{ id: '', label: 'All instances' }, ...instances.map((i) => ({ id: i.id, label: i.name }))] : undefined,
      activeChild: p.libraryInstance ?? '',
      onChild: (id) => p.onLibraryInstance(id || null)
    },
    {
      id: 'discover',
      label: 'Discover',
      icon: <Compass />,
      shortcut: '⌘3',
      hint: 'Find modpacks, mods, resource packs and shaders.'
    },
    {
      id: 'versions',
      label: 'Versions',
      icon: <Layers />,
      shortcut: '⌘4',
      group: 'Manage',
      hint: 'Every Minecraft release and snapshot, and which are downloaded.',
      badge: installed ? <span className="tabular-nums">{installed}</span> : null
    },
    {
      id: 'files',
      label: 'Files',
      icon: <FolderOpen />,
      shortcut: '⌘5',
      group: 'Manage',
      hint: 'Worlds, screenshots, mods and logs in the game folders.',
      children: instances.length
        ? [
            { id: 'game:default', label: 'Game folder' },
            ...instances.map((i) => ({
              id: `game:instance:${i.id}`,
              label: i.name
            }))
          ]
        : undefined,
      activeChild: p.filesScope,
      onChild: p.onFilesScope
    },
    {
      id: 'console',
      label: 'Console',
      icon: <SquareTerminal />,
      shortcut: '⌘6',
      group: 'Manage',
      hint: 'What the game prints while it runs, and crash reports.',
      badge: launcher.game.running ? (
        <span className="size-1.5 rounded-full bg-success" aria-label="Game is running" />
      ) : problems ? (
        <span className="size-1.5 rounded-full bg-danger" aria-label="Has a problem" />
      ) : null
    },
    {
      id: 'accounts',
      label: 'Accounts',
      icon: <Users />,
      shortcut: '⌘7',
      group: 'Manage',
      hint: 'Microsoft and offline players, and their skins.',
      badge: launcher.store.profiles.length ? <span className="tabular-nums">{launcher.store.profiles.length}</span> : null
    }
  ]
  return <NavList label="Play sections" items={items} selected={p.settingsOpen ? null : p.playView} onSelect={p.onPlayView} />
}

/** Multisurf's server sections, unchanged. */
function ServerNav(p: Props & { server: ServerSummary }) {
  const { server } = p
  const addons = ADDON_NOUN[server.config.kind]
  // Files and settings hold everything about a server, so they need Admin on another Mac.
  const admin = useAccess().can('admin')
  const items: NavItem<Section>[] = [
    { id: 'overview', label: 'Overview', icon: <LayoutGrid />, shortcut: '⌘1', hint: 'Start and stop, how to join, and how the server is doing.' },
    {
      id: 'console',
      label: 'Console',
      icon: <SquareTerminal />,
      shortcut: '⌘2',
      hint: 'The live log, and a box to type server commands.',
      badge: server.state.problem ? <span className="size-1.5 rounded-full bg-danger" aria-label="Has a problem" /> : null
    },
    {
      id: 'players',
      label: 'Players',
      icon: <Users />,
      shortcut: '⌘3',
      hint: 'Who is online, operators, the whitelist and bans.',
      badge: server.players.online.length ? <span className="tabular-nums">{server.players.online.length}</span> : null
    },
    { id: 'world', label: 'World', icon: <Globe2 />, shortcut: '⌘4', group: 'Content', hint: 'The map: seed, difficulty, game rules, or a fresh world.' },
    ...(addons
      ? [
          {
            id: 'addons' as const,
            label: addons.title,
            icon: isPluginKind(server.config.kind) ? <Puzzle /> : <Blocks />,
            shortcut: '⌘5',
            group: 'Content',
            hint: `Install, update and turn off ${addons.title.toLowerCase()}.`
          }
        ]
      : []),
    { id: 'backups', label: 'Backups', icon: <Archive />, shortcut: '⌘6', group: 'Content', hint: 'Copies of the world to roll back to.' },
    { id: 'network', label: 'Network', icon: <Network />, shortcut: '⌘7', group: 'Setup', hint: 'Let friends outside your Wi-Fi join: tunnels and port forwarding.' },
    ...(admin
      ? [
          { id: 'files' as const, label: 'Files', icon: <FolderOpen />, shortcut: '⌘8', group: 'Setup', hint: 'Everything in the server folder, with an editor.' },
          {
            id: 'settings' as const,
            label: 'Server settings',
            icon: <Settings2 />,
            shortcut: '⌘,',
            group: 'Setup',
            hint: 'Name, version, memory, Java and server.properties.'
          }
        ]
      : [])
  ]
  return <NavList label="Server sections" items={items} selected={p.settingsOpen ? null : p.section} onSelect={p.onSection} />
}

/** "Update to 0.3.1": asks, then installs and restarts. Hidden until an update is found. */
function UpdateLink({ servers }: { servers: ServerSummary[] }) {
  const u = useUpdates()
  if (!u.available) return null
  const running = servers.filter((s) => s.state.status === 'running' || s.state.status === 'starting').length
  const pct = u.total ? Math.round((u.received / u.total) * 100) : null
  const go = async () => {
    const ok = await confirmed({
      title: `Update to Multisurf ${u.available!.version}?`,
      detail: `${running ? `Your running ${running === 1 ? 'server saves and stops' : 'servers save and stop'}, then ` : ''}Multisurf restarts in the new version.${u.available!.notes ? `\n\n${u.available!.notes.slice(0, 400)}` : ''}`,
      confirmLabel: 'Update and Restart'
    })
    if (ok) void u.install()
  }
  return (
    <button
      onClick={go}
      disabled={u.installing}
      className="mb-1 flex h-8 w-full items-center gap-2.5 rounded-lg bg-accent/15 px-2.5 text-left text-sm font-medium text-accent transition-colors hover:bg-accent/20 disabled:opacity-80"
    >
      {u.installing ? <Loader2 className="size-3.5 shrink-0 animate-spin" /> : <ArrowUpCircle className="size-3.5 shrink-0" />}
      <span className="min-w-0 flex-1 truncate">
        {u.installing ? (pct !== null && pct < 100 ? `Downloading ${pct}%` : 'Installing…') : `Update to ${u.available.version}`}
      </span>
    </button>
  )
}

/** What the other half of the app is doing. Hover for the details. */
function CrossLink({ icon, label, card, onClick }: { icon: ReactNode; label: string; card: ReactNode; onClick: () => void }) {
  return (
    <Tooltip.Root delayDuration={150}>
      <Tooltip.Trigger asChild>
        <button
          onClick={onClick}
          className="mb-1 flex h-8 w-full items-center gap-2.5 rounded-lg bg-tint/[0.04] px-2.5 text-left text-sm text-fg-2 transition-colors hover:bg-hover hover:text-fg"
        >
          <span className="flex size-[18px] shrink-0 items-center justify-center" aria-hidden="true">
            {icon}
          </span>
          <span className="min-w-0 flex-1 truncate">{label}</span>
        </button>
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content
          side="right"
          align="end"
          sideOffset={10}
          collisionPadding={8}
          className="z-50 w-[280px] animate-pop-in rounded-[var(--radius-menu)] bg-menu p-3 text-sm text-fg shadow-[0_0_0_0.5px_rgb(var(--tint-rgb)/0.14),0_16px_40px_var(--drop-strong)]"
        >
          {card}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  )
}

/** Re-renders every second while shown, for uptimes. */
function useNow(): number {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])
  return now
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <span className="text-fg-3">{label}</span>
      <span className="min-w-0 truncate text-right tabular-nums text-fg-2">{children}</span>
    </div>
  )
}

function ServersCard({ servers, onOpen, hint = true }: { servers: ServerSummary[]; onOpen: (id: string) => void; hint?: boolean }) {
  const now = useNow()
  return (
    <div className="flex flex-col gap-3">
      {servers.map((s) => {
        const online = s.players.online
        return (
          <div key={s.config.id} className="flex flex-col gap-1.5">
            <button className="flex items-center gap-2.5 text-left" onClick={() => onOpen(s.config.id)}>
              <ServerAvatar id={s.config.id} kind={s.config.kind} iconVersion={s.iconVersion} size={28} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-base font-semibold">{s.config.name}</span>
                <span className="block truncate text-fg-3">
                  {KIND_TECH[s.config.kind]} {s.config.version} · <span className={STATUS[s.state.status].text}>{STATUS[s.state.status].label}</span>
                </span>
              </span>
            </button>
            <Fact label="Players">
              {online.length} of {s.players.max}
              {online.length > 0 && ` · ${online.slice(0, 3).join(', ')}${online.length > 3 ? ` +${online.length - 3}` : ''}`}
            </Fact>
            {s.state.startedAt && <Fact label="Up for">{formatUptime(s.state.startedAt, now)}</Fact>}
            <Fact label="Address">localhost:{s.config.port}</Fact>
            <Fact label="Memory">{formatMemory(s.config.memoryMb)}</Fact>
          </div>
        )
      })}
      {hint && <p className="text-xs text-fg-3">Click to open {servers.length === 1 ? 'it' : 'Servers'}.</p>}
    </div>
  )
}

function GameCard({ launcher }: { launcher: Launcher }) {
  const now = useNow()
  const { game } = launcher
  // The launcher doesn't report a start time, so note when the game was first seen running.
  const since = useRef<number | null>(null)
  if (game.running && since.current === null) since.current = Date.now()
  if (!game.running) since.current = null
  const instance = launcher.selectedInstance
  return (
    <div className="flex flex-col gap-1.5">
      <div className="mb-1 flex items-center gap-2.5">
        <AccountAvatar name={game.game?.username ?? launcher.activeProfile?.username ?? ''} size={28} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-base font-semibold">{game.running ? `Minecraft ${game.game?.version}` : 'Opening Minecraft…'}</span>
          <span className="block truncate text-fg-3">{game.game?.username ?? launcher.activeProfile?.username}</span>
        </span>
      </div>
      {instance && <Fact label="Instance">{instance.name}</Fact>}
      {game.running && since.current && <Fact label="Playing for">{formatUptime(since.current, now)}</Fact>}
      {game.game?.pid && <Fact label="Process">{game.game.pid}</Fact>}
      <p className="mt-1 text-xs text-fg-3">Click to open the game console.</p>
    </div>
  )
}

const switcherClass =
  'group flex h-14 w-full items-center gap-3 rounded-xl bg-tint/[0.04] px-2.5 text-left outline-none ring-1 ring-tint/[0.08] backdrop-blur-sm transition-colors hover:bg-tint/[0.06] data-[state=open]:bg-tint/[0.08]'
const menuClass = 'z-50 animate-pop-in rounded-[var(--radius-menu)] bg-menu p-1 shadow-[0_0_0_0.5px_rgb(var(--tint-rgb)/0.14),0_16px_40px_var(--drop-strong)]'
const itemClass = 'flex items-center gap-2.5 rounded-md px-2 py-1.5 outline-none data-[highlighted]:bg-tint/[0.08]'

function NewItem({ label, shortcut, onSelect }: { label: string; shortcut: string; onSelect: () => void }) {
  return (
    <Menu.Item onSelect={onSelect} className={cn(itemClass, 'text-base')}>
      <span className="flex size-7 items-center justify-center text-fg-2">
        <Plus className="size-4" />
      </span>
      <span className="flex-1">{label}</span>
      <kbd className="font-sans text-sm text-fg-3">{shortcut}</kbd>
    </Menu.Item>
  )
}

function AccountSwitcher({ launcher, onNew }: { launcher: Launcher; onNew: () => void }) {
  const { store, activeProfile, game } = launcher
  return (
    <Menu.Root>
      <Menu.Trigger asChild>
        <button className={switcherClass} aria-label="Switch account">
          {activeProfile ? (
            <>
              <AccountAvatar name={activeProfile.username} size={34} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-base font-semibold">{activeProfile.username}</span>
                <span className="block truncate text-sm text-fg-3">{game.running ? `Playing ${game.game?.version}` : 'Offline account'}</span>
              </span>
            </>
          ) : (
            <>
              <span className="flex size-[34px] items-center justify-center rounded-lg bg-fill text-fg-2">
                <Plus className="size-4" />
              </span>
              <span className="flex-1 text-base font-semibold">Add an account</span>
            </>
          )}
          <ChevronsUpDown className="size-3.5 shrink-0 text-fg-3 group-hover:text-fg-2" aria-hidden="true" />
        </button>
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content align="start" sideOffset={4} className={cn(menuClass, 'w-[240px]')}>
          <Menu.Label className="px-2 pb-1 pt-1.5 text-sm font-medium text-fg-3">Offline accounts</Menu.Label>
          {store.profiles.map((p) => (
            <Menu.Item key={p.id} onSelect={() => launcher.selectProfile(p.id)} className={itemClass}>
              <AccountAvatar name={p.username} size={28} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-base font-medium">{p.username}</span>
                <span className="block truncate font-mono text-xs text-fg-3">{p.uuid.slice(0, 13)}…</span>
              </span>
              {store.activeId === p.id && <Check className="size-4 shrink-0 text-fg-2" aria-hidden="true" />}
            </Menu.Item>
          ))}
          {store.profiles.length > 0 && <Menu.Separator className="mx-2 my-1 h-px bg-separator" />}
          <NewItem label="New offline account…" shortcut="⌘N" onSelect={onNew} />
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  )
}

/** Multisurf's server switcher. */
function ServerSwitcher({
  servers,
  current,
  onSelect,
  onNew
}: {
  servers: ServerSummary[]
  current: ServerSummary | null
  onSelect: (id: string) => void
  onNew: () => void
}) {
  const [menuOpen, setMenuOpen] = useState(false)
  const active = current && current.state.status !== 'stopped'
  const { canCreate } = useAccess()
  return (
    <Menu.Root onOpenChange={setMenuOpen}>
      <Tooltip.Root delayDuration={300} open={menuOpen || !active ? false : undefined}>
        <Tooltip.Trigger asChild>
          <Menu.Trigger asChild>
            <button className={switcherClass} aria-label="Switch server">
              {current ? (
                <>
                  <ServerAvatar id={current.config.id} kind={current.config.kind} iconVersion={current.iconVersion} size={34} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-base font-semibold">{current.config.name}</span>
                    <span className="block truncate text-sm text-fg-3">
                      {KIND_TECH[current.config.kind]} {current.config.version}
                      {current.state.status !== 'stopped' && <span className={STATUS[current.state.status].text}> · {STATUS[current.state.status].label}</span>}
                    </span>
                  </span>
                </>
              ) : (
                <>
                  <span className="flex size-[34px] items-center justify-center rounded-lg bg-fill text-fg-2">
                    <Plus className="size-4" />
                  </span>
                  <span className="flex-1 text-base font-semibold">New server</span>
                </>
              )}
              <ChevronsUpDown className="size-3.5 shrink-0 text-fg-3 group-hover:text-fg-2" aria-hidden="true" />
            </button>
          </Menu.Trigger>
        </Tooltip.Trigger>
        <Tooltip.Portal>
          <Tooltip.Content
            side="right"
            align="start"
            sideOffset={10}
            collisionPadding={8}
            className="z-50 w-[280px] animate-pop-in rounded-[var(--radius-menu)] bg-menu p-3 text-sm text-fg shadow-[0_0_0_0.5px_rgb(var(--tint-rgb)/0.14),0_16px_40px_var(--drop-strong)]"
          >
            {current && <ServersCard servers={[current]} onOpen={() => {}} hint={false} />}
          </Tooltip.Content>
        </Tooltip.Portal>
      </Tooltip.Root>
      <Menu.Portal>
        <Menu.Content align="start" sideOffset={4} className={cn(menuClass, 'w-[320px]')}>
          <Menu.Label className="px-2 pb-1 pt-1.5 text-sm font-medium text-fg-3">Servers</Menu.Label>
          {servers.map((s) => {
            const online = s.players.online.length
            const detail =
              s.state.status === 'running' ? `${online} of ${s.players.max} online` : s.state.status === 'stopped' ? 'Stopped' : STATUS[s.state.status].label
            return (
              <Menu.Item key={s.config.id} onSelect={() => onSelect(s.config.id)} className={itemClass}>
                <ServerAvatar id={s.config.id} kind={s.config.kind} iconVersion={s.iconVersion} size={28} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-base font-medium">{s.config.name}</span>
                  <span className="block truncate text-sm text-fg-3">
                    {KIND_TECH[s.config.kind]} {s.config.version} · <span className={STATUS[s.state.status].text}>{detail}</span>
                  </span>
                </span>
                {current?.config.id === s.config.id && <Check className="size-4 shrink-0 text-fg-2" aria-hidden="true" />}
              </Menu.Item>
            )
          })}
          {servers.length > 0 && canCreate && <Menu.Separator className="mx-2 my-1 h-px bg-separator" />}
          {canCreate && <NewItem label="New server…" shortcut="⌘N" onSelect={onNew} />}
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  )
}

const MAC_DOT: Record<RemoteMac['state'], string> = { online: 'bg-success', connecting: 'bg-warning animate-pulse', offline: 'bg-fg-3' }

/** Which Mac's servers show. Hidden until this Mac is paired with another. */
function MacSwitcher() {
  const macs = useRemoteMacs()
  const target = useTarget()
  if (!macs.length) return null
  const current = macs.find((m) => m.id === target) ?? null
  return (
    <Menu.Root>
      <Menu.Trigger asChild>
        <button
          className="mb-2 flex h-8 w-full items-center gap-2 rounded-lg px-2.5 text-left text-sm text-fg-2 outline-none transition-colors hover:bg-hover hover:text-fg data-[state=open]:bg-selected"
          aria-label="Switch Mac"
        >
          <Laptop className="size-3.5 shrink-0 text-fg-3" />
          <span className="min-w-0 flex-1 truncate">
            {current ? current.name : 'This Mac'}
            {current && <span className="text-fg-3"> · {roleLabel(current.role)}</span>}
          </span>
          {current && <span className={cn('size-1.5 shrink-0 rounded-full', MAC_DOT[current.state])} aria-label={current.state} />}
          <ChevronsUpDown className="size-3.5 shrink-0 text-fg-3" aria-hidden="true" />
        </button>
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content align="start" sideOffset={4} className={cn(menuClass, 'w-[300px]')}>
          <Menu.Label className="px-2 pb-1 pt-1.5 text-sm font-medium text-fg-3">Servers on</Menu.Label>
          <Menu.Item onSelect={() => setTarget(null)} className={itemClass}>
            <span className="flex size-7 items-center justify-center rounded-md bg-fill text-fg-2">
              <Laptop className="size-4" />
            </span>
            <span className="flex-1 text-base font-medium">This Mac</span>
            {!target && <Check className="size-4 shrink-0 text-fg-2" aria-hidden="true" />}
          </Menu.Item>
          {macs.map((m) => (
            <Menu.Item key={m.id} onSelect={() => setTarget(m.id)} className={itemClass}>
              <span className="relative flex size-7 items-center justify-center rounded-md bg-fill text-fg-2">
                <Laptop className="size-4" />
                <span className={cn('absolute -bottom-0.5 -right-0.5 size-2 rounded-full ring-2 ring-menu', MAC_DOT[m.state])} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-base font-medium">{m.name}</span>
                <span className="block truncate text-sm text-fg-3">
                  {m.state === 'online' ? roleLabel(m.role) : m.state === 'connecting' ? 'Connecting…' : 'Can’t reach it'}
                </span>
              </span>
              {target === m.id && <Check className="size-4 shrink-0 text-fg-2" aria-hidden="true" />}
            </Menu.Item>
          ))}
          <Menu.Separator className="mx-2 my-1 h-px bg-separator" />
          <Menu.Item onSelect={() => openAppSettings('remote')} className={cn(itemClass, 'text-base')}>
            <span className="flex size-7 items-center justify-center text-fg-2">
              <Plus className="size-4" />
            </span>
            Remote access…
          </Menu.Item>
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  )
}
