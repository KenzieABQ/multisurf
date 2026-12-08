import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { ArrowUpRight, Check, Loader2, RotateCw } from 'lucide-react'
import type { ServerKind, ServerSummary, VersionOption } from '@shared/types'
import { TitleBar } from '@/components/chrome'
import { BrandIcon } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Slider } from '@/components/ui/slider'
import { useSystemInfo } from '@/lib/hooks'
import { KIND_TECH } from '@/lib/status'
import { cn, errorMessage, formatMemory } from '@/lib/utils'

const STEPS = [
  { id: 'name', label: 'Name' },
  { id: 'style', label: 'Play style' },
  { id: 'version', label: 'Version' },
  { id: 'memory', label: 'Memory' },
  { id: 'confirm', label: 'Review' }
] as const
type Step = (typeof STEPS)[number]['id']

type Style = 'plain' | 'plugins' | 'mods'
const MOD_LOADERS: { kind: ServerKind; text: string }[] = [
  { kind: 'fabric', text: 'Light and quick to update. Most popular for new mods.' },
  { kind: 'neoforge', text: 'Big content mods and most modern modpacks.' },
  { kind: 'forge', text: 'The original loader, for older mods and modpacks.' },
  { kind: 'quilt', text: 'A Fabric offshoot that runs most Fabric mods too.' }
]
const PLUGIN_SERVERS: { kind: ServerKind; text: string }[] = [
  { kind: 'paper', text: 'Fast, and runs nearly every plugin. The usual choice.' },
  { kind: 'purpur', text: 'Paper with many more settings to tweak gameplay.' },
  { kind: 'folia', text: 'Paper for very busy servers with many CPU cores. Fewer plugins work.' },
  { kind: 'spigot', text: 'The original plugin server. Built on your Mac the first time (a few minutes).' }
]

const EULA_URL = 'https://aka.ms/MinecraftEULA'

interface Props {
  firstServer: boolean
  onCancel?: () => void
  onCreated: (server: ServerSummary) => void
  /** preselects a Minecraft version, e.g. from "Host a server" on the Versions page. */
  initialVersion?: string
}

export function NewServerWizard({ firstServer, onCancel, onCreated, initialVersion }: Props) {
  const info = useSystemInfo()
  const [stepIndex, setStepIndex] = useState(0)
  const [reached, setReached] = useState(0)
  const [name, setName] = useState('')
  const [style, setStyle] = useState<Style>('plain')
  const [loader, setLoader] = useState<ServerKind>('fabric')
  const [software, setSoftware] = useState<ServerKind>('paper')
  const [snapshots, setSnapshots] = useState(false)
  const [versions, setVersions] = useState<Partial<Record<ServerKind, VersionOption[]>>>({})
  const [versionError, setVersionError] = useState<Partial<Record<ServerKind, string>>>({})
  const [version, setVersion] = useState<string | null>(initialVersion ?? null)
  const [memoryMb, setMemoryMb] = useState<number | null>(null)
  const [eula, setEula] = useState(false)
  const [startWhenReady, setStartWhenReady] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const nameField = useRef<HTMLInputElement>(null)

  const kind: ServerKind = style === 'plain' ? 'vanilla' : style === 'plugins' ? software : loader
  const step: Step = STEPS[stepIndex].id
  const all = versions[kind]
  const hasSnapshots = !!all?.some((v) => v.snapshot)
  const list = all && (snapshots ? all : all.filter((v) => !v.snapshot || v.id === version))
  const memory = memoryMb ?? (style === 'mods' ? Math.min(info?.maxMemoryMb ?? 4096, Math.max(info?.recommendedMemoryMb ?? 2048, 4096)) : (info?.recommendedMemoryMb ?? 2048))

  function loadVersions(k: ServerKind) {
    setVersionError((e) => ({ ...e, [k]: undefined }))
    window.api
      .listVersions(k)
      .then((v) => setVersions((all) => ({ ...all, [k]: v })))
      .catch((err) => setVersionError((e) => ({ ...e, [k]: errorMessage(err) })))
  }

  // Fetch the version list in the background as soon as the server type is known.
  useEffect(() => {
    if (!versions[kind]) loadVersions(kind)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind])

  // Keep the chosen version when it exists for the new type; otherwise take the latest.
  useEffect(() => {
    if (list && (!version || !list.some((v) => v.id === version))) setVersion((list.find((v) => !v.snapshot) ?? list[0])?.id ?? null)
  }, [list, version])

  useEffect(() => {
    if (step === 'name') nameField.current?.focus()
  }, [step])

  function validate(): string | null {
    if (step === 'name' && !name.trim()) return 'Give your server a name.'
    if (step === 'name' && name.trim().length > 40) return 'Keep the name under 40 characters.'
    if (step === 'version' && versionError[kind]) return 'The version list didn’t load. Try again.'
    if (step === 'version' && !version) return 'Wait for the versions to load, then choose one.'
    if (step === 'confirm' && !eula) return 'Accept the Minecraft EULA to create the server.'
    return null
  }

  function goTo(index: number) {
    setError(null)
    setStepIndex(index)
    setReached((r) => Math.max(r, index))
  }

  async function next(e?: FormEvent) {
    e?.preventDefault()
    if (creating) return
    const problem = validate()
    if (problem) return setError(problem)
    setError(null)
    if (step !== 'confirm') return goTo(stepIndex + 1)

    setCreating(true)
    try {
      onCreated(await window.api.createServer({ name: name.trim(), kind, version: version!, memoryMb: memory, eulaAccepted: eula, startWhenReady }))
    } catch (err) {
      setError(errorMessage(err))
      setCreating(false)
    }
  }

  function back() {
    if (stepIndex === 0) onCancel?.()
    else goTo(stepIndex - 1)
  }

  return (
    <div className="flex h-full flex-col">
      <TitleBar title={firstServer ? 'Welcome' : 'New server'} />
      <div className="flex min-h-0 flex-1">
        {/* Steps you've already reached can be revisited. */}
        <ol className="hidden w-56 shrink-0 flex-col gap-1 px-6 pt-8 lg:flex" aria-label="Steps">
          {STEPS.map((s, i) => {
            const done = i < stepIndex
            const current = i === stepIndex
            return (
              <li key={s.id}>
                <button
                  type="button"
                  disabled={i > reached || creating}
                  onClick={() => goTo(i)}
                  aria-current={current ? 'step' : undefined}
                  className={cn(
                    'flex h-9 w-full items-center gap-3 rounded-lg px-2.5 text-left text-base transition-colors disabled:cursor-default',
                    current ? 'bg-selected text-fg' : i <= reached ? 'text-fg-2 hover:bg-hover hover:text-fg' : 'text-fg-3'
                  )}
                >
                  <span
                    className={cn(
                      'flex size-5 shrink-0 items-center justify-center rounded-full text-xs font-semibold tabular-nums',
                      done ? 'bg-accent text-on-accent' : current ? 'bg-tint/20 text-fg' : 'bg-fill text-fg-3'
                    )}
                  >
                    {done ? <Check className="size-3" strokeWidth={3.5} /> : i + 1}
                  </span>
                  {s.label}
                </button>
              </li>
            )
          })}
        </ol>

        <form onSubmit={next} className="flex min-h-0 flex-1 flex-col overflow-y-auto" noValidate>
          <div className="mx-auto flex w-full max-w-[600px] flex-1 flex-col px-10 pb-10 pt-8">
            <div className="text-sm text-fg-3 lg:hidden">
              Step {stepIndex + 1} of {STEPS.length}
            </div>

            {step === 'name' && (
              <Step
                title={firstServer ? 'Make your first server' : 'Make a new server'}
                description="Give it a name you’ll recognize. You can change it later."
              >
                <Input
                  ref={nameField}
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value)
                    setError(null)
                  }}
                  placeholder="Survival with friends"
                  aria-label="Server name"
                  aria-invalid={!!error}
                  maxLength={60}
                  className="h-11 px-3.5 text-lg"
                />
              </Step>
            )}

            {step === 'style' && (
              <Step title="How do you want to play?" description="You can make more servers later in a different style.">
                <div className="flex flex-col gap-2" role="radiogroup" aria-label="Play style">
                  <StyleCard
                    icon={<BrandIcon kind="vanilla" size={44} />}
                    title="Plain"
                    tech="Vanilla"
                    text="The game as it comes. Best for a first server."
                    selected={style === 'plain'}
                    onSelect={() => setStyle('plain')}
                  />
                  <StyleCard
                    icon={<BrandIcon kind={software} size={44} />}
                    title="Plugins"
                    tech={KIND_TECH[software]}
                    text="Add commands, protections and minigames. Friends don’t install anything. Runs faster too."
                    selected={style === 'plugins'}
                    onSelect={() => setStyle('plugins')}
                  />
                  <StyleCard
                    icon={<BrandIcon kind={loader} size={44} />}
                    title="Mods"
                    tech={KIND_TECH[loader]}
                    text="New blocks, items and creatures. Friends install the same mods in their game."
                    selected={style === 'mods'}
                    onSelect={() => setStyle('mods')}
                  />
                </div>
                {style !== 'plain' && (
                  <div className="animate-fade-in" key={style}>
                    <div className="mb-2 text-sm text-fg-2">
                      {style === 'mods' ? 'Mod loader: use the one your mods or modpack are made for.' : 'Server software: all of them run Bukkit and Spigot plugins.'}
                    </div>
                    <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label={style === 'mods' ? 'Mod loader' : 'Server software'}>
                      {(style === 'mods' ? MOD_LOADERS : PLUGIN_SERVERS).map((l) => (
                        <button
                          key={l.kind}
                          type="button"
                          role="radio"
                          aria-checked={(style === 'mods' ? loader : software) === l.kind}
                          onClick={() => (style === 'mods' ? setLoader(l.kind) : setSoftware(l.kind))}
                          className={cn(
                            'flex flex-col items-start gap-2 rounded-xl p-3 text-left transition-colors',
                            (style === 'mods' ? loader : software) === l.kind ? 'bg-selected shadow-[inset_0_0_0_1.5px_var(--color-accent)]' : 'bg-tint/[0.03] hover:bg-hover'
                          )}
                        >
                          <span className="flex items-center gap-2">
                            <BrandIcon kind={l.kind} size={24} className="rounded-[5px]" />
                            <span className="text-base font-semibold">{KIND_TECH[l.kind]}</span>
                          </span>
                          <span className="text-sm text-fg-3">{l.text}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </Step>
            )}

            {step === 'version' && (
              <Step title="Which Minecraft version?" description="Friends need the same version in their game. The latest is usually right.">
                {hasSnapshots && (
                  <label className="-mt-2 flex items-center gap-2 text-sm text-fg-2">
                    <Checkbox checked={snapshots} onCheckedChange={(v) => setSnapshots(v === true)} />
                    Show snapshots (test versions of what’s coming)
                  </label>
                )}
                {versionError[kind] ? (
                  <div className="flex items-center justify-between gap-4 rounded-xl bg-tint/[0.035] px-4 py-3 text-base">
                    <span className="text-fg-2">Couldn’t load {KIND_TECH[kind]} versions. Check your internet connection.</span>
                    <Button onClick={() => loadVersions(kind)}>
                      <RotateCw />
                      Try again
                    </Button>
                  </div>
                ) : !list ? (
                  <div className="flex items-center gap-2 text-base text-fg-2">
                    <Loader2 className="size-4 animate-spin" /> Loading {KIND_TECH[kind]} versions
                  </div>
                ) : (
                  <div className="max-h-80 overflow-y-auto rounded-xl bg-tint/[0.035] p-1" role="radiogroup" aria-label="Minecraft version">
                    {list.map((v) => (
                      <button
                        type="button"
                        key={v.id}
                        role="radio"
                        aria-checked={version === v.id}
                        onClick={() => {
                          setVersion(v.id)
                          setError(null)
                        }}
                        onDoubleClick={() => next()}
                        className={cn('flex h-9 w-full items-center justify-between rounded-lg px-3 text-left text-base tabular-nums', version === v.id ? 'bg-selected' : 'hover:bg-hover')}
                      >
                        <span className="flex items-center gap-2">
                          {v.id}
                          {v.latest && <span className="rounded-[5px] bg-fill-strong px-1.5 py-px text-xs text-fg-2">Latest</span>}
                          {v.snapshot && <span className="rounded-[5px] bg-warning/15 px-1.5 py-px text-xs text-warning">Snapshot</span>}
                        </span>
                        {version === v.id && <Check className="size-4" aria-hidden="true" />}
                      </button>
                    ))}
                  </div>
                )}
              </Step>
            )}

            {step === 'memory' && (
              <Step
                title="How much memory can it use?"
                description={`More memory helps with more players and bigger worlds. Your Mac has ${info ? formatMemory(info.totalMemoryMb) : 'some'} in total.`}
              >
                <div className="flex items-baseline justify-between">
                  <span className="text-3xl font-semibold tabular-nums tracking-tight">{formatMemory(memory)}</span>
                  {info && memoryMb === null && <span className="text-sm text-fg-2">Recommended for {style === 'mods' ? 'mods on ' : ''}your Mac</span>}
                </div>
                <Slider min={1024} max={info?.maxMemoryMb ?? 4096} step={512} value={[memory]} onValueChange={([v]) => setMemoryMb(v)} aria-label="Server memory" />
                <div className="-mt-3 flex justify-between text-sm text-fg-3">
                  <span>1 GB</span>
                  <span>{formatMemory(info?.maxMemoryMb ?? 4096)}</span>
                </div>
                <p className="text-sm text-fg-3">
                  {style === 'mods' ? 'Mods need more: 4 GB suits most modpacks.' : '2 GB is plenty for a few friends.'} You can change this later.
                </p>
              </Step>
            )}

            {step === 'confirm' && (
              <Step
                title="Ready to create"
                description={
                  kind === 'spigot'
                    ? 'Multisurf downloads Java and builds Spigot on this Mac with Spigot’s BuildTools. That takes a few minutes the first time, and needs Apple’s developer tools (git).'
                    : 'Multisurf downloads everything it needs, including Java. The first time takes a minute or two.'
                }
              >
                <div className="flex items-center gap-4 rounded-xl bg-tint/[0.035] p-4">
                  <BrandIcon kind={kind} size={48} />
                  <div className="min-w-0">
                    <div className="truncate text-lg font-semibold">{name.trim()}</div>
                    <div className="text-sm text-fg-2">
                      {KIND_TECH[kind]} · Minecraft {version} · {formatMemory(memory)}
                    </div>
                  </div>
                </div>
                <div className="flex flex-col gap-3.5 pt-1">
                  <label className="flex items-start gap-3 text-base">
                    <Checkbox
                      checked={eula}
                      onCheckedChange={(v) => {
                        setEula(v === true)
                        setError(null)
                      }}
                      className="mt-0.5"
                      aria-invalid={!!error && !eula}
                    />
                    <span>
                      I accept the{' '}
                      <button type="button" className="inline-flex items-center gap-0.5 underline decoration-fg-3 underline-offset-2 hover:decoration-fg" onClick={() => window.api.openExternal(EULA_URL)}>
                        Minecraft EULA
                        <ArrowUpRight className="size-3" aria-hidden="true" />
                      </button>
                      <span className="mt-0.5 block text-sm text-fg-3">Mojang requires this for every server.</span>
                    </span>
                  </label>
                  <label className="flex items-center gap-3 text-base">
                    <Checkbox checked={startWhenReady} onCheckedChange={(v) => setStartWhenReady(v === true)} />
                    Start the server when it’s ready
                  </label>
                </div>
              </Step>
            )}

            {error && (
              <p role="alert" className="mt-4 text-base text-danger">
                {error}
              </p>
            )}

            <div className="mt-auto flex items-center justify-between pt-10">
              {stepIndex > 0 || onCancel ? (
                <Button variant="ghost" size="lg" onClick={back} disabled={creating}>
                  {stepIndex === 0 ? 'Cancel' : 'Back'}
                </Button>
              ) : (
                <span />
              )}
              <Button type="submit" variant="primary" size="lg" disabled={creating}>
                {creating && <Loader2 className="animate-spin" />}
                {step === 'confirm' ? 'Create server' : 'Continue'}
              </Button>
            </div>
          </div>
        </form>
      </div>
    </div>
  )
}

function Step({ title, description, children }: { title: string; description: string; children: ReactNode }) {
  return (
    <section className="mt-1.5 flex animate-fade-in flex-col gap-6">
      <div className="flex flex-col gap-1.5">
        <h1 className="text-2xl font-semibold tracking-[-0.015em]">{title}</h1>
        <p className="text-base text-fg-2">{description}</p>
      </div>
      {children}
    </section>
  )
}

function StyleCard({ icon, title, tech, text, selected, onSelect }: { icon: ReactNode; title: string; tech: string; text: string; selected: boolean; onSelect: () => void }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onSelect}
      className={cn(
        'flex items-center gap-4 rounded-xl p-4 text-left transition-colors',
        selected ? 'bg-selected shadow-[inset_0_0_0_1.5px_var(--color-accent)]' : 'bg-tint/[0.03] hover:bg-hover'
      )}
    >
      {icon}
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-2">
          <span className="text-lg font-semibold">{title}</span>
          <span className="text-sm text-fg-3">{tech}</span>
        </span>
        <span className="mt-0.5 block text-sm text-fg-2">{text}</span>
      </span>
      <span className={cn('flex size-5 shrink-0 items-center justify-center rounded-full', selected ? 'bg-accent text-on-accent' : 'bg-fill-strong')}>
        {selected && <Check className="size-3" strokeWidth={3.5} />}
      </span>
    </button>
  )
}
