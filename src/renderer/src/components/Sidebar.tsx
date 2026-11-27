import * as Menu from '@radix-ui/react-dropdown-menu'
import { Archive, Blocks, Check, ChevronsUpDown, Cog, FolderOpen, Globe2, LayoutGrid, Network, Plus, Puzzle, Settings2, SquareTerminal, Users } from 'lucide-react'
import type { ReactNode } from 'react'
import type { Section, ServerSummary } from '@shared/types'
import { ADDON_NOUN, KIND_TECH, STATUS } from '@/lib/status'
import { cn } from '@/lib/utils'
import { SidebarToggle, useChrome, Wordmark } from './chrome'
import { ServerAvatar } from './icons'
import { NightSky } from './NightSky'
import { Tip } from './ui/tooltip'

interface Props {
  servers: ServerSummary[]
  current: ServerSummary | null
  section: Section
  onSection: (section: Section) => void
  onSelectServer: (id: string) => void
  onNew: () => void
  creating: boolean
  appSettings: boolean
  onAppSettings: () => void
}

export function Sidebar({ servers, current, section, onSection, onSelectServer, onNew, creating, appSettings, onAppSettings }: Props) {
  const { fullScreen } = useChrome()
  const addons = current ? ADDON_NOUN[current.config.kind] : null
  const nav: { id: Section; label: string; icon: ReactNode; shortcut: string; badge?: ReactNode }[] = [
    { id: 'overview', label: 'Overview', icon: <LayoutGrid />, shortcut: '⌘1' },
    {
      id: 'console',
      label: 'Console',
      icon: <SquareTerminal />,
      shortcut: '⌘2',
      badge: current?.state.problem ? <span className="size-1.5 rounded-full bg-danger" aria-label="Has a problem" /> : null
    },
    {
      id: 'players',
      label: 'Players',
      icon: <Users />,
      shortcut: '⌘3',
      badge: current?.players.online.length ? <span className="tabular-nums">{current.players.online.length}</span> : null
    },
    { id: 'world', label: 'World', icon: <Globe2 />, shortcut: '⌘4' },
    ...(addons
      ? [{ id: 'addons' as const, label: addons.title, icon: current?.config.kind === 'paper' ? <Puzzle /> : <Blocks />, shortcut: '⌘5' }]
      : []),
    { id: 'backups', label: 'Backups', icon: <Archive />, shortcut: '⌘6' },
    { id: 'network', label: 'Network', icon: <Network />, shortcut: '⌘7' },
    { id: 'files', label: 'Files', icon: <FolderOpen />, shortcut: '⌘8' },
    { id: 'settings', label: 'Settings', icon: <Settings2 />, shortcut: '⌘,' }
  ]

  return (
    <aside className="relative flex h-full w-[264px] shrink-0 flex-col border-r border-tint/[0.11] bg-canvas">
      <NightSky className="absolute inset-x-0 top-0 h-[150px]" />
      {/* Room for the traffic lights, the sidebar toggle and the name. Also a handle to drag the window. */}
      <div className={cn('drag relative flex h-[52px] shrink-0 items-center gap-1.5 pr-3', fullScreen ? 'pl-3' : 'pl-[80px]')}>
        <SidebarToggle />
        <Wordmark className="ml-0.5" />
      </div>

      <div className="relative px-3 pt-1">
        <ServerSwitcher servers={servers} current={creating ? null : current} onSelect={onSelectServer} onNew={onNew} />
      </div>

      {current && !creating && (
        <nav className="relative mt-4 flex flex-col gap-0.5 px-3" aria-label="Server sections">
          {nav.map((item) => {
            const selected = !appSettings && section === item.id
            return (
              <Tip key={item.id} content={item.label} shortcut={item.shortcut} side="right">
              <button
                onClick={() => onSection(item.id)}
                aria-current={selected ? 'page' : undefined}
                className={cn(
                  'flex h-8 items-center gap-3 rounded-lg px-2.5 text-left text-base transition-colors [&>svg]:size-[18px] [&>svg]:shrink-0',
                  selected ? 'bg-selected text-fg [&>svg]:text-fg' : 'text-fg-2 hover:bg-hover hover:text-fg [&>svg]:text-fg-3'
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
      )}

      <div className="relative mt-auto px-3 pb-3">
        <Tip content="App settings" shortcut="⇧⌘," side="right">
          <button
            onClick={onAppSettings}
            className={cn(
              'flex h-8 w-full items-center gap-3 rounded-lg px-2.5 text-left text-base transition-colors [&>svg]:size-[18px]',
              appSettings ? 'bg-selected text-fg' : 'text-fg-2 hover:bg-hover hover:text-fg [&>svg]:text-fg-3'
            )}
          >
            <Cog />
            App settings
          </button>
        </Tip>
      </div>
    </aside>
  )
}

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
  return (
    <Menu.Root>
      <Menu.Trigger asChild>
        <button
          className="group flex h-14 w-full items-center gap-3 rounded-xl bg-tint/[0.04] px-2.5 text-left outline-none ring-1 ring-tint/[0.08] backdrop-blur-sm transition-colors hover:bg-tint/[0.06] data-[state=open]:bg-tint/[0.08]"
          aria-label="Switch server"
        >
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
        <Menu.Content
          align="start"
          sideOffset={4}
          className="z-50 w-[320px] animate-pop-in rounded-[var(--radius-menu)] bg-menu p-1 shadow-[0_0_0_0.5px_rgb(var(--tint-rgb)/0.14),0_16px_40px_var(--drop-strong)]"
        >
          <Menu.Label className="px-2 pb-1 pt-1.5 text-sm font-medium text-fg-3">Servers</Menu.Label>
          {servers.map((s) => {
            const online = s.players.online.length
            const detail =
              s.state.status === 'running'
                ? `${online} of ${s.players.max} online`
                : s.state.status === 'stopped'
                  ? 'Stopped'
                  : STATUS[s.state.status].label
            return (
              <Menu.Item
                key={s.config.id}
                onSelect={() => onSelect(s.config.id)}
                className="flex items-center gap-2.5 rounded-md px-2 py-1.5 outline-none data-[highlighted]:bg-tint/[0.08]"
              >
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
          <Menu.Separator className="mx-2 my-1 h-px bg-separator" />
          <Menu.Item
            onSelect={onNew}
            className="flex items-center gap-2.5 rounded-md px-2 py-1.5 text-base outline-none data-[highlighted]:bg-tint/[0.08]"
          >
            <span className="flex size-7 items-center justify-center text-fg-2">
              <Plus className="size-4" />
            </span>
            <span className="flex-1">New server…</span>
            <kbd className="font-sans text-sm text-fg-3">⌘N</kbd>
          </Menu.Item>
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  )
}
