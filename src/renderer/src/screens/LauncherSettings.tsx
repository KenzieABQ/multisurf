import { useState, type ReactNode } from 'react'
import { open } from '@tauri-apps/plugin-dialog'
import { Check, Download, FolderOpen, Loader2, RefreshCw, RotateCcw } from 'lucide-react'
import { toast } from 'sonner'
import { api, isTauri, type JavaInstall } from '@/lib/api'
import { useLauncherContext } from '@/lib/launcher-context'
import { Group, Row, Section } from '@/components/layout'
import { Button } from '@/components/ui/button'
import { NumberField } from '@/components/ui/number-field'
import { Select } from '@/components/ui/select'
import { Slider } from '@/components/ui/slider'
import { Segmented } from '@/components/ui/segmented'
import { Switch } from '@/components/ui/switch'
import { setPrefs, usePrefs } from '@/lib/prefs'
import { cn, errorMessage, formatMemory, tildify } from '@/lib/utils'

// Play's sections of the Settings window (screens/AppSettingsDialog.tsx).

const DEFAULT_JVM_ARGS =
  '-XX:+UnlockExperimentalVMOptions -XX:+UseG1GC -XX:G1NewSizePercent=20 -XX:G1ReservePercent=20 -XX:MaxGCPauseMillis=50 -XX:G1HeapRegionSize=32M'

const JAVA_OFFERS = [
  { major: 25, x64: false, for: 'Minecraft 26.1 and newer' },
  { major: 21, x64: false, for: 'Minecraft 1.20.5 to 1.21.11' },
  { major: 17, x64: false, for: 'Minecraft 1.18 to 1.20.4' },
  { major: 8, x64: true, for: 'Minecraft 1.12.2 and older, which only run on Intel Java (through Rosetta 2)' }
]

const WINDOW_PRESETS = [
  { w: 1280, h: 720, note: 'HD, comfortable on a laptop' },
  { w: 1600, h: 900, note: 'A bit bigger' },
  { w: 1920, h: 1080, note: 'Full HD, for a larger display' },
  { w: 2560, h: 1440, note: 'For a big external display' }
]

/** How the game window opens: Minecraft's own size, fullscreen, a common size or a custom one. */
function WindowRow({ settings, set }: { settings: { windowWidth?: number | null; windowHeight?: number | null; fullscreen?: boolean }; set: (p: { windowWidth?: number | null; windowHeight?: number | null; fullscreen?: boolean }) => void }) {
  const w = settings.windowWidth ?? 0
  const h = settings.windowHeight ?? 0
  const preset = WINDOW_PRESETS.find((p) => p.w === w && p.h === h)
  const [custom, setCustom] = useState(false)
  const value = settings.fullscreen ? 'fullscreen' : custom || (!preset && (w || h)) ? 'custom' : preset ? `${preset.w}x${preset.h}` : 'auto'
  const choose = (v: string) => {
    setCustom(v === 'custom')
    if (v === 'auto') set({ fullscreen: false, windowWidth: null, windowHeight: null })
    else if (v === 'fullscreen') set({ fullscreen: true })
    else if (v === 'custom') set({ fullscreen: false, windowWidth: w || 1280, windowHeight: h || 720 })
    else {
      const [pw, ph] = v.split('x').map(Number)
      set({ fullscreen: false, windowWidth: pw, windowHeight: ph })
    }
  }
  return (
    <>
      <Row
        label="Game window"
        description={
          value === 'fullscreen'
            ? 'Fills the screen. Press F11 in the game to switch back to a window.'
            : value === 'auto'
              ? 'Minecraft picks the size (854 × 480). Drag the window corner to resize it.'
              : 'The size the window opens at. You can still resize it in the game.'
        }
      >
        <Select
          className="w-[200px]"
          aria-label="Game window"
          value={value}
          onValueChange={choose}
          options={[
            { value: 'auto', label: 'Minecraft’s default', description: 'A small 854 × 480 window' },
            { value: 'fullscreen', label: 'Fullscreen', description: 'The whole screen, no window' },
            ...WINDOW_PRESETS.map((p) => ({ value: `${p.w}x${p.h}`, label: `${p.w} × ${p.h}`, description: p.note })),
            { value: 'custom', label: 'Custom size…', description: 'Type a width and height' }
          ]}
        />
      </Row>
      {value === 'custom' && (
        <Row label="Custom size" description="Width × height, in pixels.">
          <NumberField aria-label="Width" value={w} min={320} max={7680} step={10} onChange={(v) => set({ windowWidth: v || null })} commitOnBlur />
          <span className="text-fg-3">×</span>
          <NumberField aria-label="Height" value={h} min={240} max={4320} step={10} onChange={(v) => set({ windowHeight: v || null })} commitOnBlur />
        </Row>
      )}
    </>
  )
}

function SliderRow({ label, description, value, min, max, step, format, onChange }: {
  label: string
  description?: ReactNode
  value: number
  min: number
  max: number
  step: number
  format: (v: number) => string
  onChange: (v: number) => void
}) {
  return (
    <Row label={label} description={description}>
      <Slider className="w-[220px]" value={[Math.min(value, max)]} min={min} max={max} step={step} onValueChange={([v]) => onChange(v)} aria-label={label} />
      <span className="w-14 text-right text-base tabular-nums text-fg-2">{format(value)}</span>
    </Row>
  )
}

// ------------------------------------------------------------------ game

/** Play's game settings: memory, game folder, window, downloads. */
export function GameSection() {
  const launcher = useLauncherContext()
  const settings = launcher.settings
  const system = launcher.system
  if (!settings || !system) return <Loader2 className="mx-auto mt-16 size-5 animate-spin text-fg-3" />
  const set = launcher.updateSettings
  const top = Math.max(2048, Math.floor((system.totalMemoryMb * 0.85) / 512) * 512)
  const suggested = Math.min(8192, Math.max(2048, Math.floor(system.totalMemoryMb / 4 / 512) * 512))

  const chooseGameDir = async () => {
    if (!isTauri) return
    const path = await open({ title: 'Choose a game folder', directory: true, multiple: false })
    if (typeof path === 'string') set({ gameDir: path })
  }

  return (
    <>
      <Section className="mt-7 first:mt-2" title="Memory" description={`This Mac has ${formatMemory(system.totalMemoryMb)}. ${formatMemory(suggested)} is plenty for vanilla; mod packs like more.`}>
        <Group>
          <SliderRow
            label="Maximum"
            description="The most Minecraft may use (-Xmx)."
            value={settings.maxMemoryMb}
            min={1024}
            max={top}
            step={512}
            format={formatMemory}
            onChange={(v) => set({ maxMemoryMb: v, minMemoryMb: Math.min(settings.minMemoryMb, v) })}
          />
          <SliderRow
            label="At start"
            description="Reserved when the game opens (-Xms)."
            value={settings.minMemoryMb}
            min={512}
            max={settings.maxMemoryMb}
            step={256}
            format={formatMemory}
            onChange={(v) => set({ minMemoryMb: v })}
          />
        </Group>
      </Section>

      <Section className="mt-7 first:mt-2" title="Game">
        <Group>
          <Row label="Game folder" description={<span className="selectable">{tildify(settings.gameDir ?? system.defaultGameDir)}</span>}>
            {settings.gameDir && (
              <Button variant="ghost" size="icon-sm" tip="Use the default folder" aria-label="Use the default folder" onClick={() => set({ gameDir: null })}>
                <RotateCcw />
              </Button>
            )}
            <Button variant="ghost" size="icon-sm" tip="Show in Finder" aria-label="Show in Finder" onClick={() => api.openFolder('game')}>
              <FolderOpen />
            </Button>
            <Button onClick={chooseGameDir} disabled={!isTauri}>
              Choose…
            </Button>
          </Row>
          <WindowRow settings={settings} set={set} />
          <Row label="Snapshots on the Play page" description="Offer the latest snapshot next to the latest release.">
            <Switch checked={settings.showSnapshots} onCheckedChange={(v) => set({ showSnapshots: v })} aria-label="Snapshots on the Play page" />
          </Row>
        </Group>
      </Section>
      <GameWindowPrefs />
      <Section className="mt-7" title="Downloads">
        <Group>
          <Row
            label="Download source"
            description={
              {
                auto: "Mojang, Modrinth and the loaders’ own sites. If one is blocked or fails, a mirror takes over.",
                official: "Only the official sites, never a mirror.",
                mirror: "Mirrors first, for networks that block Minecraft. Every file is still checked against the official SHA-1."
              }[settings.downloadSource ?? "auto"]
            }
          >
            <Select
              aria-label="Download source"
              options={[
                { value: "auto", label: "Automatic" },
                { value: "official", label: "Official sites only" },
                { value: "mirror", label: "Mirrors first" }
              ]}
              value={settings.downloadSource ?? "auto"}
              onValueChange={(v) => set({ downloadSource: v as "auto" | "official" | "mirror" })}
              className="w-[200px]"
            />
          </Row>
          <SliderRow
            label="Parallel downloads"
            description="Files fetched at once. Each is checked by SHA-1, so ones you have are skipped."
            value={settings.concurrency}
            min={8}
            max={128}
            step={8}
            format={String}
            onChange={(v) => set({ concurrency: v })}
          />
        </Group>
      </Section>
    </>
  )
}

// ------------------------------------------------------------------ java

/** Java for the game: which runtime, one-click downloads, arguments. */
export function JavaSection() {
  const launcher = useLauncherContext()
  const [custom, setCustom] = useState<JavaInstall | null>(null)
  const settings = launcher.settings
  if (!settings) return <Loader2 className="mx-auto mt-16 size-5 animate-spin text-fg-3" />
  const set = launcher.updateSettings
  const { javas, javaScanning } = launcher

  const all = [...(javas ?? [])]
  if (custom && !all.some((j) => j.path === custom.path)) all.push(custom)
  const options = [
    { value: 'auto', label: 'Automatic' },
    ...all.map((j) => ({ value: j.path, label: `Java ${j.major} · ${j.arch === 'arm64' ? 'arm64' : 'x86_64'} · ${j.vendor}` }))
  ]

  const browse = async () => {
    if (!isTauri) return
    const path = await open({ title: 'Choose a java executable', directory: false, multiple: false, defaultPath: '/Library/Java/JavaVirtualMachines' })
    if (typeof path !== 'string') return
    try {
      const j = await api.probeJava(path)
      setCustom(j)
      set({ javaPath: j.path })
      toast(`Using Java ${j.version} (${j.arch})`)
    } catch (err) {
      toast.error(errorMessage(err))
    }
  }

  return (
    <>
      <Section className="mt-7 first:mt-2" title="Runtime" description="Automatic picks a native arm64 JDK that fits each version, and only uses x86_64 through Rosetta 2 when it has to.">
        <Group>
          <Row label="Java" description={settings.javaPath ? <span className="selectable font-mono text-xs">{settings.javaPath}</span> : 'Recommended'}>
            <Select
              aria-label="Java"
              options={options}
              value={settings.javaPath ?? 'auto'}
              onValueChange={(v) => set({ javaPath: v === 'auto' ? null : v })}
              className="w-[260px]"
            />
            <Button onClick={browse} disabled={!isTauri}>
              Choose…
            </Button>
          </Row>
          <Row
            label="Native LWJGL for 1.13 to 1.18"
            description="Uses Mojang’s LWJGL 3.3.1 with arm64 natives, so these versions run without Rosetta."
          >
            <Switch checked={settings.patchLwjglArm64} onCheckedChange={(v) => set({ patchLwjglArm64: v })} aria-label="Native LWJGL" />
          </Row>
        </Group>
      </Section>


      <Section className="mt-7" title="Get Java" description="Temurin from Adoptium, checked and kept with the Java your servers use. Play also gets the right one by itself when it’s missing.">
        <Group>
          {JAVA_OFFERS.map((o) => {
            const key = o.x64 ? `${o.major}-x64` : String(o.major)
            const job = launcher.javaJobs[key]
            const have = javas?.some((j) => j.major === o.major && (o.x64 ? j.arch === 'x86_64' : j.arch !== 'x86_64'))
            return (
              <Row key={key} label={`Java ${o.major}${o.x64 ? ' for Intel' : ''}`} description={o.for}>
                {job ? (
                  <span className="flex items-center gap-2 text-sm tabular-nums text-fg-2">
                    <Loader2 className="size-3.5 animate-spin" />
                    {job.total ? `${Math.round((job.received / job.total) * 100)}%` : 'Starting'}
                  </span>
                ) : have ? (
                  <span className="flex items-center gap-1.5 text-sm text-fg-3">
                    <Check className="size-3.5 text-success" /> Installed
                  </span>
                ) : (
                  <Button size="sm" onClick={() => launcher.installJava(o.major, o.x64)}>
                    <Download />
                    Download
                  </Button>
                )}
              </Row>
            )
          })}
        </Group>
      </Section>
      <Section
        className="mt-7"
        title="Installed"
        description="Found in /Library/Java, Homebrew, SDKMAN, asdf, jenv and the official launcher’s runtimes."
        action={
          <Button variant="ghost" size="sm" onClick={launcher.rescanJava} disabled={javaScanning}>
            {javaScanning ? <Loader2 className="animate-spin" /> : <RefreshCw />}
            Rescan
          </Button>
        }
      >
        <Group>
          {(javas ?? []).length === 0 ? (
            <Row
              label={javaScanning ? 'Looking for Java…' : 'No Java found'}
              description={javaScanning ? undefined : 'Install Temurin for macOS (aarch64), or run: brew install --cask temurin'}
            />
          ) : (
            javas!.map((j) => (
              <div key={j.path} className="flex min-h-13 items-center gap-3 px-4 py-2.5">
                <span
                  className={cn(
                    'w-[58px] shrink-0 rounded-[5px] px-1.5 py-px text-center text-xs font-medium',
                    j.arch === 'arm64' ? 'bg-success/15 text-success' : 'bg-warning/15 text-warning'
                  )}
                >
                  {j.arch === 'arm64' ? 'arm64' : 'x86_64'}
                </span>
                <div className="min-w-0 flex-1 leading-tight">
                  <div className="text-base">
                    Java {j.version} <span className="text-fg-3">· {j.vendor}</span>
                  </div>
                  <div className="selectable truncate font-mono text-xs text-fg-3" title={j.path}>
                    {tildify(j.path)}
                  </div>
                </div>
                {settings.javaPath === j.path && <span className="text-sm text-fg-2">In use</span>}
              </div>
            ))
          )}
        </Group>
      </Section>

      <Section
        className="mt-7 first:mt-2"
        title="Java arguments"
        description="Extra flags passed before the game starts. Quotes work."
        action={
          <Button variant="ghost" size="sm" onClick={() => set({ jvmArgs: DEFAULT_JVM_ARGS })}>
            Reset
          </Button>
        }
      >
        <textarea
          value={settings.jvmArgs}
          onChange={(e) => set({ jvmArgs: e.target.value })}
          rows={3}
          spellCheck={false}
          aria-label="Java arguments"
          className="w-full resize-y rounded-[10px] bg-fill px-3 py-2.5 font-mono text-sm leading-relaxed text-fg outline-none transition-colors placeholder:text-fg-3 hover:bg-fill-strong focus:bg-fill-strong focus-visible:outline-2 focus-visible:outline-accent/50"
        />
      </Section>
    </>
  )
}


/** What Multisurf's own window does while the game runs. Kept in this window, not the launcher. */
function GameWindowPrefs() {
  const prefs = usePrefs()
  return (
    <Section className="mt-7" title="While you play">
      <Group>
        <Row label="When the game opens" description="What the Multisurf window does once Minecraft is running.">
          <Segmented
            label="When the game opens"
            value={prefs.onGameStart}
            onValueChange={(v) => setPrefs({ onGameStart: v as typeof prefs.onGameStart })}
            options={[
              { value: 'stay', label: 'Stay open' },
              { value: 'minimize', label: 'Minimize' },
              { value: 'hide', label: 'Hide' }
            ]}
          />
        </Row>
        <Row label="Come back when the game closes" description="Shows the Multisurf window again after it was minimized or hidden.">
          <Switch
            checked={prefs.restoreOnGameExit}
            disabled={prefs.onGameStart === 'stay'}
            onCheckedChange={(v) => setPrefs({ restoreOnGameExit: v })}
            aria-label="Come back when the game closes"
          />
        </Row>
        <Row label="Show the console when the game opens" description="Switches to the game’s log, to follow along or spot problems.">
          <Switch checked={prefs.consoleOnGameStart} onCheckedChange={(v) => setPrefs({ consoleOnGameStart: v })} aria-label="Show the console when the game opens" />
        </Row>
      </Group>
    </Section>
  )
}
