import { createContext, useContext, useEffect, useId, type ReactNode, type RefObject } from 'react'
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
    <span data-tauri-drag-region className={cn('select-none text-[19px] leading-none tracking-[-0.02em]', className)} aria-label="Multisurf">
      <span data-tauri-drag-region className="font-bold text-fg">
        Multi
      </span>
      <span data-tauri-drag-region className="font-normal text-fg-2">
        surf
      </span>
    </span>
  )
}

/** The app icon, drawn like the dock icon: a block outline with "ms" in italic serif, fading downwards. */
export function AppIcon({ size = 80 }: { size?: number }) {
  const id = useId()
  return (
    <span
      aria-hidden="true"
      className="block overflow-hidden shadow-[0_0_0_0.5px_rgb(255_255_255/0.14),0_8px_24px_var(--drop-strong)]"
      style={{
        width: size,
        height: size,
        borderRadius: size * 0.225,
        background: 'radial-gradient(120% 90% at 50% 0%, #121214 0%, #000 60%)'
      }}
    >
      <svg viewBox="0 0 824 824" width={size} height={size}>
        <defs>
          <linearGradient id={id} gradientUnits="userSpaceOnUse" x1="0" y1="150" x2="0" y2="690">
            <stop offset="0" stopColor="#fff" />
            <stop offset="0.45" stopColor="#fff" stopOpacity="0.92" />
            <stop offset="1" stopColor="#fff" stopOpacity="0.06" />
          </linearGradient>
        </defs>
        <polygon points="412,150 639,281 639,543 412,674 185,543 185,281" fill="none" stroke={`url(#${id})`} strokeWidth="20" strokeLinejoin="round" />
        <text x="404" y="492" textAnchor="middle" fontFamily="'Instrument Serif'" fontStyle="italic" fontSize="292" fill={`url(#${id})`} letterSpacing="-6">
          ms
        </text>
      </svg>
    </span>
  )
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
        <h1 data-tauri-drag-region className="truncate font-semibold tracking-[-0.01em]">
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
