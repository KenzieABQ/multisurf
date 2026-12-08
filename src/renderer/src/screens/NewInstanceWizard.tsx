import { useEffect, useMemo, useRef, useState } from 'react'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import { ArrowLeft, Check, Loader2, RotateCw, Search } from 'lucide-react'
import { toast } from 'sonner'
import { api, LOADER_LABEL, type Instance, type Loader, type LoaderBuild, type LoaderGame } from '@/lib/api'
import type { Launcher } from '@/lib/useLauncher'
import { cn, errorMessage } from '@/lib/utils'
import { BrandIcon } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Segmented } from '@/components/ui/segmented'

// Making an instance, step by step: which loader, which Minecraft version (every
// release, snapshot, beta and alpha the loader has), which loader build, then a name.

type Step = 'loader' | 'version' | 'build' | 'name'
type Channel = 'release' | 'snapshot' | 'old'

const LOADERS: { value: Loader; text: string }[] = [
  { value: 'vanilla', text: 'The game as Mojang made it. Resource packs, shaders with a loader only.' },
  { value: 'fabric', text: 'Light and quick to update. Most performance and new mods.' },
  { value: 'quilt', text: 'A Fabric offshoot that runs most Fabric mods too.' },
  { value: 'neoforge', text: 'Big content mods and most modern modpacks (1.20.2 and up).' },
  { value: 'forge', text: 'The classic loader, for older mods and modpacks.' }
]

interface Option {
  id: string
  channel: Channel
  date?: string
  installed?: boolean
}

interface Props {
  launcher: Launcher
  open: boolean
  onClose: () => void
  onCreated: (i: Instance) => void
}

export function NewInstanceWizard({ launcher, open, onClose, onCreated }: Props) {
  const [step, setStep] = useState<Step>('loader')
  const [loader, setLoader] = useState<Loader>('fabric')
  const [channel, setChannel] = useState<Channel>('release')
  const [query, setQuery] = useState('')
  const [minecraft, setMinecraft] = useState('')
  const [games, setGames] = useState<Partial<Record<Loader, LoaderGame[] | string>>>({})
  const [builds, setBuilds] = useState<LoaderBuild[] | string | null>(null)
  const [build, setBuild] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const job = launcher.libraryJobs['new-instance']

  useEffect(() => {
    if (!open) return
    setStep('loader')
    setLoader('fabric')
    setChannel('release')
    setQuery('')
    setMinecraft('')
    setBuild(null)
    setName('')
  }, [open])

  // Each loader's Minecraft list, fetched once per opening.
  const loadGames = (l: Loader) => {
    if (l === 'vanilla') return
    setGames((g) => ({ ...g, [l]: undefined }))
    api
      .loaderGames(l)
      .then((list) => setGames((g) => ({ ...g, [l]: list })))
      .catch((e) => setGames((g) => ({ ...g, [l]: errorMessage(e) })))
  }
  useEffect(() => {
    if (open && loader !== 'vanilla' && games[loader] === undefined) loadGames(loader)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, loader])

  const options: Option[] | string | null = useMemo(() => {
    if (loader === 'vanilla') {
      const list = launcher.versions?.versions
      if (!list) return null
      return list.map((v) => ({
        id: v.id,
        channel: v.kind === 'release' ? 'release' : v.kind === 'snapshot' ? 'snapshot' : 'old',
        date: v.releaseTime,
        installed: v.installed
      }))
    }
    const g = games[loader]
    if (g === undefined || typeof g === 'string') return g ?? null
    return g.map((v) => ({ id: v.version, channel: v.stable ? 'release' : 'snapshot' }))
  }, [loader, games, launcher.versions])

  const channels = useMemo(() => {
    if (!Array.isArray(options)) return ['release'] as Channel[]
    return (['release', 'snapshot', 'old'] as Channel[]).filter((c) => options.some((o) => o.channel === c))
  }, [options])

  const shown = useMemo(() => {
    if (!Array.isArray(options)) return []
    const q = query.trim().toLowerCase()
    return options.filter((o) => (q ? o.id.toLowerCase().includes(q) : o.channel === channel))
  }, [options, channel, query])

  // Pick the newest release when the list arrives or the loader changes.
  useEffect(() => {
    if (!Array.isArray(options)) return
    if (options.some((o) => o.id === minecraft)) return
    setMinecraft(options.find((o) => o.channel === 'release')?.id ?? options[0]?.id ?? '')
  }, [options, minecraft])

  // Loader builds for the chosen version.
  useEffect(() => {
    if (step !== 'build' || loader === 'vanilla' || !minecraft) return
    let alive = true
    setBuilds(null)
    api
      .loaderBuilds(loader, minecraft)
      .then((list) => {
        if (!alive) return
        setBuilds(list)
        setBuild((list.find((b) => b.recommended) ?? list.find((b) => !b.beta) ?? list[0])?.version ?? null)
      })
      .catch((e) => alive && setBuilds(errorMessage(e)))
    return () => {
      alive = false
    }
  }, [step, loader, minecraft])

  const steps: Step[] = loader === 'vanilla' ? ['loader', 'version', 'name'] : ['loader', 'version', 'build', 'name']
  const at = steps.indexOf(step)
  const next = () => setStep(steps[Math.min(at + 1, steps.length - 1)])
  const back = () => setStep(steps[Math.max(at - 1, 0)])
  const fallbackName = `${LOADER_LABEL[loader]} ${minecraft}`

  const create = async () => {
    setBusy(true)
    try {
      const instance = await api.createInstance(name.trim() || fallbackName, minecraft, loader, loader === 'vanilla' ? null : build)
      toast(`Made ${instance.name}`)
      onCreated(instance)
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const canNext = step === 'loader' || (step === 'version' && !!minecraft) || (step === 'build' && !!build)

  return (
    <DialogPrimitive.Root open={open} onOpenChange={(v) => !v && !busy && onClose()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 animate-fade-in bg-[var(--scrim)]" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          onEscapeKeyDown={(e) => busy && e.preventDefault()}
          className="fixed left-1/2 top-1/2 z-50 flex h-[min(560px,calc(100vh-64px))] w-[min(600px,calc(100vw-48px))] -translate-x-1/2 -translate-y-1/2 animate-pop-in flex-col rounded-[16px] bg-menu shadow-[0_0_0_0.5px_rgb(var(--tint-rgb)/0.14),0_24px_60px_var(--drop-strong)]"
        >
          <header className="shrink-0 px-6 pb-3 pt-5">
            <DialogPrimitive.Title className="text-lg font-semibold">New instance</DialogPrimitive.Title>
            <ol className="mt-2 flex items-center gap-1.5 text-xs text-fg-3">
              {steps.map((s, i) => (
                <li key={s} className={cn('flex items-center gap-1.5', i === at && 'font-medium text-fg', i < at && 'text-fg-2')}>
                  {i > 0 && <span aria-hidden="true">›</span>}
                  {s === 'loader' ? 'Loader' : s === 'version' ? 'Minecraft' : s === 'build' ? `${LOADER_LABEL[loader]} version` : 'Name'}
                </li>
              ))}
            </ol>
          </header>

          <div className="flex min-h-0 flex-1 flex-col px-6">
            {step === 'loader' && (
              <div role="radiogroup" aria-label="Loader" className="flex flex-col gap-1.5 overflow-y-auto pb-2">
                {LOADERS.map((l) => (
                  <button
                    key={l.value}
                    type="button"
                    role="radio"
                    aria-checked={loader === l.value}
                    onClick={() => setLoader(l.value)}
                    onDoubleClick={() => {
                      setLoader(l.value)
                      setStep('version')
                    }}
                    className={cn(
                      'flex items-center gap-3 rounded-[12px] px-3 py-2.5 text-left transition-colors',
                      loader === l.value ? 'bg-accent/[0.12] shadow-[0_0_0_1.5px_var(--color-accent)]' : 'bg-tint/[0.035] hover:bg-tint/[0.06]'
                    )}
                  >
                    <BrandIcon kind={l.value} size={32} />
                    <div className="min-w-0 flex-1 leading-tight">
                      <div className="font-semibold">{LOADER_LABEL[l.value]}</div>
                      <div className="mt-0.5 text-sm text-fg-3">{l.text}</div>
                    </div>
                    {loader === l.value && <Check className="size-4 shrink-0 text-accent" />}
                  </button>
                ))}
              </div>
            )}

            {step === 'version' && (
              <>
                <div className="flex shrink-0 items-center gap-2 pb-2">
                  <div className="relative flex-1">
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-fg-3" aria-hidden="true" />
                    <Input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a version" aria-label="Find a version" className="pl-8" />
                  </div>
                  {channels.length > 1 && !query && (
                    <Segmented
                      label="Kind of version"
                      value={channels.includes(channel) ? channel : 'release'}
                      onValueChange={setChannel}
                      options={channels.map((c) => ({ value: c, label: c === 'release' ? 'Releases' : c === 'snapshot' ? 'Snapshots' : 'Betas & alphas' }))}
                    />
                  )}
                </div>
                {typeof options === 'string' ? (
                  <div className="flex flex-col items-start gap-2 py-6 text-sm">
                    <p className="text-danger">Couldn’t get {LOADER_LABEL[loader]}’s versions: {options}</p>
                    <Button size="sm" onClick={() => loadGames(loader)}>
                      <RotateCw />
                      Try again
                    </Button>
                  </div>
                ) : !options ? (
                  <Loader2 className="mx-auto mt-12 size-5 animate-spin text-fg-3" />
                ) : (
                  <List
                    label="Minecraft version"
                    value={minecraft}
                    onChange={setMinecraft}
                    onPick={next}
                    empty="No versions match."
                    rows={shown.map((o) => ({
                      id: o.id,
                      title: o.id,
                      note: [o.installed && 'Downloaded', o.date && new Date(o.date).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })].filter(Boolean).join(' · '),
                      tag: o.channel === 'snapshot' ? 'Snapshot' : o.channel === 'old' ? (o.id.startsWith('a') ? 'Alpha' : 'Beta') : undefined
                    }))}
                  />
                )}
              </>
            )}

            {step === 'build' && (
              <>
                <p className="shrink-0 pb-2 text-sm text-fg-3">
                  The {LOADER_LABEL[loader]} version for Minecraft {minecraft}. The recommended one suits most mods.
                </p>
                {typeof builds === 'string' ? (
                  <p className="py-6 text-sm text-danger">{builds}</p>
                ) : !builds ? (
                  <Loader2 className="mx-auto mt-12 size-5 animate-spin text-fg-3" />
                ) : (
                  <List
                    label={`${LOADER_LABEL[loader]} version`}
                    value={build ?? ''}
                    onChange={setBuild}
                    onPick={next}
                    empty={`${LOADER_LABEL[loader]} has no builds for Minecraft ${minecraft}.`}
                    rows={builds.map((b) => ({ id: b.version, title: b.version, tag: b.recommended ? 'Recommended' : b.beta ? 'Beta' : undefined, good: b.recommended }))}
                  />
                )}
              </>
            )}

            {step === 'name' && (
              <div className="flex flex-col gap-4">
                <label className="flex flex-col gap-1.5 text-sm text-fg-2">
                  Name
                  <Input
                    autoFocus
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && !busy && void create()}
                    placeholder={fallbackName}
                    maxLength={60}
                    disabled={busy}
                  />
                </label>
                <dl className="flex flex-col gap-1.5 rounded-[12px] bg-tint/[0.035] px-4 py-3 text-sm">
                  <Row label="Minecraft">{minecraft}</Row>
                  <Row label="Loader">{loader === 'vanilla' ? 'None (vanilla)' : `${LOADER_LABEL[loader]} ${build ?? ''}`}</Row>
                </dl>
                <p className="text-xs text-fg-3">
                  {loader === 'forge' || loader === 'neoforge'
                    ? `${LOADER_LABEL[loader]} is set up on this Mac the first time, which takes a minute. Mods come from Discover (Modrinth or CurseForge) or as .jar files you drop in.`
                    : loader === 'vanilla'
                      ? 'It gets its own resource packs and worlds, apart from your other instances.'
                      : 'Mods come from Discover (Modrinth or CurseForge) or as .jar files you drop in.'}
                </p>
                {busy && (
                  <p className="flex items-center gap-2 text-sm text-fg-2">
                    <Loader2 className="size-4 animate-spin" />
                    {job?.label || 'Setting up…'}
                  </p>
                )}
              </div>
            )}
          </div>

          <footer className="flex shrink-0 items-center gap-2 border-t border-separator px-6 py-3">
            {at > 0 && (
              <Button onClick={back} disabled={busy}>
                <ArrowLeft />
                Back
              </Button>
            )}
            <span className="flex-1" />
            <Button onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            {step === 'name' ? (
              <Button variant="primary" onClick={() => void create()} disabled={busy || !minecraft}>
                {busy && <Loader2 className="animate-spin" />}
                {busy ? 'Making' : 'Make instance'}
              </Button>
            ) : (
              <Button variant="primary" onClick={next} disabled={!canNext}>
                Continue
              </Button>
            )}
          </footer>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}

interface RowData {
  id: string
  title: string
  note?: string
  tag?: string
  good?: boolean
}

/** A scrolling radio list: click to choose, double-click (or Return) to choose and go on. */
function List({ label, rows, value, onChange, onPick, empty }: { label: string; rows: RowData[]; value: string; onChange: (id: string) => void; onPick: () => void; empty: string }) {
  const box = useRef<HTMLDivElement>(null)
  // Keep the chosen row in view as it changes (arrow keys, a list that just loaded).
  useEffect(() => {
    box.current?.querySelector<HTMLElement>(`[data-id="${CSS.escape(value)}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [value, rows.length])
  if (rows.length === 0) return <p className="py-6 text-center text-sm text-fg-3">{empty}</p>
  return (
    <div
      ref={box}
      role="radiogroup"
      aria-label={label}
      tabIndex={-1}
      className="-mx-2 min-h-0 flex-1 overflow-y-auto pb-2"
      onKeyDown={(e) => {
        const i = rows.findIndex((r) => r.id === value)
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault()
          const n = rows[Math.max(0, Math.min(rows.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))]
          if (n) onChange(n.id)
        } else if (e.key === 'Enter' && value) onPick()
      }}
    >
      {rows.map((r) => (
        <button
          key={r.id}
          type="button"
          role="radio"
          aria-checked={value === r.id}
          data-id={r.id}
          onClick={() => onChange(r.id)}
          onDoubleClick={() => {
            onChange(r.id)
            onPick()
          }}
          className={cn('flex h-9 w-full items-center gap-3 rounded-[8px] px-2 text-left text-sm', value === r.id ? 'bg-accent text-white' : 'hover:bg-hover')}
        >
          <span className="min-w-0 flex-1 truncate font-medium tabular-nums">{r.title}</span>
          {r.note && <span className={cn('shrink-0 text-xs', value === r.id ? 'text-white/80' : 'text-fg-3')}>{r.note}</span>}
          {r.tag && (
            <span
              className={cn(
                'shrink-0 rounded-[5px] px-1.5 py-px text-xs font-medium',
                value === r.id ? 'bg-white/20 text-white' : r.good ? 'bg-success/15 text-success' : 'bg-fill-strong text-fg-2'
              )}
            >
              {r.tag}
            </span>
          )}
        </button>
      ))}
    </div>
  )
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-fg-3">{label}</dt>
      <dd className="min-w-0 truncate text-right font-medium">{children}</dd>
    </div>
  )
}
