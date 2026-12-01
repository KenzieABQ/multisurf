import { useCallback, useEffect, useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { Toaster } from 'sonner'
import type { Section, ServerSummary } from '@shared/types'
import { ChromeContext } from '@/components/chrome'
import { LaunchControls, gameStatus } from '@/components/LaunchControls'
import { confirmed, OverlayHosts } from '@/components/overlays'
import { ServerControls } from '@/components/ServerControls'
import { useJoinServer } from '@/components/ServerPlay'
import { Sidebar, type Mode } from '@/components/Sidebar'
import { TooltipProvider } from '@/components/ui/tooltip'
import { isTauri } from '@/lib/api'
import { resolvedTheme, useAppearance } from '@/lib/appearance'
import { useEngineStatus } from '@/lib/engine-status'
import { LauncherContext } from '@/lib/launcher-context'
import { ServersProvider, useServersContext } from '@/lib/servers-context'
import { ADDON_NOUN } from '@/lib/status'
import { useLauncher, type Launcher, type View } from '@/lib/useLauncher'
import { cn } from '@/lib/utils'
import { AccountsPage, NEW_ACCOUNT_EVENT } from '@/screens/AccountsPage'
import { GameConsolePage } from '@/screens/GameConsolePage'
import { LauncherSettingsPage } from '@/screens/LauncherSettingsPage'
import { PlayPage } from '@/screens/PlayPage'
import { AddonsPage } from '@/screens/servers/AddonsPage'
import { BackupsPage } from '@/screens/servers/BackupsPage'
import { ConsolePage } from '@/screens/servers/ConsolePage'
import { FilesPage } from '@/screens/servers/FilesPage'
import { NetworkPage } from '@/screens/servers/NetworkPage'
import { NewServerWizard } from '@/screens/servers/NewServerWizard'
import { OverviewPage } from '@/screens/servers/OverviewPage'
import { PlayersPage } from '@/screens/servers/PlayersPage'
import { SettingsPage } from '@/screens/servers/SettingsPage'
import { WorldPage } from '@/screens/servers/WorldPage'
import { VersionsPage } from '@/screens/VersionsPage'

const KEYS = { mode: 'mode', collapsed: 'sidebar-collapsed', server: 'selected-server' }
const PLAY_KEYS: Record<string, View> = { '1': 'play', '2': 'versions', '3': 'console', '4': 'accounts' }
const SERVER_KEYS: Record<string, Section> = { '1': 'overview', '2': 'console', '3': 'players', '4': 'world', '5': 'addons', '6': 'backups', '7': 'network', '8': 'files' }

export default function App() {
  const launcher = useLauncher()
  const engine = useEngineStatus()
  const [mode, setMode] = useState<Mode>(() => (localStorage.getItem(KEYS.mode) === 'servers' ? 'servers' : 'play'))
  const [visitedServers, setVisitedServers] = useState(mode === 'servers')
  // The engine starts only when servers are wanted: the Servers side was opened, or some exist.
  const serversActive = visitedServers || !!engine?.hasServers || !!engine?.running

  const changeMode = useCallback((m: Mode) => {
    localStorage.setItem(KEYS.mode, m)
    if (m === 'servers') setVisitedServers(true)
    setMode(m)
  }, [])

  return (
    <LauncherContext.Provider value={launcher}>
      <ServersProvider active={serversActive}>
        <Shell launcher={launcher} mode={mode} onMode={changeMode} />
      </ServersProvider>
    </LauncherContext.Provider>
  )
}

interface Creating {
  initialVersion?: string
}

function Shell({ launcher, mode, onMode }: { launcher: Launcher; mode: Mode; onMode: (m: Mode) => void }) {
  const appearance = useAppearance()
  const { servers, loaded, upsert } = useServersContext()
  const [playView, setPlayView] = useState<View>('play')
  const [section, setSection] = useState<Section>('overview')
  const [serverId, setServerId] = useState<string | null>(() => localStorage.getItem(KEYS.server))
  const [creating, setCreating] = useState<Creating | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem(KEYS.collapsed) === '1')

  // Keep a valid server selected as servers load or get deleted.
  useEffect(() => {
    if (!loaded) return
    if (serverId && servers.some((s) => s.config.id === serverId)) return
    setServerId(servers[0]?.config.id ?? null)
  }, [loaded, servers, serverId])
  useEffect(() => {
    if (serverId) localStorage.setItem(KEYS.server, serverId)
  }, [serverId])

  const current = servers.find((s) => s.config.id === serverId) ?? null
  const visibleSection: Section = section === 'addons' && current && !ADDON_NOUN[current.config.kind] ? 'overview' : section

  const toggleSidebar = useCallback(() => {
    setCollapsed((c) => {
      localStorage.setItem(KEYS.collapsed, c ? '0' : '1')
      return !c
    })
  }, [])

  const goPlay = useCallback(
    (v: View) => {
      onMode('play')
      setSettingsOpen(false)
      setPlayView(v)
    },
    [onMode]
  )
  const goSection = useCallback(
    (s: Section) => {
      onMode('servers')
      setSettingsOpen(false)
      setCreating(null)
      setSection(s)
    },
    [onMode]
  )
  const openServer = useCallback(
    (id: string) => {
      setServerId(id)
      goSection('overview')
    },
    [goSection]
  )
  const newServer = useCallback(
    (initialVersion?: string) => {
      onMode('servers')
      setSettingsOpen(false)
      setCreating({ initialVersion })
    },
    [onMode]
  )
  const newAccount = useCallback(() => {
    goPlay('accounts')
    requestAnimationFrame(() => window.dispatchEvent(new Event(NEW_ACCOUNT_EVENT)))
  }, [goPlay])

  // The menu bar icon's "Show in Multisurf" and "Play on This Server".
  const { join } = useJoinServer()
  const serversRef = useRef(servers)
  serversRef.current = servers
  useEffect(() => {
    if (!isTauri) return
    const un = listen<{ id: string; play: boolean }>('show-server', (e) => {
      openServer(e.payload.id)
      const server = serversRef.current.find((s) => s.config.id === e.payload.id)
      if (e.payload.play && server) void join(server)
    })
    return () => void un.then((f) => f())
  }, [openServer, join])

  // Quitting with servers running: ask, then let Rust stop them cleanly.
  useEffect(() => {
    if (!isTauri) return
    const un = listen('confirm-quit', async () => {
      const ok = await confirmed({
        title: 'Stop your servers and quit?',
        detail: 'Running servers will save their worlds and stop. This can take a few seconds.',
        confirmLabel: 'Stop and Quit'
      })
      if (ok) await invoke('quit_app')
    })
    return () => void un.then((f) => f())
  }, [])

  // Keyboard shortcuts: each side keeps the ones its original app had.
  const latest = useRef({ launcher, mode, current, creating })
  latest.current = { launcher, mode, current, creating }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const { launcher: l, mode: m, current: server } = latest.current
      const key = e.key.toLowerCase()
      const digit = /^Digit(\d)$/.exec(e.code)?.[1]
      if (e.metaKey && e.ctrlKey && key === 's') return void (e.preventDefault(), toggleSidebar())
      if (e.metaKey && e.altKey && (digit === '1' || digit === '2')) return void (e.preventDefault(), onMode(digit === '1' ? 'play' : 'servers'))
      if (!e.metaKey || e.ctrlKey || e.altKey) return
      const stop = () => e.preventDefault()
      if (key === 'f') return void (stop(), window.dispatchEvent(new Event('multisurf:find')))
      if (key === 'n') return void (stop(), m === 'play' ? newAccount() : newServer())
      if (key === ',' && (m === 'play' || e.shiftKey)) return void (stop(), setSettingsOpen(true))
      if (m === 'play') {
        if (digit && PLAY_KEYS[digit] && !e.shiftKey) return void (stop(), goPlay(PLAY_KEYS[digit]))
        if (key === 'r' && !e.shiftKey) {
          stop()
          if (gameStatus(l) === 'ready' && l.selectedVersion && l.activeProfile) void l.launch(l.selectedVersion)
        } else if (key === '.') {
          stop()
          if (l.game.running) void l.stop()
        }
        return
      }
      if (digit && SERVER_KEYS[digit] && !e.shiftKey) return void (stop(), goSection(SERVER_KEYS[digit]))
      if (key === ',') return void (stop(), goSection('settings'))
      if (!server || latest.current.creating) return
      const id = server.config.id
      if (key === 'r') {
        stop()
        void (e.shiftKey ? window.api.restartServer(id) : window.api.startServer(id)).catch(() => {})
      } else if (key === '.') {
        stop()
        void window.api.stopServer(id).catch(() => {})
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [toggleSidebar, onMode, newAccount, newServer, goPlay, goSection])

  const onCreated = (server: ServerSummary) => {
    upsert(server)
    setServerId(server.config.id)
    setSection('overview')
    setCreating(null)
  }

  const gameControls = <LaunchControls launcher={launcher} />
  const crumb = settingsOpen
    ? undefined
    : mode === 'servers'
      ? !creating && current && visibleSection !== 'overview'
        ? current.config.name
        : undefined
      : playView === 'console' && launcher.selectedVersion
        ? launcher.selectedVersion
        : undefined

  let page: React.ReactNode
  if (settingsOpen) {
    page = <LauncherSettingsPage launcher={launcher} actions={mode === 'play' ? gameControls : current ? <ServerControls server={current} /> : null} />
  } else if (mode === 'play') {
    page =
      playView === 'play' ? (
        <PlayPage launcher={launcher} onNavigate={goPlay} onNewAccount={newAccount} onOpenServer={openServer} onNewServer={() => newServer()} />
      ) : playView === 'versions' ? (
        <VersionsPage launcher={launcher} actions={gameControls} onNavigate={goPlay} onHostServer={(v) => newServer(v)} />
      ) : playView === 'console' ? (
        <GameConsolePage launcher={launcher} actions={gameControls} />
      ) : (
        <AccountsPage launcher={launcher} actions={gameControls} />
      )
  } else if (!loaded) {
    page = (
      <div data-tauri-drag-region className="flex h-full items-center justify-center gap-2 text-base text-fg-3">
        <Loader2 className="size-4 animate-spin" />
        Starting the server engine…
      </div>
    )
  } else if (creating || servers.length === 0) {
    page = (
      <NewServerWizard
        key={creating?.initialVersion ?? 'new'}
        firstServer={servers.length === 0}
        initialVersion={creating?.initialVersion}
        onCancel={servers.length ? () => setCreating(null) : undefined}
        onCreated={onCreated}
      />
    )
  } else if (current) {
    page = <ServerPage key={`${current.config.id}-${visibleSection}`} server={current} section={visibleSection} onNavigate={goSection} />
  }

  return (
    <TooltipProvider>
      <ChromeContext.Provider
        value={{
          sidebarCollapsed: collapsed,
          toggleSidebar,
          crumb,
          onCrumb: () => (mode === 'servers' ? goSection('overview') : goPlay('play'))
        }}
      >
        <div className="flex h-full">
          <div className={cn('h-full shrink-0 overflow-hidden transition-[width] duration-200 ease-out', collapsed ? 'w-0' : 'w-[264px]')}>
            <Sidebar
              mode={mode}
              onMode={(m) => {
                setSettingsOpen(false)
                onMode(m)
              }}
              launcher={launcher}
              playView={playView}
              onPlayView={goPlay}
              servers={servers}
              currentServer={current}
              section={visibleSection}
              onSection={goSection}
              onSelectServer={openServer}
              creatingServer={!!creating || (loaded && servers.length === 0)}
              onNewServer={() => newServer()}
              onNewAccount={newAccount}
              settingsOpen={settingsOpen}
              onSettings={() => setSettingsOpen(true)}
            />
          </div>
          <main className="relative flex min-w-0 flex-1 flex-col">{page}</main>
        </div>
      </ChromeContext.Provider>
      <OverlayHosts />
      <Toaster
        theme={resolvedTheme(appearance)}
        position="bottom-center"
        gap={8}
        toastOptions={{
          classNames: {
            toast:
              '!bg-menu !border-0 !shadow-[0_0_0_0.5px_rgb(var(--tint-rgb)/0.14),0_12px_32px_var(--drop-strong)] !text-fg !font-sans !text-base !py-3 !px-4 !rounded-[12px] !w-auto !min-w-0 !mx-auto',
            error: '!text-danger'
          }
        }}
      />
    </TooltipProvider>
  )
}

/** Multisurf's per-server pages. */
function ServerPage({ server, section, onNavigate }: { server: ServerSummary; section: Section; onNavigate: (s: Section) => void }) {
  const controls = <ServerControls server={server} />
  switch (section) {
    case 'overview':
      return <OverviewPage server={server} onNavigate={onNavigate} />
    case 'console':
      return <ConsolePage server={server} controls={controls} />
    case 'players':
      return <PlayersPage server={server} controls={controls} />
    case 'settings':
      return <SettingsPage server={server} controls={controls} />
    case 'world':
      return <WorldPage server={server} controls={controls} />
    case 'addons':
      return <AddonsPage server={server} controls={controls} />
    case 'backups':
      return <BackupsPage server={server} controls={controls} />
    case 'network':
      return <NetworkPage server={server} controls={controls} />
    case 'files':
      return <FilesPage server={server} controls={controls} onNavigate={onNavigate} />
  }
}
