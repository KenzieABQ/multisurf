import * as Menu from '@radix-ui/react-dropdown-menu'
import {
  ArrowUpCircle,
  Archive,
  Blocks,
  Boxes,
  Compass,
  Loader2,
  Check,
  ChevronsUpDown,
  Cog,
  FolderOpen,
  Gamepad2,
  Globe2,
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
import type { ReactNode } from 'react'
import type { Section, ServerSummary } from '@shared/types'
import { ADDON_NOUN, KIND_TECH, STATUS } from '@/lib/status'
import type { Launcher, View } from '@/lib/useLauncher'
import { useUpdates } from '@/lib/updates'
import { cn } from '@/lib/utils'
import { confirmed } from './overlays'
import { SidebarToggle, Wordmark } from './chrome'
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
}

interface NavItem<T> {
  id: T
  label: string
  icon: ReactNode
  shortcut: string
  badge?: ReactNode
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
    <aside className="relative flex h-full w-[264px] shrink-0 flex-col border-r border-tint/[0.11] bg-canvas">
      <NightSky className="absolute inset-x-0 top-0 h-[150px]" />
      <div data-tauri-drag-region className="relative flex h-[52px] shrink-0 items-center gap-1.5 pl-[80px] pr-3">
        <SidebarToggle />
        <Wordmark className="ml-0.5" />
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
          <ServerSwitcher servers={servers} current={p.creatingServer ? null : p.currentServer} onSelect={p.onSelectServer} onNew={p.onNewServer} />
        )}
      </div>

      {mode === 'play' ? <PlayNav {...p} /> : p.currentServer && !p.creatingServer ? <ServerNav {...p} server={p.currentServer} /> : null}

      <div className="relative mt-auto flex flex-col gap-0.5 px-3 pb-3">
        <UpdateLink servers={servers} />
        {mode === 'play' && running.length > 0 && (
          <CrossLink
            dot="bg-success"
            label={running.length === 1 ? `${running[0].config.name} is running` : `${running.length} servers running`}
            onClick={() => {
              p.onMode('servers')
              if (running.length === 1) p.onSelectServer(running[0].config.id)
            }}
          />
        )}
        {mode === 'servers' && (launcher.game.running || launcher.game.launching) && (
          <CrossLink
            dot={launcher.game.running ? 'bg-success' : 'bg-warning animate-pulse'}
            label={launcher.game.running ? `Playing ${launcher.game.game?.version} as ${launcher.game.game?.username}` : 'Opening Minecraft…'}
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
              p.settingsOpen ? 'bg-selected text-fg' : 'text-fg-2 hover:bg-hover hover:text-fg [&>svg]:text-fg-3'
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

function NavList<T extends string>({ items, selected, onSelect, label }: { items: NavItem<T>[]; selected: T | null; onSelect: (id: T) => void; label: string }) {
  return (
    <nav className="relative mt-4 flex flex-col gap-0.5 px-3" aria-label={label}>
      {items.map((item) => {
        const on = selected === item.id
        return (
          <Tip key={item.id} content={item.label} shortcut={item.shortcut} side="right">
            <button
              onClick={() => onSelect(item.id)}
              aria-current={on ? 'page' : undefined}
              className={cn(
                'flex h-8 items-center gap-3 rounded-lg px-2.5 text-left text-base transition-colors [&>svg]:size-[18px] [&>svg]:shrink-0',
                on ? 'bg-selected text-fg [&>svg]:text-fg' : 'text-fg-2 hover:bg-hover hover:text-fg [&>svg]:text-fg-3'
              )}
            >
              {item.icon}
              <span className="flex-1 truncate">{item.label}</span>
              {item.badge && <span className="text-sm text-fg-3">{item.badge}</span>}
            </button>
          </Tip>
        )
      })}
    </nav>
  )
}

function PlayNav(p: Props) {
  const { launcher } = p
  const problems = launcher.lines.some((l) => l.stream === 'launcher' && l.text.startsWith('✖'))
  const installed = launcher.versions?.versions.filter((v) => v.installed).length
  const items: NavItem<View>[] = [
    { id: 'play', label: 'Play', icon: <Gamepad2 />, shortcut: '⌘1' },
    {
      id: 'library',
      label: 'Library',
      icon: <Boxes />,
      shortcut: '⌘2',
      badge: Object.keys(launcher.libraryJobs).length ? (
        <Loader2 className="size-3.5 animate-spin" aria-label="Installing" />
      ) : launcher.instances?.length ? (
        <span className="tabular-nums">{launcher.instances.length}</span>
      ) : null
    },
    { id: 'discover', label: 'Discover', icon: <Compass />, shortcut: '⌘3' },
    { id: 'versions', label: 'Versions', icon: <Layers />, shortcut: '⌘4', badge: installed ? <span className="tabular-nums">{installed}</span> : null },
    {
      id: 'console',
      label: 'Console',
      icon: <SquareTerminal />,
      shortcut: '⌘5',
      badge: launcher.game.running ? (
        <span className="size-1.5 rounded-full bg-success" aria-label="Game is running" />
      ) : problems ? (
        <span className="size-1.5 rounded-full bg-danger" aria-label="Has a problem" />
      ) : null
    },
    { id: 'accounts', label: 'Accounts', icon: <Users />, shortcut: '⌘6', badge: launcher.store.profiles.length ? <span className="tabular-nums">{launcher.store.profiles.length}</span> : null }
  ]
  return <NavList label="Play sections" items={items} selected={p.settingsOpen ? null : p.playView} onSelect={p.onPlayView} />
}

/** Multisurf's server sections, unchanged. */
function ServerNav(p: Props & { server: ServerSummary }) {
  const { server } = p
  const addons = ADDON_NOUN[server.config.kind]
  const items: NavItem<Section>[] = [
    { id: 'overview', label: 'Overview', icon: <LayoutGrid />, shortcut: '⌘1' },
    {
      id: 'console',
      label: 'Console',
      icon: <SquareTerminal />,
      shortcut: '⌘2',
      badge: server.state.problem ? <span className="size-1.5 rounded-full bg-danger" aria-label="Has a problem" /> : null
    },
    {
      id: 'players',
      label: 'Players',
      icon: <Users />,
      shortcut: '⌘3',
      badge: server.players.online.length ? <span className="tabular-nums">{server.players.online.length}</span> : null
    },
    { id: 'world', label: 'World', icon: <Globe2 />, shortcut: '⌘4' },
    ...(addons ? [{ id: 'addons' as const, label: addons.title, icon: server.config.kind === 'paper' ? <Puzzle /> : <Blocks />, shortcut: '⌘5' }] : []),
    { id: 'backups', label: 'Backups', icon: <Archive />, shortcut: '⌘6' },
    { id: 'network', label: 'Network', icon: <Network />, shortcut: '⌘7' },
    { id: 'files', label: 'Files', icon: <FolderOpen />, shortcut: '⌘8' },
    { id: 'settings', label: 'Server settings', icon: <Settings2 />, shortcut: '⌘,' }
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

function CrossLink({ dot, label, onClick }: { dot: string; label: string; onClick: () => void }) {
  return (
    <button onClick={onClick} className="mb-1 flex h-8 w-full items-center gap-2.5 rounded-lg bg-tint/[0.04] px-2.5 text-left text-sm text-fg-2 transition-colors hover:bg-hover hover:text-fg">
      <span className={cn('size-2 shrink-0 rounded-full', dot)} aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate">{label}</span>
    </button>
  )
}

const switcherClass =
  'group flex h-14 w-full items-center gap-3 rounded-xl bg-tint/[0.04] px-2.5 text-left outline-none ring-1 ring-tint/[0.08] backdrop-blur-sm transition-colors hover:bg-tint/[0.06] data-[state=open]:bg-tint/[0.08]'
const menuClass =
  'z-50 animate-pop-in rounded-[var(--radius-menu)] bg-menu p-1 shadow-[0_0_0_0.5px_rgb(var(--tint-rgb)/0.14),0_16px_40px_var(--drop-strong)]'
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
              <span className="relative">
                <AccountAvatar name={activeProfile.username} size={34} />
                <span className={cn('absolute -bottom-0.5 -right-0.5 size-2.5 rounded-full ring-2 ring-canvas', game.running ? 'bg-success' : 'bg-fg-3')} aria-hidden="true" />
              </span>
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
function ServerSwitcher({ servers, current, onSelect, onNew }: { servers: ServerSummary[]; current: ServerSummary | null; onSelect: (id: string) => void; onNew: () => void }) {
  return (
    <Menu.Root>
      <Menu.Trigger asChild>
        <button className={switcherClass} aria-label="Switch server">
          {current ? (
            <>
              <ServerAvatar id={current.config.id} kind={current.config.kind} iconVersion={current.iconVersion} size={34} status={current.state.status} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-base font-semibold">{current.config.name}</span>
                <span className="block truncate text-sm text-fg-3">
                  {KIND_TECH[current.config.kind]} {current.config.version}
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
      <Menu.Portal>
        <Menu.Content align="start" sideOffset={4} className={cn(menuClass, 'w-[320px]')}>
          <Menu.Label className="px-2 pb-1 pt-1.5 text-sm font-medium text-fg-3">Servers</Menu.Label>
          {servers.map((s) => {
            const online = s.players.online.length
            const detail =
              s.state.status === 'running' ? `${online} of ${s.players.max} online` : s.state.status === 'stopped' ? 'Stopped' : STATUS[s.state.status].label
            return (
              <Menu.Item key={s.config.id} onSelect={() => onSelect(s.config.id)} className={itemClass}>
                <ServerAvatar id={s.config.id} kind={s.config.kind} iconVersion={s.iconVersion} size={28} status={s.state.status} />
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
          {servers.length > 0 && <Menu.Separator className="mx-2 my-1 h-px bg-separator" />}
          <NewItem label="New server…" shortcut="⌘N" onSelect={onNew} />
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  )
}
