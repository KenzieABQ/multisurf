import { useCallback, useEffect, useRef, useState } from 'react'
import { Toaster } from 'sonner'
import type { AppCommand, Section, ServerSummary } from '@shared/types'
import { ChromeContext } from '@/components/chrome'
import { OverlayHosts } from '@/components/overlays'
import { ServerControls } from '@/components/ServerControls'
import { Sidebar } from '@/components/Sidebar'
import { TooltipProvider } from '@/components/ui/tooltip'
import { resolvedTheme, useAppearance } from '@/lib/appearance'
import { useServers } from '@/lib/hooks'
import { ADDON_NOUN } from '@/lib/status'
import { cn } from '@/lib/utils'
import { AddonsPage } from '@/screens/AddonsPage'
import { AppSettingsDialog, openAppSettings, useAppSettingsOpen } from '@/screens/AppSettingsDialog'
import { BackupsPage } from '@/screens/BackupsPage'
import { ConsolePage } from '@/screens/ConsolePage'
import { FilesPage } from '@/screens/FilesPage'
import { NetworkPage } from '@/screens/NetworkPage'
import { NewServerWizard } from '@/screens/NewServerWizard'
import { OverviewPage } from '@/screens/OverviewPage'
import { PlayersPage } from '@/screens/PlayersPage'
import { SettingsPage } from '@/screens/SettingsPage'
import { WorldPage } from '@/screens/WorldPage'

const REMEMBERED = 'selected-server'
const COLLAPSED = 'sidebar-collapsed'

export function App() {
  const { servers, loaded, upsert } = useServers()
  const [selectedId, setSelectedId] = useState<string | null>(() => localStorage.getItem(REMEMBERED))
  const [section, setSection] = useState<Section>('overview')
  const [creating, setCreating] = useState(false)
  const appSettings = useAppSettingsOpen()
  const appearance = useAppearance()
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem(COLLAPSED) === '1')
  const [fullScreen, setFullScreen] = useState(false)
  // Guarded so an older preload, as during an update in development, doesn't stop the app.
  useEffect(() => window.api.onFullScreenChange?.(setFullScreen), [])

  // Keep a valid selection when servers load or one is deleted.
  useEffect(() => {
    if (!loaded) return
    if (selectedId && servers.some((s) => s.config.id === selectedId)) return
    setSelectedId(servers[0]?.config.id ?? null)
  }, [loaded, servers, selectedId])

  useEffect(() => {
    if (selectedId) localStorage.setItem(REMEMBERED, selectedId)
  }, [selectedId])

  const toggleSidebar = useCallback(() => {
    setCollapsed((c) => {
      localStorage.setItem(COLLAPSED, c ? '0' : '1')
      return !c
    })
  }, [])

  const current = servers.find((s) => s.config.id === selectedId) ?? null
  const visibleSection: Section = section === 'addons' && current && !ADDON_NOUN[current.config.kind] ? 'overview' : section

  const go = useCallback((s: Section) => {
    setCreating(false)
    setSection(s)
  }, [])

  // Menu bar commands act on whatever is on screen right now.
  const latest = useRef({ current, creating })
  latest.current = { current, creating }
  useEffect(
    () =>
      window.api.onMenuCommand((command: AppCommand) => {
        const server = latest.current.current
        if (command === 'toggle-sidebar') return toggleSidebar()
        if (command === 'find') return void window.dispatchEvent(new Event('multisurf:find'))
        if (command === 'new-server') return setCreating(true)
        if (command === 'app-settings') return openAppSettings()
        if (command.startsWith('select:')) {
          go('overview')
          return setSelectedId(command.slice(7))
        }
        if (command.startsWith('nav:')) return go(command.slice(4) as Section)
        if (!server || latest.current.creating) return
        const id = server.config.id
        if (command === 'start') void window.api.startServer(id)
        if (command === 'stop') void window.api.stopServer(id)
        if (command === 'restart') void window.api.restartServer(id)
        if (command === 'show-folder') void window.api.showFolder(id)
      }),
    [go, toggleSidebar]
  )

  const toaster = (
    <Toaster
      theme={resolvedTheme(appearance)}
      position="bottom-center"
      gap={8}
      toastOptions={{
        classNames: {
          toast: '!bg-menu !border-0 !shadow-[0_0_0_0.5px_rgb(var(--tint-rgb)/0.14),0_12px_32px_var(--drop-strong)] !text-fg !font-sans !text-base !py-3 !px-4 !rounded-[12px] !w-auto !min-w-0 !mx-auto',
          error: '!text-danger'
        }
      }}
    />
  )

  if (!loaded) return null

  const onCreated = (server: ServerSummary) => {
    upsert(server)
    setSelectedId(server.config.id)
    setSection('overview')
    setCreating(false)
  }

  // First launch: the wizard gets the whole window.
  if (servers.length === 0) {
    return (
      <TooltipProvider>
        <ChromeContext.Provider value={{ sidebarCollapsed: true, sidebarless: true, fullScreen, toggleSidebar }}>
          <NewServerWizard firstServer onCreated={onCreated} />
        </ChromeContext.Provider>
        <OverlayHosts />
        {toaster}
      </TooltipProvider>
    )
  }

  const crumb = !creating && current && visibleSection !== 'overview' ? current.config.name : undefined

  return (
    <TooltipProvider>
      <ChromeContext.Provider value={{ sidebarCollapsed: collapsed, fullScreen, toggleSidebar, crumb, onCrumb: () => go('overview') }}>
        <div className="flex h-full">
          <div className={cn('h-full shrink-0 overflow-hidden transition-[width] duration-200 ease-out', collapsed ? 'w-0' : 'w-[264px]')}>
            <Sidebar
              servers={servers}
              current={current}
              section={visibleSection}
              creating={creating}
              appSettings={appSettings}
              onAppSettings={() => openAppSettings()}
              onSection={go}
              onSelectServer={(id) => {
                setCreating(false)
                setSelectedId(id)
              }}
              onNew={() => setCreating(true)}
            />
          </div>
          <main className="relative flex min-w-0 flex-1 flex-col">
            {creating ? (
              <NewServerWizard firstServer={false} onCancel={() => setCreating(false)} onCreated={onCreated} />
            ) : current ? (
              <ServerPage key={`${current.config.id}-${visibleSection}`} server={current} section={visibleSection} onNavigate={go} />
            ) : null}
          </main>
        </div>
        <AppSettingsDialog serverId={current?.config.id ?? null} />
      </ChromeContext.Provider>
      <OverlayHosts />
      {toaster}
    </TooltipProvider>
  )
}

function ServerPage({ server, section, onNavigate }: { server: ServerSummary; section: Section; onNavigate: (s: Section) => void }) {
  const controls = <ServerControls server={server} />
  switch (section) {
    case 'overview':
      // The Overview has its own start, restart and stop buttons, so its title bar stays empty.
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
