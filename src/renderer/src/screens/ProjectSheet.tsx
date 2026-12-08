import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import DOMPurify from 'dompurify'
import { marked } from 'marked'
import { ChevronLeft, ChevronRight, Compass, Download, ExternalLink, Heart, Loader2, X } from 'lucide-react'
import { PROVIDER_LABEL, type AddonProject, type AddonProvider } from '@shared/types'
import type { ProjectDetails } from '@/lib/api'
import { errorMessage, formatAgo, modrinthImageFallback } from '@/lib/utils'
import { ProviderLogo } from '@/components/icons'
import { Button } from '@/components/ui/button'

// A project's page from any catalog (Modrinth, CurseForge, Hangar, SpigotMC): what it
// is, pictures, its description and recent releases, in a dialog over the list.

/** What the list already knows, shown while the rest loads. */
export interface SheetItem {
  provider: AddonProvider
  id: string
  title: string
  author: string
  description: string
  iconUrl: string | null
  downloads: number
  categories: string[]
  pageUrl?: string
}

interface Props {
  item: SheetItem | null
  /** Fetches the full page for `item`. */
  load: (item: SheetItem) => Promise<AddonProject>
  onClose: () => void
  /** The page's main button, the same one the list shows (Install, Add, Open…). */
  action: ReactNode
}

export function ProjectSheet({ item, load, onClose, action }: Props) {
  const [details, setDetails] = useState<AddonProject | null>(null)
  const [error, setError] = useState<string | null>(null)
  const loader = useRef(load)
  loader.current = load

  useEffect(() => {
    if (!item) return
    let alive = true
    setDetails(null)
    setError(null)
    loader
      .current(item)
      .then((d) => alive && setDetails(d))
      .catch((e) => alive && setError(errorMessage(e)))
    return () => {
      alive = false
    }
  }, [item])

  return (
    <DialogPrimitive.Root open={!!item} onOpenChange={(v) => !v && onClose()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 animate-fade-in bg-[var(--scrim)]" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          className="fixed left-1/2 top-[calc(50%+var(--titlebar-h)/4)] z-50 flex h-[min(640px,calc(100vh-var(--titlebar-h)-48px))] w-[min(860px,calc(100vw-48px))] -translate-x-1/2 -translate-y-1/2 animate-pop-in flex-col overflow-hidden rounded-[16px] bg-canvas shadow-[0_0_0_0.5px_rgb(var(--tint-rgb)/0.16),0_30px_80px_var(--drop-strong)]"
        >
          {item && <Sheet item={item} details={details} error={error} action={action} />}
          <DialogPrimitive.Close asChild>
            <Button variant="ghost" size="icon" className="absolute right-3 top-3" aria-label="Close" tip="Close" shortcut="esc">
              <X />
            </Button>
          </DialogPrimitive.Close>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}

function Sheet({ item, details, error, action }: { item: SheetItem; details: AddonProject | null; error: string | null; action: ReactNode }) {
  const icon = details?.iconUrl ?? item.iconUrl
  return (
    <>
      <header className="flex shrink-0 items-center gap-4 border-b border-separator px-5 pb-4 pr-14 pt-4">
        {icon ? (
          <img src={icon} onError={modrinthImageFallback} alt="" className="size-14 shrink-0 rounded-[12px] object-cover shadow-[0_0_0_0.5px_rgb(var(--tint-rgb)/0.1)]" />
        ) : (
          <span className="flex size-14 shrink-0 items-center justify-center rounded-[12px] bg-fill text-fg-3">
            <Compass className="size-6" />
          </span>
        )}
        <div className="min-w-0 flex-1">
          <DialogPrimitive.Title className="truncate text-lg font-semibold tracking-[-0.01em]">{details?.title ?? item.title}</DialogPrimitive.Title>
          <p className="truncate text-sm text-fg-3">by {details?.author || item.author}</p>
          <p className="mt-0.5 line-clamp-2 text-sm text-fg-2">{details?.description || item.description}</p>
        </div>
        <div className="flex shrink-0 items-center gap-2">{action}</div>
      </header>

      <div className="flex min-h-0 flex-1">
        <div className="min-w-0 flex-1 overflow-y-auto px-5 py-4">
          {error ? (
            <p className="text-base text-danger">{error}</p>
          ) : !details ? (
            <Loader2 className="mx-auto mt-16 size-5 animate-spin text-fg-3" />
          ) : (
            <>
              {details.gallery.length > 0 && <Gallery images={details.gallery} />}
              <Body markdown={details.body || details.description} />
            </>
          )}
        </div>
        <aside className="hidden w-[240px] shrink-0 overflow-y-auto border-l border-separator px-4 py-4 text-sm min-[720px]:block">
          <Facts item={item} details={details} />
        </aside>
      </div>
    </>
  )
}

function Gallery({ images }: { images: AddonProject['gallery'] }) {
  const sorted = useMemo(() => [...images].sort((a, b) => Number(!!b.featured) - Number(!!a.featured)), [images])
  const [at, setAt] = useState(0)
  const img = sorted[Math.min(at, sorted.length - 1)]
  return (
    <figure className="mb-5">
      <div className="relative overflow-hidden rounded-[12px] bg-tint/[0.04]">
        <img src={img.url} onError={modrinthImageFallback} alt={img.title ?? ''} className="mx-auto max-h-[300px] w-full object-contain" />
        {sorted.length > 1 && (
          <>
            <button
              onClick={() => setAt((at - 1 + sorted.length) % sorted.length)}
              className="absolute left-2 top-1/2 flex size-8 -translate-y-1/2 items-center justify-center rounded-full bg-black/50 text-white backdrop-blur hover:bg-black/70"
              aria-label="Previous picture"
            >
              <ChevronLeft className="size-4" />
            </button>
            <button
              onClick={() => setAt((at + 1) % sorted.length)}
              className="absolute right-2 top-1/2 flex size-8 -translate-y-1/2 items-center justify-center rounded-full bg-black/50 text-white backdrop-blur hover:bg-black/70"
              aria-label="Next picture"
            >
              <ChevronRight className="size-4" />
            </button>
          </>
        )}
      </div>
      <figcaption className="mt-2 flex items-center gap-2 text-sm text-fg-3">
        <span className="min-w-0 flex-1 truncate">{img.title}</span>
        {sorted.length > 1 && (
          <span className="tabular-nums">
            {at + 1} of {sorted.length}
          </span>
        )}
      </figcaption>
    </figure>
  )
}

/** The project's description (Markdown or HTML), cleaned of anything that could run. */
function Body({ markdown }: { markdown: string }) {
  const html = useMemo(() => DOMPurify.sanitize(marked.parse(markdown, { async: false, gfm: true }) as string, { FORBID_TAGS: ['style', 'form', 'input'] }), [markdown])
  const ref = useRef<HTMLDivElement>(null)
  // Pictures that don't load (a dead link, a blocked host) are left out instead of
  // showing a broken image. Load errors don't bubble, so listen while capturing.
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const hide = (e: Event) => {
      if (e.target instanceof HTMLImageElement) e.target.style.display = 'none'
    }
    el.addEventListener('error', hide, true)
    return () => el.removeEventListener('error', hide, true)
  }, [])
  return (
    <div
      ref={ref}
      className="project-body selectable text-base leading-relaxed text-fg-2"
      onClick={(e) => {
        const link = (e.target as HTMLElement).closest('a')
        if (!link) return
        e.preventDefault()
        if (/^https?:/.test(link.href)) void window.api.openExternal(link.href)
      }}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  )
}

function Facts({ item, details }: { item: SheetItem; details: AddonProject | null }) {
  const versions = details?.gameVersions ?? []
  const range = versions.length ? (versions.length === 1 ? versions[0] : `${versions[0]} – ${versions[versions.length - 1]}`) : null
  const pageUrl = details?.pageUrl ?? item.pageUrl
  const links = [...(pageUrl ? [{ label: `${PROVIDER_LABEL[item.provider]} page`, url: pageUrl }] : []), ...(details?.links ?? [])]
  const categories = details?.categories.length ? details.categories : item.categories

  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-2 gap-2">
        <Stat icon={<Download />} value={compact(details?.downloads ?? item.downloads)} label="downloads" />
        {details?.followers != null ? <Stat icon={<Heart />} value={compact(details.followers)} label={item.provider === 'curseforge' ? 'likes' : 'followers'} /> : <div />}
      </div>

      <dl className="flex flex-col gap-1.5">
        {range && <Fact label="Minecraft">{range}</Fact>}
        {details && details.loaders.length > 0 && <Fact label="Works with">{details.loaders.map(cap).join(', ')}</Fact>}
        {details?.facts?.map((f) => (
          <Fact key={f.label} label={f.label}>
            {f.value}
          </Fact>
        ))}
        {details?.updated && <Fact label="Updated">{formatAgo(Date.parse(details.updated))}</Fact>}
        {details?.published && <Fact label="Published">{new Date(details.published).toLocaleDateString()}</Fact>}
        {details?.license && <Fact label="License">{details.license}</Fact>}
      </dl>

      {categories.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {categories.slice(0, 12).map((c) => (
            <span key={c} className="rounded-[5px] bg-fill-strong px-1.5 py-px text-xs capitalize text-fg-2">
              {c.replace(/-/g, ' ')}
            </span>
          ))}
        </div>
      )}

      {details && details.recentVersions.length > 0 && (
        <section>
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-fg-3">Recent releases</h3>
          <ul className="flex flex-col gap-2">
            {details.recentVersions.map((v) => (
              <li key={v.id} className="leading-tight">
                <div className="flex items-baseline gap-1.5">
                  <span className="min-w-0 flex-1 truncate font-medium text-fg">{v.name}</span>
                  {v.type && v.type !== 'release' && <span className="shrink-0 text-xs capitalize text-warning">{v.type}</span>}
                </div>
                <div className="truncate text-xs text-fg-3">
                  {[v.loaders.map(cap).join(', '), v.gameVersions.slice(-3).join(', '), v.date && formatAgo(Date.parse(v.date))].filter(Boolean).join(' · ')}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {links.length > 0 && (
        <section className="flex flex-col gap-0.5">
          {links.map((l) => (
            <button
              key={l.label}
              onClick={() => void window.api.openExternal(l.url)}
              className="-mx-2 flex h-7 items-center gap-2 rounded-md px-2 text-left text-fg-2 transition-colors hover:bg-hover hover:text-fg [&>svg]:size-3.5 [&>svg]:text-fg-3"
            >
              <ExternalLink />
              {l.label}
            </button>
          ))}
        </section>
      )}

      <p className="flex items-center gap-1.5 text-xs text-fg-3">
        <ProviderLogo provider={item.provider} size={12} />
        From {PROVIDER_LABEL[item.provider]}
      </p>
    </div>
  )
}

function Stat({ icon, value, label }: { icon: ReactNode; value: string; label: string }) {
  return (
    <div className="rounded-[10px] bg-tint/[0.04] px-3 py-2">
      <div className="flex items-center gap-1.5 text-lg font-semibold tabular-nums [&>svg]:size-3.5 [&>svg]:text-fg-3">
        {icon}
        {value}
      </div>
      <div className="text-xs text-fg-3">{label}</div>
    </div>
  )
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="shrink-0 text-fg-3">{label}</dt>
      <dd className="min-w-0 truncate text-right text-fg-2">{children}</dd>
    </div>
  )
}

const NAMES: Record<string, string> = { neoforge: 'NeoForge', bungeecord: 'BungeeCord', waterfall: 'Waterfall', velocity: 'Velocity', optifine: 'OptiFine' }
const cap = (s: string) => NAMES[s.toLowerCase()] ?? s.charAt(0).toUpperCase() + s.slice(1)

function compact(n: number): string {
  return new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 }).format(n)
}

/** The Play side's project page (Modrinth or CurseForge) in the sheet's shape. */
export function fromDetails(d: ProjectDetails, provider: AddonProvider): AddonProject {
  const side = (s?: string) => (s === 'required' ? 'Required' : s === 'optional' ? 'Optional' : s === 'unsupported' ? 'Not needed' : '')
  const facts = [
    { label: 'On the client', value: side(d.clientSide) },
    { label: 'On a server', value: side(d.serverSide) }
  ].filter((f) => f.value)
  return {
    provider,
    id: d.id,
    title: d.title,
    author: '',
    description: d.description,
    body: d.body,
    iconUrl: d.iconUrl,
    downloads: d.downloads,
    followers: d.followers,
    updated: d.updated || undefined,
    published: d.published || undefined,
    categories: d.categories,
    gameVersions: d.gameVersions,
    loaders: d.loaders,
    gallery: d.gallery.map((g) => ({ url: g.url, title: g.title ?? undefined, featured: g.featured })),
    links: [
      { label: 'Source code', url: d.sourceUrl },
      { label: 'Report a problem', url: d.issuesUrl },
      { label: 'Wiki', url: d.wikiUrl },
      { label: 'Discord', url: d.discordUrl }
    ].filter((l): l is { label: string; url: string } => !!l.url),
    recentVersions: d.recentVersions.map((v) => ({ id: v.id, name: v.versionNumber || v.name, type: v.versionType, loaders: v.loaders, gameVersions: v.gameVersions, date: v.datePublished })),
    license: d.license ? d.license.name || d.license.id : undefined,
    pageUrl: d.pageUrl ?? `https://modrinth.com/${d.projectType}/${d.slug}`,
    facts
  }
}
