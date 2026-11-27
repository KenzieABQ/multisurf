import { createContext, useId, useContext, useEffect, type ReactNode, type RefObject } from 'react'
import { PanelLeft } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from './ui/button'

// Window chrome shared by every page: the sidebar toggle, the wordmark, and the
// "Server / Page" breadcrumb in the title bar.

interface ChromeState {
  sidebarCollapsed: boolean
  /** In full screen there are no traffic lights to make room for. */
  fullScreen?: boolean
  /** No sidebar at all, as on first launch. */
  sidebarless?: boolean
  toggleSidebar: () => void
  /** The server name shown before the page title. */
  crumb?: string
  onCrumb?: () => void
}

export const ChromeContext = createContext<ChromeState>({ sidebarCollapsed: false, toggleSidebar: () => {} })
export const useChrome = () => useContext(ChromeContext)

/** The app's name: "Multi" bold, "surf" in grey. */
export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={cn('select-none text-[15px] tracking-[-0.01em]', className)} aria-label="Multisurf">
      <span className="font-bold text-fg">Multi</span>
      <span className="font-normal text-fg-2">surf</span>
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
      style={{ width: size, height: size, borderRadius: size * 0.225, background: 'radial-gradient(120% 90% at 50% 0%, #121214 0%, #000 60%)' }}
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
      className="no-drag"
      onClick={toggleSidebar}
      tip={sidebarCollapsed ? 'Show sidebar' : 'Hide sidebar'}
      shortcut="⌃⌘S"
      aria-label={sidebarCollapsed ? 'Show sidebar' : 'Hide sidebar'}
    >
      <PanelLeft />
    </Button>
  )
}

/** The title bar above each page. With the sidebar hidden it makes room for the traffic lights. */
export function TitleBar({ title, actions, bordered }: { title: ReactNode; actions?: ReactNode; bordered?: boolean }) {
  const { sidebarCollapsed, sidebarless, fullScreen, crumb, onCrumb } = useChrome()
  const bare = sidebarCollapsed || sidebarless
  return (
    <header
      className={cn(
        'drag flex h-[52px] shrink-0 items-center gap-2 border-b pr-5 transition-colors duration-150',
        bare ? (fullScreen ? 'pl-3' : 'pl-[84px]') : 'pl-6',
        bordered ? 'border-separator' : 'border-transparent'
      )}
    >
      {sidebarCollapsed && !sidebarless && <SidebarToggle />}
      {bare && <Wordmark className="mr-2" />}
      <nav aria-label="Location" className="flex min-w-0 items-center gap-2 text-lg">
        {crumb && (
          <>
            <button className="no-drag truncate font-medium text-fg-3 transition-colors hover:text-fg" onClick={onCrumb}>
              {crumb}
            </button>
            <span className="text-fg-3" aria-hidden="true">
              /
            </span>
          </>
        )}
        <h1 className="truncate font-semibold tracking-[-0.01em]">{title}</h1>
      </nav>
      <div className="no-drag ml-auto flex items-center gap-1.5">{actions}</div>
    </header>
  )
}

/** Focuses a search field when Find (⌘F) is chosen. */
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
