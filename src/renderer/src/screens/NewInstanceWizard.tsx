import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Loader2, RotateCw, Search } from 'lucide-react'
import { toast } from 'sonner'
import { api, LOADER_LABEL, type Instance, type Loader, type LoaderBuild, type LoaderGame } from '@/lib/api'
import type { Launcher } from '@/lib/useLauncher'
import { errorMessage } from '@/lib/utils'
import { BrandIcon } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Segmented } from '@/components/ui/segmented'
import { ChoiceCard, ChoiceList, WizardLayout, WizardStep } from '@/components/wizard'

// Making an instance, the same way as making a server: which loader, which Minecraft
// version (every release, snapshot, beta and alpha it has), which loader build, then
// a name and a last look.

type StepId = 'loader' | 'version' | 'build' | 'name'
type Channel = 'release' | 'snapshot' | 'old'

const LOADERS: { value: Loader; tech: string; text: string }[] = [
  { value: 'vanilla', tech: 'No mods', text: 'The game as Mojang made it, with its own worlds and resource packs.' },
  { value: 'fabric', tech: 'Mods', text: 'Light and quick to update. Most performance mods and new mods.' },
  { value: 'quilt', tech: 'Mods', text: 'A Fabric offshoot that runs most Fabric mods too.' },
  { value: 'neoforge', tech: 'Mods', text: 'Big content mods and most modern modpacks (1.20.2 and up).' },
  { value: 'forge', tech: 'Mods', text: 'The classic loader, for older mods and modpacks.' }
]

const CHANNEL_LABEL: Record<Channel, string> = { release: 'Releases', snapshot: 'Snapshots', old: 'Betas & alphas' }

interface Option {
  id: string
  channel: Channel
  date?: string
  installed?: boolean
}

interface Props {
  launcher: Launcher
  onCancel: () => void
  onCreated: (i: Instance) => void
}

export function NewInstanceWizard({ launcher, onCancel, onCreated }: Props) {
  const [stepIndex, setStepIndex] = useState(0)
  const [reached, setReached] = useState(0)
  const [loader, setLoader] = useState<Loader>('fabric')
  const [channel, setChannel] = useState<Channel>('release')
  const [query, setQuery] = useState('')
  const [minecraft, setMinecraft] = useState('')
  const [games, setGames] = useState<Partial<Record<Loader, LoaderGame[] | string>>>({})
  const [builds, setBuilds] = useState<LoaderBuild[] | string | null>(null)
  const [build, setBuild] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const job = launcher.libraryJobs['new-instance']

  const steps: { id: StepId; label: string }[] = [
    { id: 'loader', label: 'Loader' },
    { id: 'version', label: 'Minecraft version' },
    ...(loader === 'vanilla' ? [] : [{ id: 'build' as const, label: `${LOADER_LABEL[loader]} version` }]),
    { id: 'name', label: 'Name' }
  ]
  const step = steps[Math.min(stepIndex, steps.length - 1)].id

  // Each loader's Minecraft list, fetched once.
  const loadGames = (l: Loader) => {
    if (l === 'vanilla') return
    setGames((g) => ({ ...g, [l]: undefined }))
    api
      .loaderGames(l)
      .then((list) => setGames((g) => ({ ...g, [l]: list })))
      .catch((e) => setGames((g) => ({ ...g, [l]: errorMessage(e) })))
  }
  useEffect(() => {
    if (loader !== 'vanilla' && games[loader] === undefined) loadGames(loader)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loader])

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

  // The newest release is chosen when a list arrives or the loader changes.
  useEffect(() => {
    if (!Array.isArray(options) || options.some((o) => o.id === minecraft)) return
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

  const goTo = (i: number) => {
    setError(null)
    setStepIndex(i)
    setReached((r) => Math.max(r, i))
  }
  const fallbackName = `${LOADER_LABEL[loader]} ${minecraft}`

  function problem(): string | null {
    if (step === 'version' && typeof options === 'string') return 'The version list didn’t load. Try again.'
    if (step === 'version' && !minecraft) return 'Wait for the versions to load, then choose one.'
    if (step === 'build' && !build) return `Choose a ${LOADER_LABEL[loader]} version.`
    if (step === 'name' && name.trim().length > 60) return 'Keep the name under 60 characters.'
    return null
  }

  async function next(e?: FormEvent) {
    e?.preventDefault()
    if (busy) return
    const p = problem()
    if (p) return setError(p)
    if (step !== 'name') return goTo(stepIndex + 1)
    setBusy(true)
    setError(null)
    try {
      const instance = await api.createInstance(name.trim() || fallbackName, minecraft, loader, loader === 'vanilla' ? null : build)
      toast(`Made ${instance.name}`, { description: `${LOADER_LABEL[loader]} · Minecraft ${minecraft}. Press Play to start it.` })
      onCreated(instance)
    } catch (err) {
      setError(errorMessage(err))
      setBusy(false)
    }
  }

  return (
    <WizardLayout
      title="New instance"
      steps={steps}
      index={stepIndex}
      reached={reached}
      onStep={goTo}
      busy={busy}
      error={error}
      onBack={() => (stepIndex === 0 ? onCancel() : goTo(stepIndex - 1))}
      backLabel={stepIndex === 0 ? 'Cancel' : 'Back'}
      nextLabel={step === 'name' ? (busy ? 'Making' : 'Make instance') : 'Continue'}
      onNext={next}
      status={busy ? job?.label || 'Setting up…' : undefined}
    >
      {step === 'loader' && (
        <WizardStep title="Which loader?" description="A loader runs mods. Each instance has its own mods, worlds, resource packs and settings, apart from the others.">
          <div className="flex flex-col gap-2" role="radiogroup" aria-label="Loader">
            {LOADERS.map((l) => (
              <ChoiceCard
                key={l.value}
                icon={<BrandIcon kind={l.value} size={40} />}
                title={LOADER_LABEL[l.value]}
                tech={l.tech}
                text={l.text}
                selected={loader === l.value}
                onSelect={() => setLoader(l.value)}
                onConfirm={() => {
                  setLoader(l.value)
                  goTo(1)
                }}
              />
            ))}
          </div>
        </WizardStep>
      )}

      {step === 'version' && (
        <WizardStep
          title="Which Minecraft version?"
          description={loader === 'vanilla' ? 'Every version Mojang has released, back to the first alphas.' : `Every version ${LOADER_LABEL[loader]} supports. Mods are made for one version, so pick the one your mods need.`}
        >
          <div className="-mt-1 flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-fg-3" aria-hidden="true" />
              <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a version" aria-label="Find a version" className="pl-8" />
            </div>
            {channels.length > 1 && !query && (
              <Segmented label="Kind of version" value={channels.includes(channel) ? channel : 'release'} onValueChange={setChannel} options={channels.map((c) => ({ value: c, label: CHANNEL_LABEL[c] }))} />
            )}
          </div>
          {typeof options === 'string' ? (
            <div className="card flex items-center justify-between gap-4 rounded-xl px-4 py-3 text-base">
              <span className="text-fg-2">Couldn’t load {LOADER_LABEL[loader]}’s versions. Check your internet connection.</span>
              <Button onClick={() => loadGames(loader)}>
                <RotateCw />
                Try again
              </Button>
            </div>
          ) : !options ? (
            <div className="flex items-center gap-2 text-base text-fg-2">
              <Loader2 className="size-4 animate-spin" /> Loading {LOADER_LABEL[loader]} versions
            </div>
          ) : (
            <ChoiceList
              label="Minecraft version"
              value={minecraft}
              onChange={(id) => {
                setMinecraft(id)
                setError(null)
              }}
              onConfirm={() => void next()}
              empty="No versions match."
              rows={shown.map((o, i) => ({
                id: o.id,
                title: o.id,
                note: o.date ? new Date(o.date).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : undefined,
                tags: [
                  ...(i === 0 && o.channel === 'release' && !query ? [{ label: 'Latest' }] : []),
                  ...(o.installed ? [{ label: 'Downloaded', tone: 'good' as const }] : []),
                  ...(o.channel === 'snapshot' ? [{ label: 'Snapshot', tone: 'warn' as const }] : o.channel === 'old' ? [{ label: o.id.startsWith('a') || o.id.startsWith('rd') || o.id.startsWith('c') ? 'Alpha' : 'Beta', tone: 'warn' as const }] : [])
                ]
              }))}
            />
          )}
        </WizardStep>
      )}

      {step === 'build' && (
        <WizardStep title={`Which ${LOADER_LABEL[loader]} version?`} description={`For Minecraft ${minecraft}. The recommended one suits almost every mod; pick another only if a mod asks for it.`}>
          {typeof builds === 'string' ? (
            <p className="card rounded-xl px-4 py-3 text-base text-danger">{builds}</p>
          ) : !builds ? (
            <div className="flex items-center gap-2 text-base text-fg-2">
              <Loader2 className="size-4 animate-spin" /> Loading {LOADER_LABEL[loader]} versions
            </div>
          ) : (
            <ChoiceList
              label={`${LOADER_LABEL[loader]} version`}
              value={build}
              onChange={(id) => {
                setBuild(id)
                setError(null)
              }}
              onConfirm={() => void next()}
              empty={`${LOADER_LABEL[loader]} has no builds for Minecraft ${minecraft}.`}
              rows={builds.map((b) => ({
                id: b.version,
                title: b.version,
                tags: b.recommended ? [{ label: 'Recommended', tone: 'good' as const }] : b.beta ? [{ label: 'Beta', tone: 'warn' as const }] : []
              }))}
            />
          )}
        </WizardStep>
      )}

      {step === 'name' && (
        <WizardStep title="Name it" description="You’ll see this in the Library and the Play menu. You can rename it later.">
          <Input
            autoFocus
            value={name}
            onChange={(e) => {
              setName(e.target.value)
              setError(null)
            }}
            placeholder={fallbackName}
            aria-label="Instance name"
            maxLength={60}
            disabled={busy}
            className="h-11 px-3.5 text-lg"
          />
          <div className="card flex items-center gap-4 rounded-xl p-4">
            <BrandIcon kind={loader} size={48} />
            <div className="min-w-0">
              <div className="truncate text-lg font-semibold">{name.trim() || fallbackName}</div>
              <div className="text-sm text-fg-2">
                Minecraft {minecraft} · {loader === 'vanilla' ? 'No mods' : `${LOADER_LABEL[loader]} ${build ?? ''}`}
              </div>
            </div>
          </div>
          <p className="text-sm text-fg-3">
            {loader === 'forge' || loader === 'neoforge'
              ? `${LOADER_LABEL[loader]} is set up on this Mac the first time, which takes a minute. Then add mods from Discover (Modrinth or CurseForge), or drop .jar files on the instance.`
              : loader === 'vanilla'
                ? 'Add resource packs and shaders from Discover. Shaders need a loader with Iris or OptiFine.'
                : 'Add mods from Discover (Modrinth or CurseForge), or drop .jar files on the instance. Most Fabric mods need Fabric API, which Discover adds for you.'}
          </p>
        </WizardStep>
      )}
    </WizardLayout>
  )
}
