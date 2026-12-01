import { useEffect, useState, type ReactNode } from 'react'
import { open } from '@tauri-apps/plugin-dialog'
import { FolderOpen, Loader2, RefreshCw, RotateCcw } from 'lucide-react'
import { toast } from 'sonner'
import type { AppInfo, AppSettings } from '@shared/types'
import { api, isTauri, type JavaInstall } from '@/lib/api'
import { setAppearance, useAppearance, type Appearance } from '@/lib/appearance'
import type { Launcher } from '@/lib/useLauncher'
import { Group, Page, Row, Section } from '@/components/layout'
import { Button } from '@/components/ui/button'
import { NumberField } from '@/components/ui/number-field'
import { Segmented } from '@/components/ui/segmented'
import { Select } from '@/components/ui/select'
import { Slider } from '@/components/ui/slider'
import { Switch } from '@/components/ui/switch'
import { cn, errorMessage, formatMemory, tildify } from '@/lib/utils'

const DEFAULT_JVM_ARGS =
  '-XX:+UnlockExperimentalVMOptions -XX:+UseG1GC -XX:G1NewSizePercent=20 -XX:G1ReservePercent=20 -XX:MaxGCPauseMillis=50 -XX:G1HeapRegionSize=32M'

type Tab = 'game' | 'java' | 'servers' | 'appearance' | 'advanced'

export function LauncherSettingsPage({ launcher, actions }: { launcher: Launcher; actions: ReactNode }) {
  const [tab, setTab] = useState<Tab>('game')
  return (
    <Page title="Settings" actions={actions}>
      <Segmented
        label="Settings group"
        value={tab}
        onValueChange={setTab}
        className="mt-3"
        options={[
          { value: 'game', label: 'Game' },
          { value: 'java', label: 'Java' },
          { value: 'servers', label: 'Servers' },
          { value: 'appearance', label: 'Appearance' },
          { value: 'advanced', label: 'Advanced' }
        ]}
      />
      {launcher.settings && launcher.system ? (
        <>
          {tab === 'game' && <GameTab launcher={launcher} />}
          {tab === 'java' && <JavaTab launcher={launcher} />}
          {tab === 'servers' && <ServersTab />}
          {tab === 'appearance' && <AppearanceTab />}
          {tab === 'advanced' && <AdvancedTab launcher={launcher} />}
        </>
      ) : (
        <Loader2 className="mx-auto mt-16 size-5 animate-spin text-fg-3" />
      )}
    </Page>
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

function GameTab({ launcher }: { launcher: Launcher }) {
  const settings = launcher.settings!
  const system = launcher.system!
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
      <Section title="Memory" description={`This Mac has ${formatMemory(system.totalMemoryMb)}. ${formatMemory(suggested)} is plenty for vanilla; mod packs like more.`}>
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

      <Section title="Game">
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
          <Row label="Window size" description="Leave at 0 to let Minecraft decide.">
            <NumberField aria-label="Width" value={settings.windowWidth ?? 0} min={0} max={7680} step={10} onChange={(v) => set({ windowWidth: v || null })} commitOnBlur />
            <span className="text-fg-3">×</span>
            <NumberField aria-label="Height" value={settings.windowHeight ?? 0} min={0} max={4320} step={10} onChange={(v) => set({ windowHeight: v || null })} commitOnBlur />
          </Row>
          <Row label="Snapshots on the Play page" description="Offer the latest snapshot next to the latest release.">
            <Switch checked={settings.showSnapshots} onCheckedChange={(v) => set({ showSnapshots: v })} aria-label="Snapshots on the Play page" />
          </Row>
        </Group>
      </Section>
    </>
  )
}

// ------------------------------------------------------------------ java

function JavaTab({ launcher }: { launcher: Launcher }) {
  const settings = launcher.settings!
  const set = launcher.updateSettings
  const { javas, javaScanning } = launcher
  const [custom, setCustom] = useState<JavaInstall | null>(null)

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
      <Section title="Runtime" description="Automatic picks a native arm64 JDK that fits each version, and only uses x86_64 through Rosetta 2 when it has to.">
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

      <Section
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

// ------------------------------------------------------------ appearance

function AppearanceTab() {
  const a = useAppearance()
  const toggle = (key: keyof Appearance, label: string, description: string) => (
    <Row label={label} description={description}>
      <Switch checked={a[key] as boolean} onCheckedChange={(v) => setAppearance({ [key]: v })} aria-label={label} />
    </Row>
  )
  return (
    <>
      <Section title="Look">
        <Group>
          <Row label="Text size" description="Scales the whole window: text, controls and spacing.">
            <Segmented
              label="Text size"
              value={String(a.zoom)}
              onValueChange={(v) => setAppearance({ zoom: Number(v) })}
              options={[
                { value: '0.9', label: 'Small' },
                { value: '1', label: 'Default' },
                { value: '1.1', label: 'Large' },
                { value: '1.2', label: 'Larger' }
              ]}
            />
          </Row>
          <Row label="Appearance">
            <Segmented
              label="Appearance"
              value={a.theme}
              onValueChange={(theme) => setAppearance({ theme })}
              options={[
                { value: 'system', label: 'System' },
                { value: 'light', label: 'Light' },
                { value: 'dark', label: 'Dark' }
              ]}
            />
          </Row>
          <Row label="Higher contrast" description="Stronger lines and brighter secondary text.">
            <Switch checked={a.contrast === 'high'} onCheckedChange={(v) => setAppearance({ contrast: v ? 'high' : 'normal' })} aria-label="Higher contrast" />
          </Row>
          {toggle('reduceMotion', 'Reduce motion', 'Turns off animations and transitions.')}
          {toggle('sidebarArt', 'Sidebar landscape', 'The pixel-art sky at the top of the sidebar.')}
        </Group>
      </Section>
      <Section title="Console">
        <Group>
          {toggle('consoleColors', 'Colours', 'Highlight numbers, quotes, links and exceptions.')}
          <Row label="Text size">
            <NumberField aria-label="Console text size" value={a.consoleSize} min={10} max={20} unit="pt" onChange={(consoleSize) => setAppearance({ consoleSize })} />
          </Row>
        </Group>
      </Section>
    </>
  )
}

// --------------------------------------------------------------- servers

/** Multisurf's app-wide server settings, which live in the engine. */
function ServersTab() {
  const [settings, setSettings] = useState<AppSettings | null>(null)
  const [info, setInfo] = useState<AppInfo | null>(null)
  useEffect(() => {
    window.api.getAppSettings().then(setSettings).catch((err) => toast.error(errorMessage(err)))
    window.api.getAppInfo().then(setInfo).catch(() => {})
  }, [])
  const set = (patch: Partial<AppSettings>) =>
    window.api
      .setAppSettings(patch)
      .then(setSettings)
      .catch((err) => toast.error(errorMessage(err)))

  return (
    <>
      <Section title="While servers run">
        <Group>
          <Row label="Keep the Mac awake" description="Stops the Mac sleeping while a server runs, so friends don’t get disconnected. Closing the lid still sleeps it.">
            <Switch checked={settings?.preventSleep ?? false} disabled={!settings} onCheckedChange={(v) => set({ preventSleep: v })} aria-label="Keep the Mac awake" />
          </Row>
          <Row
            label="Quitting"
            description="Multisurf asks before quitting while a server runs, then saves every world and stops the servers. Closing the window does the same."
          />
        </Group>
      </Section>
      <Section title="Data" description="Servers, backups, their Java runtimes and downloads. The game can use those Java runtimes too.">
        <Group>
          <Row label="Server data" description={<span className="selectable">{info ? tildify(info.dataDir) : '…'}</span>}>
            <Button onClick={() => window.api.showDataFolder()}>
              <FolderOpen />
              Show in Finder
            </Button>
          </Row>
          <Row label="Server engine" description="Multisurf’s server engine, running in the background only while you use servers." />
        </Group>
      </Section>
    </>
  )
}

// -------------------------------------------------------------- advanced

function AdvancedTab({ launcher }: { launcher: Launcher }) {
  const settings = launcher.settings!
  const system = launcher.system!
  return (
    <>
      <Section title="Downloads">
        <Group>
          <SliderRow
            label="Parallel downloads"
            description="Files fetched at once. Each is checked by SHA-1, so ones you have are skipped."
            value={settings.concurrency}
            min={8}
            max={128}
            step={8}
            format={String}
            onChange={(v) => launcher.updateSettings({ concurrency: v })}
          />
        </Group>
      </Section>
      <Section title="Storage">
        <Group>
          <Row label="Launcher data" description={<span className="selectable">{tildify(system.dataDir)}</span>}>
            <Button onClick={() => api.openFolder('data')}>
              <FolderOpen />
              Show in Finder
            </Button>
          </Row>
          <Row label="Spruce Launcher" description={`Version ${system.launcherVersion} · ${system.arch === 'arm64' ? 'Apple Silicon' : system.arch}`} />
        </Group>
      </Section>
    </>
  )
}
