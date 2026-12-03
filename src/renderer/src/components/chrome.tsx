import { createContext, useContext, useEffect, type ReactNode, type RefObject } from 'react'
import appIconUrl from '@/assets/app-icon.png'
import { ChevronLeft, ChevronRight, PanelLeft } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from './ui/button'

// Window chrome shared by every page: the sidebar toggle, the wordmark and the
// title bar. Tauri marks drag handles with `data-tauri-drag-region`.

interface ChromeState {
  sidebarCollapsed: boolean
  toggleSidebar: () => void
  /** Shown before the page title, like "26.3 / Console". */
  crumb?: string
  onCrumb?: () => void
  /** Back and forward through the pages visited, like a browser. */
  back?: () => void
  forward?: () => void
  canBack?: boolean
  canForward?: boolean
}

export const ChromeContext = createContext<ChromeState>({
  sidebarCollapsed: false,
  toggleSidebar: () => {}
})
export const useChrome = () => useContext(ChromeContext)

/** The app's name: "Multi" bold, "surf" in grey. */
export function Wordmark({ className }: { className?: string }) {
  return (
    <span data-tauri-drag-region className={cn("select-none whitespace-nowrap font-['Pixelify_Sans'] text-[22px] leading-none tracking-[0.01em]", className)} aria-label="Multisurf">
      <span data-tauri-drag-region className="font-bold text-fg">
        Multi
      </span>
      <span data-tauri-drag-region className="font-medium text-fg-2">
        surf
      </span>
    </span>
  )
}

/** The app icon, the same picture as the dock's. */
export function AppIcon({ size = 80 }: { size?: number }) {
  // The picture includes macOS's margin and shadow around the rounded square.
  return <img src={appIconUrl} alt="" aria-hidden="true" width={size * 1.24} height={size * 1.24} style={{ margin: -size * 0.12 }} className="pointer-events-none block max-w-none select-none" />
}

export function SidebarToggle() {
  const { sidebarCollapsed, toggleSidebar } = useChrome()
  return (
    <Button
      variant="ghost"
      size="icon"
      onClick={toggleSidebar}
      tip={sidebarCollapsed ? 'Show sidebar' : 'Hide sidebar'}
      shortcut="⌃⌘S"
      aria-label={sidebarCollapsed ? 'Show sidebar' : 'Hide sidebar'}
    >
      <PanelLeft />
    </Button>
  )
}

/** Back and forward, beside the wordmark. */
export function HistoryButtons({ className }: { className?: string }) {
  const { back, forward, canBack, canForward } = useChrome()
  return (
    <span className={cn('flex shrink-0 items-center', className)}>
      <Button variant="ghost" size="icon-sm" onClick={back} disabled={!canBack} tip="Back" shortcut="⌘[" aria-label="Back" className="disabled:opacity-35">
        <ChevronLeft />
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        onClick={forward}
        disabled={!canForward}
        tip="Forward"
        shortcut="⌘]"
        aria-label="Forward"
        className="disabled:opacity-35"
      >
        <ChevronRight />
      </Button>
    </span>
  )
}

/** The title bar above each page. With the sidebar hidden it makes room for the traffic lights. */
export function TitleBar({ title, actions, bordered }: { title: ReactNode; actions?: ReactNode; bordered?: boolean }) {
  const { sidebarCollapsed, crumb, onCrumb } = useChrome()
  return (
    <header
      data-tauri-drag-region
      className={cn(
        'flex h-[var(--titlebar-h)] shrink-0 items-center gap-2 border-b pr-5 transition-colors duration-150',
        sidebarCollapsed ? 'pl-[var(--traffic-w)]' : 'pl-6',
        bordered ? 'border-separator' : 'border-transparent'
      )}
    >
      {sidebarCollapsed && <SidebarToggle />}
      {sidebarCollapsed && <Wordmark className="ml-1" />}
      {sidebarCollapsed && <HistoryButtons className="mr-2" />}
      <nav data-tauri-drag-region aria-label="Location" className="flex min-w-0 items-center gap-2 text-lg">
        {crumb && (
          <>
            <button className="truncate font-medium text-fg-3 transition-colors hover:text-fg" onClick={onCrumb}>
              {crumb}
            </button>
            <span className="text-fg-3" aria-hidden="true">
              /
            </span>
          </>
        )}
        <h1 data-tauri-drag-region className="ms-title truncate font-semibold tracking-[-0.01em]">
          {title}
        </h1>
      </nav>
      <div data-tauri-drag-region className="ml-auto flex items-center gap-1.5 self-stretch">
        <span className="flex items-center gap-1.5 self-center">{actions}</span>
      </div>
    </header>
  )
}

/** Focuses a search field when Find (⌘F) is pressed. */
export function useFind(ref: RefObject<HTMLInputElement | null>) {
  useEffect(() => {
    const onFind = () => {
      ref.current?.focus()
      ref.current?.select()
    }
    window.addEventListener('multisurf:find', onFind)
    return () => window.removeEventListener('multisurf:find', onFind)
  }, [ref])
}
