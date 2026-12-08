import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import { CircleArrowUp, Coffee, FlaskConical, Folder, Loader2, Gamepad2, Globe, HardDrive, Info, Keyboard, Laptop, Monitor, Moon, Palette, RotateCcw, Search, SlidersHorizontal, Sun, X } from 'lucide-react'
import { toast } from 'sonner'
import type { AppSettings } from '@shared/types'
import { AppIcon, Wordmark } from '@/components/chrome'
import { confirmed } from '@/components/overlays'
import { Group, Row } from '@/components/layout'
import { Button } from '@/components/ui/button'
import { NumberField } from '@/components/ui/number-field'
import { Switch } from '@/components/ui/switch'
import { ACCENTS, DEFAULTS as APPEARANCE_DEFAULTS, getAppearance, setAppearance, useAppearance, type AccentId, type Appearance } from '@/lib/appearance'
import { Select } from '@/components/ui/select'
import { Changelog } from '@/components/Changelog'
import { setPrefs, usePrefs } from '@/lib/prefs'
import { useData } from '@/lib/hooks'
import { useLauncherContext } from '@/lib/launcher-context'
import { onShowReleaseNotes, syncAutoUpdate, useUpdates } from '@/lib/updates'
import { isTauri } from '@/lib/api'
import { cn, errorMessage } from '@/lib/utils'
import { useScrollFade } from '@/lib/scroll-fade'
import { JavaSection, GameSection } from '../LauncherSettings'
import { RemoteSection } from './RemoteSection'
import { PlayitLogo } from './TunnelSection'

type SectionId = 'general' | 'game' | 'java' | 'appearance' | 'shortcuts' | 'playit' | 'remote' | 'storage' | 'updates' | 'labs' | 'about'

interface SectionDef {
  id: SectionId
  label: string
  icon: ReactNode
  /** Extra words the search box matches, so "dark" finds Appearance. */
  keywords: string
  /** The heading it's listed under in the sidebar. */
  group: 'App' | 'Play' | 'Servers' | 'Multisurf'
  /** One line under the page's title, saying what's in it. */
  blurb: string
}

const SECTIONS: SectionDef[] = [
  { id: 'general', group: 'App', label: 'General', icon: <SlidersHorizontal />, blurb: 'Starting up, the menu bar, and what happens while servers run.', keywords: 'login startup menu bar tray sleep awake open start page confirm stop players' },
  { id: 'appearance', group: 'App', label: 'Appearance', icon: <Palette />, blurb: 'Light or dark, accent color, text size and the console’s look.', keywords: 'theme dark light system color scheme accent colour text size zoom contrast motion animation sidebar art landscape console colors' },
  { id: 'shortcuts', group: 'App', label: 'Keyboard shortcuts', icon: <Keyboard />, blurb: 'Every shortcut in the app.', keywords: 'keys keybindings hotkeys' },
  { id: 'game', group: 'Play', label: 'Game', icon: <Gamepad2 />, blurb: 'Memory, the game window, downloads and the game folder.', keywords: 'memory ram xmx xms game folder directory window size resolution fullscreen minimize hide console downloads parallel play launcher' },
  { id: 'java', group: 'Play', label: 'Java', icon: <Coffee />, blurb: 'Which Java runs the game, and the Java versions on this Mac.', keywords: 'java jdk jre runtime temurin download arguments jvm flags lwjgl arm64 rosetta' },
  { id: 'playit', group: 'Servers', label: 'playit.gg', icon: <Globe />, blurb: 'Addresses that work from anywhere, without router changes.', keywords: 'tunnel public address account link unlink' },
  { id: 'remote', group: 'Servers', label: 'Remote access', icon: <Laptop />, blurb: 'Let your other Macs manage this Mac’s servers, or manage theirs.', keywords: 'other mac laptop control invite pair connect device role admin moderator viewer share remote' },
  { id: 'updates', group: 'Multisurf', label: 'Updates', icon: <CircleArrowUp />, blurb: 'New versions of Multisurf and what changed in them.', keywords: 'update upgrade version new release notes changelog whats new automatic' },
  { id: 'storage', group: 'Multisurf', label: 'Storage', icon: <HardDrive />, blurb: 'Where Multisurf keeps servers, backups and game files.', keywords: 'data folder finder disk location' },
  { id: 'labs', group: 'Multisurf', label: 'Labs', icon: <FlaskConical />, blurb: 'Experiments you can try early.', keywords: 'experimental experiments beta preview new look spruce redesign green' },
  { id: 'about', group: 'Multisurf', label: 'About', icon: <Info />, blurb: '', keywords: 'version electron' }
]
const GROUPS = ['App', 'Play', 'Servers', 'Multisurf'] as const

// Opened from the sidebar and the app menu, so its state lives outside React.
let open: SectionId | null = null
const listeners = new Set<() => void>()
const setOpen = (value: SectionId | null) => {
  open = value
  listeners.forEach((l) => l())
}
export const openAppSettings = (section: SectionId = 'general') => setOpen(section)
onShowReleaseNotes(() => openAppSettings('updates'))
export const useAppSettingsOpen = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => open !== null
  )

/** Preferences for the app itself, in a window-sized sheet with its own sections. */
export function AppSettingsDialog({ serverId }: { serverId: string | null }) {
  const section = useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => open
  )
  const [query, setQuery] = useState('')
  const contentRef = useRef<HTMLDivElement>(null)
  const contentFade = useScrollFade<HTMLDivElement>()

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return SECTIONS
    return SECTIONS.filter((s) => `${s.label} ${s.keywords}`.toLowerCase().includes(q))
  }, [query])

  // While searching, show the first section that matches.
  useEffect(() => {
    if (section && query && matches.length && !matches.some((m) => m.id === section)) setOpen(matches[0].id)
  }, [matches, query, section])
  useEffect(() => {
    if (!section) setQuery('')
  }, [section])
  // Braced: in newer Chromium, scrollTo returns a promise, which an effect must not.
  useEffect(() => {
    contentRef.current?.scrollTo({ top: 0 })
  }, [section])

  const current = SECTIONS.find((s) => s.id === section) ?? SECTIONS[0]

  return (
    <DialogPrimitive.Root open={section !== null} onOpenChange={(v) => !v && setOpen(null)}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 animate-fade-in bg-[var(--scrim)]" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          className="fixed left-1/2 top-1/2 z-50 flex h-[min(680px,calc(100vh-64px))] w-[min(920px,calc(100vw-64px))] -translate-x-1/2 -translate-y-1/2 animate-pop-in overflow-hidden rounded-[16px] bg-canvas shadow-[0_0_0_1px_var(--color-line-strong),0_30px_80px_var(--drop-strong)]"
        >
          <nav className="flex w-[230px] shrink-0 flex-col gap-0.5 overflow-y-auto border-r border-line bg-sidebar p-3" aria-label="Settings sections">
            <label className="mb-1 flex h-8 shrink-0 items-center gap-2 rounded-[var(--radius-control)] bg-fill px-2.5 text-fg-3 transition-colors focus-within:bg-fill-strong">
              <Search className="size-3.5 shrink-0" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search settings"
                aria-label="Search settings"
                className="min-w-0 flex-1 bg-transparent text-base text-fg outline-none placeholder:text-fg-3"
              />
            </label>
            {GROUPS.map((g) => {
              const items = matches.filter((s) => s.group === g)
              if (!items.length) return null
              return (
                <div key={g} className="flex flex-col gap-0.5">
                  {g !== 'App' && <div className="px-2.5 pb-1 pt-4 text-xs font-medium text-fg-3">{g}</div>}
                  {g === 'App' && <div className="h-2" />}
                  {items.map((s) => (
                    <button
                      key={s.id}
                      onClick={() => setOpen(s.id)}
                      aria-current={s.id === current.id ? 'page' : undefined}
                      className={cn(
                        'flex h-8 shrink-0 items-center gap-2.5 rounded-[var(--radius-control)] px-2.5 text-left text-base transition-colors [&_svg]:size-4',
                        s.id === current.id ? 'bg-selected font-medium text-fg' : 'text-fg-2 hover:bg-hover hover:text-fg'
                      )}
                    >
                      <span className={cn('flex size-4 items-center justify-center', s.id === current.id ? 'text-fg' : 'text-fg-3')}>{s.icon}</span>
                      {s.label}
                      {s.id === 'updates' && <UpdateDot />}
                    </button>
                  ))}
                </div>
              )
            })}
            {matches.length === 0 && <p className="px-2.5 py-2 text-sm text-fg-3">No settings match “{query}”.</p>}
          </nav>

          <div className="flex min-w-0 flex-1 flex-col">
            <header className="flex h-[52px] shrink-0 items-center justify-between gap-4 border-b border-line pl-8 pr-3">
              <DialogPrimitive.Title className="flex items-center gap-1.5 text-base">
                <span className="text-fg-3">Settings</span>
                <span className="text-fg-3">/</span>
                <span className="font-medium text-fg">{current.label}</span>
              </DialogPrimitive.Title>
              <span className="flex-1" />
              {current.id === 'appearance' && (
                <Button variant="ghost" size="sm" onClick={() => setAppearance({ ...APPEARANCE_DEFAULTS, newLook: getAppearance().newLook })}>
                  <RotateCcw />
                  Restore defaults
                </Button>
              )}
              <DialogPrimitive.Close asChild>
                <Button variant="ghost" size="icon-sm" tip="Close" shortcut="esc" aria-label="Close settings">
                  <X />
                </Button>
              </DialogPrimitive.Close>
            </header>
            <div
              ref={(el) => {
                contentRef.current = el
                contentFade(el)
              }}
              key={current.id} className="scroll-fade min-h-0 flex-1 overflow-y-auto px-8 pb-10 pt-5">
              {current.blurb && <p className="mb-1 px-0.5 text-sm text-fg-2">{current.blurb}</p>}
              {current.id === 'general' && <GeneralSection />}
              {current.id === 'updates' && <UpdatesSection />}
              {current.id === 'game' && <GameSection />}
              {current.id === 'java' && <JavaSection />}
              {current.id === 'appearance' && <AppearanceSection />}
              {current.id === 'shortcuts' && <ShortcutsSection />}
              {current.id === 'playit' && <PlayitSection serverId={serverId} />}
              {current.id === 'remote' && <RemoteSection />}
              {current.id === 'storage' && <StorageSection />}
              {current.id === 'labs' && <LabsSection />}
              {current.id === 'about' && <AboutSection />}
            </div>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}

function Heading({ title, description }: { title: string; description?: string }) {
  return (
    <div className="mb-2.5 mt-8 px-0.5 first:mt-4">
      <h3 className="text-base font-semibold">{title}</h3>
      {description && <p className="mt-0.5 text-sm text-fg-3">{description}</p>}
    </div>
  )
}

// ------------------------------------------------------------------ general

function GeneralSection() {
  const prefs = usePrefs()
  const { data, reload } = useData('app', null, () => window.api.getAppSettings())
  const set = (patch: Partial<AppSettings>) =>
    window.api
      .setAppSettings(patch)
      .then(reload)
      .catch((err) => toast.error(errorMessage(err)))
  if (!data) return null
  return (
    <>
      <Heading title="Opening Multisurf" />
      <Group>
        <Row label="Open to" description="Which half of the app shows when Multisurf opens.">
          <Select
            aria-label="Open to"
            className="w-[200px]"
            value={prefs.startIn}
            onValueChange={(v) => setPrefs({ startIn: v as typeof prefs.startIn })}
            options={[
              { value: 'last', label: 'Where I left off', description: 'The half and page you had open last time.' },
              { value: 'play', label: 'Play', description: 'Always start on the game side.' },
              { value: 'servers', label: 'Servers', description: 'Always start on your servers.' }
            ]}
          />
        </Row>
      </Group>
      <Heading title="When your Mac starts" />
      <Group>
        <Row label="Open at login" description="Servers set to start when the app opens then start with your Mac. Works in the installed app.">
          <Switch checked={data.openAtLogin} onCheckedChange={(v) => set({ openAtLogin: v })} aria-label="Open at login" />
        </Row>
      </Group>
      <Heading title="While servers run" />
      <Group>
        <Row label="Show in the menu bar" description="Start, stop and copy addresses from the menu bar, even with the window closed.">
          <Switch checked={data.menuBarIcon} onCheckedChange={(v) => set({ menuBarIcon: v })} aria-label="Show in the menu bar" />
        </Row>
        <Row label="Keep the Mac awake" description="Stops the Mac sleeping while a server runs, so friends don’t get disconnected. Closing the lid still sleeps it.">
          <Switch checked={data.preventSleep} onCheckedChange={(v) => set({ preventSleep: v })} aria-label="Keep the Mac awake" />
        </Row>
        <Row label="Ask before stopping with players online" description="A last check before the Stop button disconnects people.">
          <Switch checked={prefs.confirmStopWithPlayers} onCheckedChange={(v) => setPrefs({ confirmStopWithPlayers: v })} aria-label="Ask before stopping with players online" />
        </Row>
      </Group>
      <p className="mt-4 px-0.5 text-sm text-fg-3">Closing the window keeps servers running. Quit with ⌘Q to stop them all.</p>
    </>
  )
}

// --------------------------------------------------------------- appearance

const SIZES = [
  { value: '0.8', label: '80%' },
  { value: '0.9', label: '90%' },
  { value: '1', label: '100% (default)' },
  { value: '1.1', label: '110%' },
  { value: '1.2', label: '120%' },
  { value: '1.3', label: '130%' }
]

function AppearanceSection() {
  const a = useAppearance()
  const size = SIZES.reduce((best, s) => (Math.abs(Number(s.value) - a.zoom) < Math.abs(Number(best.value) - a.zoom) ? s : best)).value
  return (
    <>
      <Heading title="Color scheme" description="System follows your Mac, switching with it between light and dark." />
      <div className="grid grid-cols-3 gap-3" role="radiogroup" aria-label="Color scheme">
        {(['system', 'light', 'dark'] as const).map((theme) => (
          <SchemeCard key={theme} theme={theme} selected={a.theme === theme} onSelect={() => setAppearance({ theme })} />
        ))}
      </div>

      <Heading
        title="Accent color"
        description={a.newLook ? 'The new look uses the sapling’s green. Turn it off in Labs to pick a color.' : 'Buttons, switches, sliders and selection.'}
      />
      <div className={cn('flex flex-wrap gap-3 px-0.5', a.newLook && 'pointer-events-none opacity-35')} role="radiogroup" aria-label="Accent color" aria-disabled={a.newLook || undefined}>
        {(Object.keys(ACCENTS) as AccentId[]).map((id) => (
          <button
            key={id}
            role="radio"
            aria-checked={a.accent === id}
            aria-label={ACCENTS[id].label}
            title={ACCENTS[id].label}
            onClick={() => setAppearance({ accent: id })}
            className={cn(
              'size-7 rounded-full transition-shadow',
              a.accent === id ? 'shadow-[0_0_0_2px_var(--color-canvas),0_0_0_4px_var(--color-fg-2)]' : 'hover:shadow-[0_0_0_2px_var(--color-canvas),0_0_0_4px_rgb(var(--tint-rgb)/0.2)]'
            )}
            style={{ background: `linear-gradient(to bottom, color-mix(in srgb, ${ACCENTS[id].dark} 80%, white), ${ACCENTS[id].dark})` }}
          />
        ))}
      </div>

      <Heading title="Interface" />
      <Group>
        <Row label="Text size" description="Scales the whole window: text, controls and spacing.">
          <Select aria-label="Text size" className="w-[140px]" value={size} options={SIZES} onValueChange={(v) => setAppearance({ zoom: Number(v) })} />
        </Row>
        <Row label="Increase contrast" description="Stronger dividers and brighter secondary text.">
          <Switch checked={a.contrast === 'high'} onCheckedChange={(v) => setAppearance({ contrast: v ? 'high' : 'normal' })} aria-label="Increase contrast" />
        </Row>
        <Row label="Reduce motion" description="Turns off animations and transitions.">
          <Switch checked={a.reduceMotion} onCheckedChange={(v) => setAppearance({ reduceMotion: v })} aria-label="Reduce motion" />
        </Row>
        <Row label="Sidebar artwork" description="The pixel landscape behind the top of the sidebar: night in dark, day in light.">
          <Switch checked={a.sidebarArt} onCheckedChange={(v) => setAppearance({ sidebarArt: v })} aria-label="Sidebar artwork" />
        </Row>
      </Group>

      <Heading title="Console" />
      <Group>
        <Row label="Syntax colors" description="Colors names, numbers, links and errors. Warnings and errors stay colored either way.">
          <Switch checked={a.consoleColors} onCheckedChange={(v) => setAppearance({ consoleColors: v })} aria-label="Syntax colors" />
        </Row>
        <Row label="Console text size">
          <NumberField value={a.consoleSize} min={10} max={18} unit="px" onChange={(v) => setAppearance({ consoleSize: v })} aria-label="Console text size" />
        </Row>
      </Group>
      <ConsolePreview a={a} />
    </>
  )
}

/** A tiny drawing of the app in each scheme, like the macOS Appearance picker. */
function SchemeCard({ theme, selected, onSelect }: { theme: Appearance['theme']; selected: boolean; onSelect: () => void }) {
  const label = { system: 'System', light: 'Light', dark: 'Dark' }[theme]
  const Icon = { system: Monitor, light: Sun, dark: Moon }[theme]
  return (
    <button role="radio" aria-checked={selected} onClick={onSelect} className="group flex flex-col items-center gap-2 text-sm">
      <span
        className={cn(
          'relative block aspect-[16/10] w-full overflow-hidden rounded-[10px] transition-shadow',
          selected ? 'shadow-[0_0_0_2px_var(--color-accent)]' : 'shadow-[0_0_0_1px_rgb(var(--tint-rgb)/0.1)] group-hover:shadow-[0_0_0_1px_rgb(var(--tint-rgb)/0.22)]'
        )}
      >
        {theme === 'system' ? (
          <>
            <Mini dark={false} className="absolute inset-0" />
            <Mini dark className="absolute inset-0 [clip-path:polygon(100%_0,100%_100%,0_100%)]" />
          </>
        ) : (
          <Mini dark={theme === 'dark'} className="absolute inset-0" />
        )}
      </span>
      <span className={cn('flex items-center gap-1.5', selected ? 'font-medium text-fg' : 'text-fg-2')}>
        <Icon className="size-3.5" />
        {label}
      </span>
    </button>
  )
}

function Mini({ dark, className }: { dark: boolean; className?: string }) {
  const c = dark
    ? { bg: '#000', side: '#0b0b0d', line: 'rgba(255,255,255,0.12)', strong: 'rgba(255,255,255,0.3)', sky: 'linear-gradient(#10092f,#2e1b5c)' }
    : { bg: '#fbfbfc', side: '#f1f1f4', line: 'rgba(0,0,0,0.08)', strong: 'rgba(0,0,0,0.25)', sky: 'linear-gradient(#7aa8ec,#cadffa)' }
  return (
    <span className={cn('flex', className)} style={{ background: c.bg }}>
      <span className="flex w-[34%] flex-col gap-[5%] p-[5%]" style={{ background: c.side }}>
        <span className="mb-[4%] block h-[22%] rounded-[3px] opacity-70" style={{ background: c.sky }} />
        <span className="block h-[7%] w-[80%] rounded-full" style={{ background: c.strong }} />
        <span className="block h-[7%] w-[65%] rounded-full" style={{ background: c.line }} />
        <span className="block h-[7%] w-[72%] rounded-full" style={{ background: c.line }} />
      </span>
      <span className="flex flex-1 flex-col gap-[6%] p-[7%]">
        <span className="block h-[9%] w-[45%] rounded-full" style={{ background: c.strong }} />
        <span className="block h-[30%] rounded-[4px]" style={{ background: c.line }} />
        <span className="flex gap-[6%]">
          <span className="block h-[11px] w-[38%] rounded-[3px] bg-accent" />
          <span className="block h-[11px] w-[28%] rounded-[3px]" style={{ background: c.line }} />
        </span>
      </span>
    </span>
  )
}

function ConsolePreview({ a }: { a: Appearance }) {
  const line = (time: string, level: string, levelColor: string, body: ReactNode) => (
    <div>
      <span style={{ color: 'var(--log-dim)' }}>[{time} </span>
      <span style={{ color: levelColor }}>{level}</span>
      <span style={{ color: 'var(--log-dim)' }}>]: </span>
      {body}
    </div>
  )
  const tint = (color: string, text: string) => (a.consoleColors ? <span style={{ color }}>{text}</span> : text)
  return (
    <div
      aria-label="Console preview"
      className="card mt-3 rounded-[12px] px-4 py-3 font-mono"
      style={{ fontSize: a.consoleSize, lineHeight: 1.55, color: 'var(--log-fg)' }}
    >
      {line('14:02:11', 'INFO', 'var(--log-cyan)', <>Done ({tint('var(--log-orange)', '3.42s')})! For help, type {tint('var(--log-green)', '"help"')}</>)}
      {line('14:03:40', 'INFO', 'var(--log-cyan)', <>{tint('var(--log-blue)', 'Steve')} joined the game</>)}
      {line('14:03:52', 'INFO', 'var(--log-cyan)', <>{tint('var(--log-purple)', '<Steve>')} anyone up for the nether?</>)}
      {line('14:05:09', 'WARN', 'var(--log-yellow)', <span style={{ color: 'var(--log-yellow)' }}>Can't keep up! Is the server overloaded?</span>)}
    </div>
  )
}

// --------------------------------------------------------------------- labs

function LabsSection() {
  const a = useAppearance()
  return (
    <>
      <p className="mt-3 px-0.5 text-sm text-fg-3">Things still being worked on. They may change or go away, and each one can be turned off here.</p>
      <Heading title="Experimental" />
      <Group>
        <Row
          label="New look"
          description="Spruce: the sapling’s green on black, Host Grotesk type, flat rounded buttons and outlined cards, to match the icon and the website. Replaces the accent color while it’s on."
        >
          <Switch checked={a.newLook} onCheckedChange={(v) => setAppearance({ newLook: v })} aria-label="New look" />
        </Row>
      </Group>
    </>
  )
}

// ---------------------------------------------------------------- shortcuts

const SHORTCUTS: { group: string; items: [string, string][] }[] = [
  {
    group: 'Switch',
    items: [
      ['Play', '⌥⌘1'],
      ['Servers', '⌥⌘2']
    ]
  },
  {
    group: 'Play',
    items: [
      ['Play', '⌘R'],
      ['Quit the game', '⌘.'],
      ['New offline account', '⌘N'],
      ['Play, Library, Discover, Versions, Files, Console, Accounts', '⌘1–7']
    ]
  },
  {
    group: 'Servers',
    items: [
      ['New server', '⌘N'],
      ['Start', '⌘R'],
      ['Stop', '⌘.'],
      ['Restart', '⇧⌘R'],
    ]
  },
  {
    group: 'Server pages',
    items: [
      ['Overview', '⌘1'],
      ['Console', '⌘2'],
      ['Players', '⌘3'],
      ['World', '⌘4'],
      ['Plugins or mods', '⌘5'],
      ['Backups', '⌘6'],
      ['Network', '⌘7'],
      ['Files', '⌘8'],
      ['Server settings', '⌘,']
    ]
  },
  {
    group: 'Window',
    items: [
      ['Find in page', '⌘F'],
      ['Toggle sidebar', '⌃⌘S'],
      ['Settings', '⇧⌘,'],
      ['Close window (servers keep running)', '⌘W'],
      ['Quit and stop all servers', '⌘Q']
    ]
  },
  {
    group: 'Console',
    items: [
      ['Complete a command', 'Tab'],
      ['Previous command', '↑'],
      ['Send', '↩']
    ]
  }
]

function ShortcutsSection() {
  return (
    <>
      {SHORTCUTS.map((g) => (
        <div key={g.group}>
          <Heading title={g.group} />
          <Group>
            {g.items.map(([label, keys]) => (
              <div key={label} className="flex h-10 items-center justify-between px-4 text-base">
                <span>{label}</span>
                <kbd className="flex gap-1 font-sans">
                  {[...keys.match(/Tab|[⌃⌥⇧⌘]|\d–\d|./g)!].map((k, i) => (
                    <span key={i} className="flex h-6 min-w-6 items-center justify-center rounded-[6px] bg-fill px-1.5 text-sm text-fg-2 shadow-[inset_0_-1px_0_rgb(var(--tint-rgb)/0.08)]">
                      {k}
                    </span>
                  ))}
                </kbd>
              </div>
            ))}
          </Group>
        </div>
      ))}
    </>
  )
}

// ------------------------------------------------------------------ playit

function PlayitSection({ serverId }: { serverId: string | null }) {
  const { data: t, reload } = useData(serverId ?? 'app', 'network', () => (serverId ? window.api.getTunnel(serverId) : Promise.resolve(null)))
  const fail = (err: unknown) => toast.error(errorMessage(err))
  // Linking happens on playit.gg, so check back while it's in progress.
  useEffect(() => {
    if (!t?.linkUrl && !t?.busy) return
    const timer = setInterval(reload, 2000)
    return () => clearInterval(timer)
  }, [t?.linkUrl, t?.busy, reload])

  const unlink = async () => {
    const ok = await confirmed({
      title: 'Unlink playit.gg from this Mac?',
      detail: 'Public addresses stop working here. The tunnels stay in your playit.gg account, where you can delete them.',
      confirmLabel: 'Unlink',
      destructive: true
    })
    if (ok) await window.api.unlinkTunnel().then(reload).catch(fail)
  }

  return (
    <>
      <div className="mb-1 mt-3 flex items-center gap-3 px-0.5">
        <PlayitLogo />
      </div>
      <p className="px-0.5 text-sm text-fg-3">
        playit.gg gives servers an address that works from anywhere, with no router changes. One account covers every server on this Mac; turn it on per server in its Network page.
      </p>
      <Heading title="Account" />
      <Group>
        <Row
          label={t?.linked ? 'Linked' : t?.linkUrl ? 'Waiting for approval…' : 'Not linked'}
          description={
            t?.linked
              ? `This Mac can create public addresses. The playit agent is ${t.agentRunning ? 'running' : 'stopped until a server needs it'}.`
              : t?.linkUrl
                ? 'Approve this Mac on the playit.gg page that opened. It links as soon as you do.'
                : 'Link a free playit.gg account to make public addresses.'
          }
        >
          {t?.linked ? (
            <Button variant="danger" size="sm" onClick={unlink}>
              Unlink
            </Button>
          ) : t?.linkUrl ? (
            <>
              <Button size="sm" variant="ghost" onClick={() => window.api.cancelTunnelLink().then(reload).catch(fail)}>
                Cancel
              </Button>
              <Button size="sm" onClick={() => window.api.openExternal(t.linkUrl!)}>
                Open page again
              </Button>
            </>
          ) : (
            <Button size="sm" variant="primary" disabled={!serverId || !!t?.busy} onClick={() => window.api.linkTunnel().then(reload).catch(fail)}>
              {t?.busy ?? 'Link account'}
            </Button>
          )}
        </Row>
        <Row label="Manage tunnels" description="Rename, delete or see traffic for your tunnels on playit.gg.">
          <Button size="sm" onClick={() => window.api.openExternal('https://playit.gg/account/tunnels')}>
            Open playit.gg
          </Button>
        </Row>
      </Group>
      {t?.error && <p className="mt-3 px-0.5 text-sm text-danger">{t.error}</p>}
    </>
  )
}

// ----------------------------------------------------------------- storage

function StorageSection() {
  const { data } = useData('app', null, () => window.api.getAppInfo())
  return (
    <>
      <Heading title="Data folder" description="Servers, backups, Java runtimes and downloads live here. The game’s files are in launcher/: versions, instances and the default game folder." />
      <Group>
        <Row label={<span className="selectable break-all font-mono text-sm">{data?.dataDir ?? '…'}</span>}>
          <Button size="sm" onClick={() => window.api.showDataFolder()}>
            <Folder />
            Show in Finder
          </Button>
        </Row>
      </Group>
      <p className="mt-4 px-0.5 text-sm text-fg-3">
        Each server’s own folder opens from its Files page, and each instance’s from the Library. Deleting a server moves its folder to the Trash after a last backup.
      </p>
    </>
  )
}

// ------------------------------------------------------------------- about

function AboutSection() {
  const launcher = useLauncherContext()
  const { data } = useData('app', null, () => window.api.getAppInfo())
  return (
    <div className="flex flex-col items-center pt-10 text-center">
      <AppIcon size={80} />
      <Wordmark className="mt-4 text-[30px]" />
      <p className="mt-1 text-sm text-fg-3">
        Version {launcher.system?.launcherVersion ?? data?.version ?? '…'} · {launcher.system?.arch === 'arm64' ? 'Apple silicon' : launcher.system?.arch === 'x86_64' ? 'Intel' : ''}
      </p>
      <AboutUpdate />
      <p className="mt-6 max-w-sm text-sm text-fg-3">
        Play Minecraft: Java Edition and run its servers on your Mac. Not an official Minecraft product; not approved by or associated with Mojang or Microsoft.
      </p>
    </div>
  )
}

// ----------------------------------------------------------------- updates

/** A dot beside "Updates" in the sidebar while a new version is waiting. */
function UpdateDot() {
  const u = useUpdates()
  if (!u.available) return null
  return <span className="ml-auto size-2 rounded-full bg-accent" aria-label="Update available" />
}

function AboutUpdate() {
  const u = useUpdates()
  if (!isTauri) return null
  return (
    <Button className="mt-5" variant={u.available ? 'primary' : 'secondary'} onClick={() => openAppSettings('updates')}>
      <CircleArrowUp />
      {u.available ? `Multisurf ${u.available.version} is available` : 'Check for updates'}
    </Button>
  )
}

function UpdatesSection() {
  const u = useUpdates()
  const prefs = usePrefs()
  const launcher = useLauncherContext()
  const current = launcher.system?.launcherVersion ?? null
  const percent = u.total ? Math.min(100, Math.round((u.received / u.total) * 100)) : null
  return (
    <>
      {u.available ? (
        <section className="card mt-4 overflow-hidden rounded-[14px]">
          <div className="flex items-center gap-4 px-5 pb-4 pt-5">
            <AppIcon size={48} />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <h3 className="text-lg font-semibold">Multisurf {u.available.version}</h3>
                <span className="rounded-full bg-accent/15 px-2 py-px text-xs font-medium text-accent">New</span>
              </div>
              <p className="text-sm text-fg-2">
                You have {u.available.current}
                {u.available.date ? ` · released ${new Date(u.available.date).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' })}` : ''}
              </p>
            </div>
            <Button variant="primary" disabled={u.installing} onClick={() => void u.install()}>
              {u.installing && <Loader2 className="animate-spin" />}
              {u.installing ? (percent != null ? `Downloading ${percent}%` : 'Installing…') : 'Update and restart'}
            </Button>
          </div>
          {u.installing && (
            <div className="mx-5 mb-4 h-1 overflow-hidden rounded-full bg-fill">
              <div className="h-full rounded-full bg-accent transition-[width] duration-300" style={{ width: `${percent ?? 8}%` }} />
            </div>
          )}
          {u.available.notes && (
            <div className="border-t border-line px-5 py-4">
              <h4 className="mb-2 text-xs font-medium uppercase tracking-wide text-fg-3">What’s new</h4>
              <Changelog markdown={u.available.notes} />
            </div>
          )}
        </section>
      ) : (
        <section className="card mt-4 flex items-center gap-4 rounded-[14px] px-5 py-5">
          <AppIcon size={48} />
          <div className="min-w-0 flex-1">
            <h3 className="text-lg font-semibold">{u.checking ? 'Checking…' : u.upToDate ? 'Multisurf is up to date' : 'Multisurf'}</h3>
            <p className="text-sm text-fg-2">
              Version {current ?? '…'}
              {u.upToDate ? ' is the newest.' : ''}
            </p>
          </div>
          <Button disabled={u.checking || !isTauri} onClick={() => void u.check()}>
            {u.checking ? <Loader2 className="animate-spin" /> : <RotateCcw />}
            Check now
          </Button>
        </section>
      )}

      <Heading title="Automatic updates" />
      <Group>
        <Row label="Look for updates" description="When Multisurf opens and every few hours. You get a notification; nothing installs until you say so.">
          <Switch
            checked={prefs.autoUpdate}
            onCheckedChange={(v) => {
              setPrefs({ autoUpdate: v })
              syncAutoUpdate(v)
            }}
            aria-label="Look for updates automatically"
          />
        </Row>
      </Group>
      <p className="mt-4 px-0.5 text-sm text-fg-3">
        Updating restarts Multisurf, which stops running servers and the game. Every release is listed on{' '}
        <button className="underline decoration-fg-3 underline-offset-2 hover:text-fg" onClick={() => window.api.openExternal('https://github.com/KenzieABQ/multisurf/releases')}>
          GitHub
        </button>
        .
      </p>
    </>
  )
}
