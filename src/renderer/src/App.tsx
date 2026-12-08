import { useCallback, useEffect, useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { Toaster } from 'sonner'
import type { Section, ServerSummary } from '@shared/types'
import { setSubTab, subTabSnapshot, useSubTabs } from '@/lib/subtabs'
import { useNavHistory } from '@/lib/history'
import { ChromeContext } from '@/components/chrome'
import { LaunchControls, gameStatus } from '@/components/LaunchControls'
import { confirmed, OverlayHosts } from '@/components/overlays'
import { ServerControls } from '@/components/ServerControls'
import { useJoinServer } from '@/components/ServerPlay'
import { Sidebar, type Mode } from '@/components/Sidebar'
import { TooltipProvider } from '@/components/ui/tooltip'
import { isTauri } from '@/lib/api'
import { announceUpdated } from '@/lib/updates'
import { resolvedTheme, useAppearance } from '@/lib/appearance'
import { useEngineStatus } from '@/lib/engine-status'
import { setTarget, useAccess, useTarget } from '@/lib/remote'
import { LauncherContext } from '@/lib/launcher-context'
import { ServersProvider, useServersContext } from '@/lib/servers-context'
import { ADDON_NOUN } from '@/lib/status'
import { useLauncher, type Launcher, type View } from '@/lib/useLauncher'
import { cn } from '@/lib/utils'
import { AccountsPage, NEW_ACCOUNT_EVENT } from '@/screens/AccountsPage'
import { GameConsolePage } from '@/screens/GameConsolePage'
import { DiscoverPage } from '@/screens/DiscoverPage'
import { LibraryPage } from '@/screens/LibraryPage'
import { AppSettingsDialog, openAppSettings, useAppSettingsOpen } from '@/screens/servers/AppSettingsDialog'
import { PlayPage } from '@/screens/PlayPage'
import { AddonsPage } from '@/screens/servers/AddonsPage'
import { BackupsPage } from '@/screens/servers/BackupsPage'
import { ConsolePage } from '@/screens/servers/ConsolePage'
import { FilesPage } from '@/screens/servers/FilesPage'
import { getPrefs, useGameWindowPrefs } from '@/lib/game-window'
import { GameFilesPage } from '@/screens/GameFilesPage'
import { NetworkPage } from '@/screens/servers/NetworkPage'
import { NewServerWizard } from '@/screens/servers/NewServerWizard'
import { OverviewPage } from '@/screens/servers/OverviewPage'
import { PlayersPage } from '@/screens/servers/PlayersPage'
import { SettingsPage } from '@/screens/servers/SettingsPage'
import { WorldPage } from '@/screens/servers/WorldPage'
import { NothingShared, RemoteOffline } from '@/screens/servers/RemotePages'
import { VersionsPage } from '@/screens/VersionsPage'

const KEYS = {
  mode: 'mode',
  collapsed: 'sidebar-collapsed',
  server: 'selected-server',
  width: 'sidebar-width'
}
const WIDTH = { min: 272, max: 440, initial: 288 }
const PLAY_KEYS: Record<string, View> = {
  '1': 'play',
  '2': 'library',
  '3': 'discover',
  '4': 'versions',
  '5': 'files',
  '6': 'console',
  '7': 'accounts'
}
const SERVER_KEYS: Record<string, Section> = {
  '1': 'overview',
  '2': 'console',
  '3': 'players',
  '4': 'world',
  '5': 'addons',
  '6': 'backups',
  '7': 'network',
  '8': 'files'
}

export default function App() {
  const launcher = useLauncher()
  const version = launcher.system?.launcherVersion
  useEffect(() => {
    if (isTauri) announceUpdated(version)
  }, [version])
  const engine = useEngineStatus()
  const [mode, setMode] = useState<Mode>(() => {
    const start = getPrefs().startIn
    if (start !== 'last') return start
    return localStorage.getItem(KEYS.mode) === 'servers' ? 'servers' : 'play'
  })
  const [visitedServers, setVisitedServers] = useState(mode === 'servers')
  const target = useTarget()
  // The engine starts only when servers are wanted: the Servers side was opened, or some exist.
  // Another Mac's servers need no engine here.
  const serversActive = visitedServers || !!engine?.hasServers || !!engine?.running || target !== null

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
  const access = useAccess()
  const [playView, setPlayView] = useState<View>('play')
  const [filesScope, setFilesScope] = useState('game:default')
  useGameWindowPrefs(launcher, () => {
    onMode('play')
    setPlayView('console')
  })
  const [section, setSection] = useState<Section>('overview')
  const [serverId, setServerId] = useState<string | null>(() => localStorage.getItem(KEYS.server))
  const [creating, setCreating] = useState<Creating | null>(null)
  const settingsOpen = useAppSettingsOpen()
  /** The instance the Library shows (null: the list), and Discover's target. */
  const [libraryInstance, setLibraryInstance] = useState<string | null>(null)
  const [discoverTarget, setDiscoverTarget] = useState<string | null>(null)
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem(KEYS.collapsed) === '1')
  const [width, setWidth] = useState(() => clampWidth(Number(localStorage.getItem(KEYS.width)) || WIDTH.initial))
  const [resizing, setResizing] = useState(false)

  // Full screen has no traffic lights; styles.css drops the room kept for them.
  useEffect(() => window.api.onFullScreenChange?.((fs) => document.documentElement.toggleAttribute('data-fullscreen', fs)), [])

  // Back and forward (⌘[ and ⌘]) through pages, sections and servers.
  useSubTabs()
  const place = {
    mode,
    playView,
    section,
    serverId,
    libraryInstance,
    filesScope,
    sub: subTabSnapshot()
  }
  const history = useNavHistory(place, (to) => {
    for (const [k, v] of Object.entries(to.sub)) setSubTab(k, v)
    setPlayView(to.playView)
    setSection(to.section)
    if (to.serverId) setServerId(to.serverId)
    setLibraryInstance(to.libraryInstance)
    setFilesScope(to.filesScope)
    setCreating(null)
    onMode(to.mode)
  })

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
  const visibleSection: Section =
    (section === 'addons' && current && !ADDON_NOUN[current.config.kind]) || ((section === 'files' || section === 'settings') && !access.can('admin'))
      ? 'overview'
      : section

  const toggleSidebar = useCallback(() => {
    setCollapsed((c) => {
      localStorage.setItem(KEYS.collapsed, c ? '0' : '1')
      return !c
    })
  }, [])

  const goPlay = useCallback(
    (v: View) => {
      onMode('play')
      setPlayView(v)
    },
    [onMode]
  )
  const goSection = useCallback(
    (s: Section) => {
      onMode('servers')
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
      // The menu bar lists this Mac's servers.
      setTarget(null)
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
  const latest = useRef({ launcher, mode, current, creating, history, canCreate: access.canCreate, canModerate: access.can('moderator') })
  latest.current = { launcher, mode, current, creating, history, canCreate: access.canCreate, canModerate: access.can('moderator') }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const { launcher: l, mode: m, current: server } = latest.current
      const key = e.key.toLowerCase()
      const digit = /^Digit(\d)$/.exec(e.code)?.[1]
      if (e.metaKey && e.ctrlKey && key === 's') return void (e.preventDefault(), toggleSidebar())
      if (e.metaKey && e.altKey && (digit === '1' || digit === '2')) return void (e.preventDefault(), onMode(digit === '1' ? 'play' : 'servers'))
      if (!e.metaKey || e.ctrlKey || e.altKey) return
      const stop = () => e.preventDefault()
      if (key === '[' || key === 'arrowleft') {
        if (key === 'arrowleft' && isTyping(e)) return
        return void (stop(), latest.current.history.back())
      }
      if (key === ']' || key === 'arrowright') {
        if (key === 'arrowright' && isTyping(e)) return
        return void (stop(), latest.current.history.forward())
      }
      if (key === 'f') return void (stop(), window.dispatchEvent(new Event('multisurf:find')))
      if (key === 'n') return void (stop(), m === 'play' ? newAccount() : latest.current.canCreate && newServer())
      if (key === ',' && (m === 'play' || e.shiftKey)) return void (stop(), openAppSettings())
      if (m === 'play') {
        if (digit && PLAY_KEYS[digit] && !e.shiftKey) return void (stop(), goPlay(PLAY_KEYS[digit]))
        if (key === 'r' && !e.shiftKey) {
          stop()
          if (gameStatus(l) === 'ready' && l.activeProfile) void l.play()
        } else if (key === '.') {
          stop()
          if (l.game.running) void l.stop()
        }
        return
      }
      if (digit && SERVER_KEYS[digit] && !e.shiftKey) return void (stop(), goSection(SERVER_KEYS[digit]))
      if (key === ',') return void (stop(), goSection('settings'))
      if (!server || latest.current.creating || !latest.current.canModerate) return
      const id = server.config.id
      if (key === 'r') {
        stop()
        void (e.shiftKey ? window.api.restartServer(id) : window.api.startServer(id)).catch(() => {})
      } else if (key === '.') {
        stop()
        void window.api.stopServer(id).catch(() => {})
      }
    }
    // The mouse's own back and forward buttons.
    const onMouse = (e: MouseEvent) => {
      if (e.button === 3) latest.current.history.back()
      else if (e.button === 4) latest.current.history.forward()
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('mouseup', onMouse)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('mouseup', onMouse)
    }
  }, [toggleSidebar, onMode, newAccount, newServer, goPlay, goSection])

  const onCreated = (server: ServerSummary) => {
    upsert(server)
    setServerId(server.config.id)
    setSection('overview')
    setCreating(null)
  }

  const gameControls = <LaunchControls launcher={launcher} />
  const crumb =
    mode === 'servers'
      ? !creating && current && visibleSection !== 'overview'
        ? current.config.name
        : undefined
      : playView === 'console' && launcher.selectedVersion
        ? launcher.selectedVersion
        : undefined

  let page: React.ReactNode
  if (mode === 'play') {
    page =
      playView === 'play' ? (
        <PlayPage launcher={launcher} onNavigate={goPlay} onNewAccount={newAccount} onOpenServer={openServer} onNewServer={() => newServer()} />
      ) : playView === 'library' ? (
        <LibraryPage
          launcher={launcher}
          actions={gameControls}
          instanceId={libraryInstance}
          onOpen={setLibraryInstance}
          onFiles={(scope) => {
            setFilesScope(scope)
            goPlay('files')
          }}
          onDiscover={(type, target) => {
            setSubTab('play:discover', type)
            setDiscoverTarget(target)
            goPlay('discover')
          }}
        />
      ) : playView === 'discover' ? (
        <DiscoverPage
          launcher={launcher}
          actions={gameControls}
          target={discoverTarget}
          onChange={setDiscoverTarget}
          onOpenInstance={(id) => {
            setLibraryInstance(id)
            goPlay('library')
          }}
        />
      ) : playView === 'versions' ? (
        <VersionsPage launcher={launcher} actions={gameControls} onNavigate={goPlay} onHostServer={(v) => newServer(v)} />
      ) : playView === 'files' ? (
        <GameFilesPage launcher={launcher} actions={gameControls} scope={filesScope} onScope={setFilesScope} />
      ) : playView === 'console' ? (
        <GameConsolePage launcher={launcher} actions={gameControls} />
      ) : (
        <AccountsPage launcher={launcher} actions={gameControls} />
      )
  } else if (access.remote && access.mac?.state !== 'online' && !(loaded && servers.length)) {
    page = <RemoteOffline mac={access.mac} />
  } else if (!loaded) {
    page = (
      <div data-tauri-drag-region className="flex h-full items-center justify-center gap-2 text-base text-fg-3">
        <Loader2 className="size-4 animate-spin" />
        {access.remote ? `Loading ${access.mac?.name ?? 'the other Mac'}’s servers…` : 'Starting the server engine…'}
      </div>
    )
  } else if ((creating || servers.length === 0) && !access.canCreate) {
    page = <NothingShared mac={access.mac} />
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
          onCrumb: () => (mode === 'servers' ? goSection('overview') : goPlay('play')),
          ...history
        }}
      >
        <div className="flex h-full">
          <div
            className={cn('relative h-full shrink-0 overflow-hidden', !resizing && 'transition-[width] duration-200 ease-out')}
            style={{ width: collapsed ? 0 : width }}
          >
            {/* Fixed width inside, so hiding the sidebar slides it away instead of squeezing it. */}
            <div className="h-full" style={{ width }}>
              <Sidebar
                mode={mode}
                onMode={onMode}
                launcher={launcher}
                playView={playView}
                onPlayView={goPlay}
                servers={servers}
                currentServer={current}
                section={visibleSection}
                onSection={goSection}
                onSelectServer={openServer}
                creatingServer={!!creating || (loaded && servers.length === 0 && access.canCreate)}
                onNewServer={() => newServer()}
                onNewAccount={newAccount}
                settingsOpen={settingsOpen}
                onSettings={() => openAppSettings()}
                libraryInstance={libraryInstance}
                onLibraryInstance={setLibraryInstance}
                filesScope={filesScope}
                onFilesScope={setFilesScope}
              />
            </div>
            {!collapsed && (
              <ResizeHandle
                width={width}
                onResize={(w) => setWidth(clampWidth(w))}
                onDone={(w) => localStorage.setItem(KEYS.width, String(clampWidth(w)))}
                onResizing={setResizing}
                onReset={() => {
                  setWidth(WIDTH.initial)
                  localStorage.removeItem(KEYS.width)
                }}
              />
            )}
          </div>
          <main className="relative flex min-w-0 flex-1 flex-col">{page}</main>
        </div>
      </ChromeContext.Provider>
      <AppSettingsDialog serverId={access.remote ? null : (current?.config.id ?? null)} />
      <OverlayHosts />
      <Toaster
        theme={resolvedTheme(appearance)}
        position="top-right"
        offset={{ top: 'calc(var(--titlebar-h) + 6px)', right: 16 }}
        gap={10}
        visibleToasts={4}
        closeButton
        swipeDirections={['right']}
        toastOptions={{
          classNames: {
            toast:
              'ms-toast !bg-menu !border-0 !shadow-[0_0_0_1px_var(--color-line-strong),0_18px_44px_var(--drop-strong)] !text-fg !font-sans !text-base !py-3 !pl-4 !pr-9 !rounded-[14px] !w-[340px] !items-start !gap-2.5',
            title: '!text-base !font-semibold !leading-snug',
            description: '!text-sm !text-fg-2 !leading-snug !mt-0.5',
            actionButton: '!bg-accent !text-on-accent !h-7 !rounded-[7px] !px-2.5 !text-sm !font-medium !self-center',
            cancelButton: '!bg-fill-strong !text-fg !h-7 !rounded-[7px] !px-2.5 !text-sm !font-medium !self-center',
            closeButton: '!bg-transparent !border-0 !text-fg-3 hover:!text-fg hover:!bg-hover',
            icon: '!mt-0.5',
            error: '[&_[data-icon]]:!text-danger',
            success: '[&_[data-icon]]:!text-success',
            warning: '[&_[data-icon]]:!text-warning',
            info: '[&_[data-icon]]:!text-info'
          }
        }}
      />
    </TooltipProvider>
  )
}

function clampWidth(w: number): number {
  return Math.round(Math.min(WIDTH.max, Math.max(WIDTH.min, w)))
}

function isTyping(e: KeyboardEvent): boolean {
  const t = e.target as HTMLElement | null
  return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)
}

/** The sidebar's right edge: drag to resize, double-click to reset. */
function ResizeHandle({
  width,
  onResize,
  onDone,
  onResizing,
  onReset
}: {
  width: number
  onResize: (w: number) => void
  onDone: (w: number) => void
  onResizing: (on: boolean) => void
  onReset: () => void
}) {
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize sidebar"
      aria-valuenow={width}
      aria-valuemin={WIDTH.min}
      aria-valuemax={WIDTH.max}
      tabIndex={-1}
      onDoubleClick={onReset}
      onPointerDown={(e) => {
        if (e.button !== 0) return
        e.preventDefault()
        const el = e.currentTarget
        el.setPointerCapture(e.pointerId)
        const startX = e.clientX
        const startW = width
        let last = startW
        onResizing(true)
        document.documentElement.style.cursor = 'col-resize'
        const move = (ev: PointerEvent) => {
          last = startW + ev.clientX - startX
          onResize(last)
        }
        const up = () => {
          el.removeEventListener('pointermove', move)
          el.removeEventListener('pointerup', up)
          el.removeEventListener('pointercancel', up)
          document.documentElement.style.cursor = ''
          onResizing(false)
          onDone(last)
        }
        el.addEventListener('pointermove', move)
        el.addEventListener('pointerup', up)
        el.addEventListener('pointercancel', up)
      }}
      className="group absolute inset-y-0 right-0 z-30 w-[7px] translate-x-[3px] cursor-col-resize"
    >
      <span
        className="absolute inset-y-0 left-[3px] w-px bg-tint/40 opacity-0 transition-opacity group-hover:opacity-60 group-active:opacity-100"
        aria-hidden="true"
      />
    </div>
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
