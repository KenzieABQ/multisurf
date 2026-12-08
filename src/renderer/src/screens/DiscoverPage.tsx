import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Check, ChevronRight, Compass, Download, ExternalLink, Loader2, Search } from 'lucide-react'
import { toast } from 'sonner'
import { api, LOADER_LABEL, type ContentKind, type PlayProvider, type ProjectType, type SearchHit, type SearchResult } from '@/lib/api'
import type { Launcher } from '@/lib/useLauncher'
import { errorMessage, modrinthImageFallback } from '@/lib/utils'
import { useFind } from '@/components/chrome'
import { ProviderLogo } from '@/components/icons'
import { Empty, Page } from '@/components/layout'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useSubTab } from '@/lib/subtabs'
import { useScrollFade } from '@/lib/scroll-fade'
import { Select } from '@/components/ui/select'
import { Segmented } from '@/components/ui/segmented'
import { fromDetails, ProjectSheet, type SheetItem } from './ProjectSheet'
import { useNewLook } from '@/lib/appearance'

const KIND: Record<Exclude<ProjectType, 'modpack'>, ContentKind> = { mod: 'mods', resourcepack: 'resourcepacks', shader: 'shaderpacks' }
const NOUN: Record<ProjectType, string> = { modpack: 'modpacks', mod: 'mods', resourcepack: 'resource packs', shader: 'shaders' }

interface Props {
  launcher: Launcher
  actions: ReactNode
  /** Where mods and packs go: an instance id or "default". */
  target: string | null
  onChange: (target: string | null) => void
  onOpenInstance: (id: string) => void
}

/** Modpacks, mods, resource packs and shaders from Modrinth or CurseForge, installed in one click. */
export function DiscoverPage({ launcher, actions, target, onChange, onOpenInstance }: Props) {
  const { instances } = launcher
  const [type] = useSubTab<ProjectType>('play:discover')
  const listFade = useScrollFade<HTMLDivElement>()
  const [query, setQuery] = useState('')
  const [provider, setProvider] = useState<PlayProvider>(() => {
    try {
      return localStorage.getItem('discover.provider') === 'curseforge' ? 'curseforge' : 'modrinth'
    } catch {
      return 'modrinth'
    }
  })
  // CurseForge modpacks aren't supported yet, so modpacks always come from Modrinth.
  const source: PlayProvider = type === 'modpack' ? 'modrinth' : provider
  const chooseProvider = (p: PlayProvider) => {
    setProvider(p)
    try {
      localStorage.setItem('discover.provider', p)
    } catch {
      /* not saved */
    }
  }
  const [debounced, setDebounced] = useState('')
  const [result, setResult] = useState<SearchResult | null>(null)
  const [loading, setLoading] = useState(false)
  const [installed, setInstalled] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState<string | null>(null)
  /** The project whose page is open. */
  const [viewing, setViewing] = useState<SearchHit | null>(null)
  const viewingItem = useMemo(() => (viewing ? sheetItem(viewing) : null), [viewing])
  const search = useRef<HTMLInputElement>(null)
  useFind(search)

  // Where content goes. Mods need an instance with a loader.
  const targets = useMemo(() => {
    const list = (instances ?? []).filter((i) => type !== 'mod' || i.loader !== 'vanilla').map((i) => ({ value: i.id, label: `${i.name} · ${LOADER_LABEL[i.loader]} ${i.minecraft}` }))
    if (type !== 'mod' && launcher.selectedVersion) list.push({ value: 'default', label: `Main game folder · ${prettyVersion(launcher.selectedVersion)}` })
    return list
  }, [instances, type, launcher.selectedVersion])
  const chosen = type === 'modpack' ? null : (targets.find((t) => t.value === target)?.value ?? targets[0]?.value ?? null)
  const chosenInstance = chosen && chosen !== 'default' ? instances?.find((i) => i.id === chosen) : null
  const gameVersion = type === 'modpack' ? null : chosenInstance ? chosenInstance.minecraft : chosen === 'default' ? launcher.selectedVersion : null

  useEffect(() => {
    const t = setTimeout(() => setDebounced(query.trim()), 250)
    return () => clearTimeout(t)
  }, [query])

  useEffect(() => {
    if (type !== 'modpack' && !chosen) return setResult(null)
    let alive = true
    setLoading(true)
    setResult(null)
    api
      .modrinthSearch(debounced, type, gameVersion, chosenInstance?.loader ?? null, 0, source)
      .then((r) => alive && setResult(r))
      .catch((e) => alive && toast.error(errorMessage(e)))
      .finally(() => alive && setLoading(false))
    return () => {
      alive = false
    }
  }, [debounced, type, gameVersion, chosen, chosenInstance?.loader, source])

  const loadMore = () => {
    if (!result) return
    setLoading(true)
    api
      .modrinthSearch(debounced, type, gameVersion, chosenInstance?.loader ?? null, result.hits.length, source)
      .then((r) => setResult({ ...r, hits: [...result.hits, ...r.hits] }))
      .catch((e) => toast.error(errorMessage(e)))
      .finally(() => setLoading(false))
  }

  const install = async (hit: SearchHit) => {
    if (hit.external) {
      if (hit.pageUrl) void window.api.openExternal(hit.pageUrl)
      return
    }
    if (type === 'modpack') {
      const instance = await launcher.installModpack(hit.projectId, hit.title)
      if (instance) {
        setInstalled((m) => ({ ...m, [hit.projectId]: instance.id }))
        launcher.select({ instance: instance.id })
      }
      return
    }
    if (!chosen) return
    setBusy(hit.projectId)
    try {
      const files = await api.installContent(chosen, KIND[type], hit.projectId, hit.provider ?? 'modrinth')
      setInstalled((m) => ({ ...m, [hit.projectId]: chosen }))
      toast(files.length > 1 ? `Added ${hit.title} and ${files.length - 1} it needs` : `Added ${hit.title}`)
    } catch (e) {
      toast.error(errorMessage(e))
    } finally {
      setBusy(null)
    }
  }

  const actionFor = (hit: SearchHit, size: 'sm' | 'md' = 'sm') => (
    <HitAction
      type={type}
      size={size}
      external={!!hit.external}
      job={launcher.libraryJobs[hit.projectId]?.label}
      busy={busy === hit.projectId}
      done={installed[hit.projectId]}
      onInstall={() => void install(hit)}
      onOpen={(id) => {
        setViewing(null)
        onOpenInstance(id)
      }}
    />
  )

  return (
    <Page title="Discover" actions={actions} tabs="play:discover" fill>
      <div className="flex h-full min-h-0 flex-col px-6 pb-4">
        <div className="flex flex-wrap items-center gap-2 pb-3">
          <div className="relative w-60">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-fg-3" aria-hidden="true" />
            <Input ref={search} value={query} onChange={(e) => setQuery(e.target.value)} placeholder={`Search ${NOUN[type]}  ⌘F`} aria-label={`Search ${NOUN[type]}`} className="pl-8" />
          </div>
          {type !== 'modpack' && targets.length > 0 && (
            <label className="ml-auto flex items-center gap-2 text-sm text-fg-3">
              Add to
              <Select aria-label="Add to" options={targets} value={chosen ?? ''} onValueChange={(v) => onChange(v)} className="w-[260px]" />
            </label>
          )}
          {type === 'modpack' ? (
            <span className="flex items-center gap-1.5 text-sm text-fg-3 [&_img]:size-3.5">
              <ProviderLogo provider="modrinth" size={14} />
              Modrinth
            </span>
          ) : (
            <Segmented
              label="Where from"
              value={provider}
              onValueChange={chooseProvider}
              options={[
                { value: 'modrinth', label: 'Modrinth', icon: <ProviderLogo provider="modrinth" size={14} /> },
                { value: 'curseforge', label: 'CurseForge', icon: <ProviderLogo provider="curseforge" size={14} /> }
              ]}
            />
          )}
        </div>

        <div ref={listFade} className="scroll-fade -mx-2.5 min-h-0 flex-1 overflow-y-auto">
          {type !== 'modpack' && !chosen ? (
            <Empty icon={<Compass />} title={type === 'mod' ? 'Mods need an instance with a mod loader' : 'Choose where to add them'}>
              {type === 'mod' ? 'Install a modpack, or make an instance with Fabric, Quilt, Forge or NeoForge in the Library.' : 'Pick a Minecraft version on the Play page first.'}
            </Empty>
          ) : !result ? (
            <Loader2 className="mx-auto mt-16 size-5 animate-spin text-fg-3" />
          ) : result.hits.length === 0 ? (
            <Empty icon={<Search />} title={`No ${NOUN[type]} match`}>
              {gameVersion ? `Only ones that work with Minecraft ${gameVersion} are shown.` : undefined}
            </Empty>
          ) : (
            <ul className="p-1.5">
              {result.hits.map((hit) => (
                <Hit key={`${hit.provider ?? 'modrinth'}:${hit.projectId}`} hit={hit} type={type} onView={() => setViewing(hit)} action={actionFor(hit)} />
              ))}
              {result.hits.length < result.totalHits && (
                <li className="flex justify-center p-3">
                  <Button onClick={loadMore} disabled={loading}>
                    {loading && <Loader2 className="animate-spin" />}
                    Show more
                  </Button>
                </li>
              )}
            </ul>
          )}
        </div>
      </div>
      <ProjectSheet
        item={viewingItem}
        load={(item) => api.modrinthProject(item.id, item.provider === 'curseforge' ? 'curseforge' : 'modrinth').then((d) => fromDetails(d, item.provider))}
        onClose={() => setViewing(null)}
        action={viewing ? actionFor(viewing, 'md') : null}
      />
    </Page>
  )
}

function sheetItem(hit: SearchHit): SheetItem {
  return {
    provider: hit.provider ?? 'modrinth',
    id: hit.projectId,
    title: hit.title,
    author: hit.author,
    description: hit.description,
    iconUrl: hit.iconUrl,
    downloads: hit.downloads,
    categories: hit.displayCategories,
    pageUrl: hit.pageUrl ?? undefined
  }
}

function compact(n: number): string {
  return new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 }).format(n)
}

function Hit({ hit, type, onView, action }: { hit: SearchHit; type: ProjectType; onView: () => void; action: ReactNode }) {
  const loaders = hit.displayCategories.filter((c) => ['fabric', 'quilt', 'forge', 'neoforge', 'iris', 'optifine'].includes(c))
  return (
    <li
      role="button"
      tabIndex={0}
      onClick={onView}
      onKeyDown={(e) => {
        if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault()
          onView()
        }
      }}
      title={`More about ${hit.title}`}
      className="flex cursor-pointer items-center gap-3 rounded-[10px] px-2.5 py-2.5 hover:bg-hover"
    >
      {hit.iconUrl ? (
        <img src={hit.iconUrl} onError={modrinthImageFallback} alt="" loading="lazy" className="size-12 shrink-0 rounded-[10px] object-cover shadow-[0_0_0_0.5px_rgb(var(--tint-rgb)/0.1)]" />
      ) : (
        <span className="flex size-12 shrink-0 items-center justify-center rounded-[10px] bg-fill text-fg-3">
          <Compass className="size-5" />
        </span>
      )}
      <div className="min-w-0 flex-1 leading-tight">
        <div className="flex items-baseline gap-2">
          <span className="truncate text-base font-semibold">{hit.title}</span>
          <span className="shrink-0 truncate text-sm text-fg-3">by {hit.author}</span>
        </div>
        <p className="mt-0.5 line-clamp-2 text-sm text-fg-2">{hit.description}</p>
        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-fg-3">
          <span className="flex items-center gap-1 tabular-nums">
            <Download className="size-3" />
            {compact(hit.downloads)}
          </span>
          {loaders.map((l) => (
            <span key={l} className="rounded-[5px] bg-fill-strong px-1.5 py-px capitalize text-fg-2">
              {l}
            </span>
          ))}
        </div>
      </div>
      {/* The button acts on its own; it doesn't open the page. */}
      <span className="contents" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
        {action}
      </span>
      {type === 'modpack' && <ChevronRight className="size-4 shrink-0 text-fg-3" aria-hidden="true" />}
    </li>
  )
}

function HitAction({
  type,
  size,
  external,
  job,
  busy,
  done,
  onInstall,
  onOpen
}: {
  type: ProjectType
  size: 'sm' | 'md'
  external: boolean
  job?: string
  busy: boolean
  done?: string
  onInstall: () => void
  onOpen: (instanceId: string) => void
}) {
  // The new look keeps one filled button a screen: a list row's Install is quiet, the project page's is filled.
  const newLook = useNewLook()
  const filled = type === 'modpack' && (!newLook || size === 'md')
  if (done && type === 'modpack')
    return (
      <Button size={size} onClick={() => onOpen(done)}>
        <Check className="text-success" />
        Open
      </Button>
    )
  if (external)
    return (
      <Button size={size} variant="secondary" onClick={onInstall} tip="Its author only allows downloads from the website">
        <ExternalLink />
        Website
      </Button>
    )
  if (done)
    return (
      <span className="flex items-center gap-1 px-2 text-sm text-fg-3">
        <Check className="size-3.5 text-success" />
        Added
      </span>
    )
  return (
    <Button size={size} variant={filled ? 'primary' : 'secondary'} disabled={busy || !!job} onClick={onInstall} tip={job}>
      {busy || job ? <Loader2 className="animate-spin" /> : <Download />}
      {job ? 'Installing' : type === 'modpack' ? 'Install' : 'Add'}
    </Button>
  )
}

/** A version id as people say it: "fabric-loader-0.20.1-26.3" is Fabric 26.3. */
function prettyVersion(id: string): string {
  const m = /^(fabric|quilt)-loader-[^-]+-(.+)$/.exec(id)
  if (m) return `${m[1] === 'fabric' ? 'Fabric' : 'Quilt'} ${m[2]}`
  const forge = /^(\d[\w.]*)-forge-/.exec(id)
  if (forge) return `Forge ${forge[1]}`
  if (id.startsWith('neoforge-')) return `NeoForge ${id.slice(9)}`
  return `Minecraft ${id}`
}
