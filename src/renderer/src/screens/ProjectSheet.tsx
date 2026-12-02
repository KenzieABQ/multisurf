import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import DOMPurify from 'dompurify'
import { marked } from 'marked'
import { Bug, ChevronLeft, ChevronRight, Code2, Compass, Download, ExternalLink, Heart, Loader2, MessageCircle, BookOpen, X } from 'lucide-react'
import { api, type ProjectDetails, type SearchHit } from '@/lib/api'
import { errorMessage, formatAgo, modrinthImageFallback } from '@/lib/utils'
import { ModrinthLogo } from '@/components/icons'
import { Button } from '@/components/ui/button'

// A Modrinth project's page, opened from Discover: what it is, pictures, its full
// description and recent releases, over almost the whole window.

interface Props {
  hit: SearchHit | null
  onClose: () => void
  /** The page's main button, the same one the list shows (Install, Add, Open…). */
  action: ReactNode
}

export function ProjectSheet({ hit, onClose, action }: Props) {
  const [details, setDetails] = useState<ProjectDetails | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!hit) return
    let alive = true
    setDetails(null)
    setError(null)
    api
      .modrinthProject(hit.projectId)
      .then((d) => alive && setDetails(d))
      .catch((e) => alive && setError(errorMessage(e)))
    return () => {
      alive = false
    }
  }, [hit])

  return (
    <DialogPrimitive.Root open={!!hit} onOpenChange={(v) => !v && onClose()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 animate-fade-in bg-[var(--scrim)]" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          className="fixed inset-4 top-[calc(var(--titlebar-h)/2+8px)] z-50 flex animate-pop-in flex-col overflow-hidden rounded-[16px] bg-canvas shadow-[0_0_0_0.5px_rgb(var(--tint-rgb)/0.16),0_30px_80px_var(--drop-strong)]"
        >
          {hit && <Sheet hit={hit} details={details} error={error} action={action} />}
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

function Sheet({ hit, details, error, action }: { hit: SearchHit; details: ProjectDetails | null; error: string | null; action: ReactNode }) {
  const icon = details?.iconUrl ?? hit.iconUrl
  return (
    <>
      <header className="flex shrink-0 items-center gap-4 border-b border-separator px-6 pb-4 pr-16 pt-5">
        {icon ? (
          <img src={icon} onError={modrinthImageFallback} alt="" className="size-16 shrink-0 rounded-[14px] object-cover shadow-[0_0_0_0.5px_rgb(var(--tint-rgb)/0.1)]" />
        ) : (
          <span className="flex size-16 shrink-0 items-center justify-center rounded-[14px] bg-fill text-fg-3">
            <Compass className="size-6" />
          </span>
        )}
        <div className="min-w-0 flex-1">
          <DialogPrimitive.Title className="truncate text-xl font-semibold tracking-[-0.01em]">{details?.title ?? hit.title}</DialogPrimitive.Title>
          <p className="truncate text-sm text-fg-3">by {hit.author}</p>
          <p className="mt-1 line-clamp-2 text-base text-fg-2">{details?.description ?? hit.description}</p>
        </div>
        <div className="flex shrink-0 items-center gap-2">{action}</div>
      </header>

      <div className="flex min-h-0 flex-1">
        <div className="min-w-0 flex-1 overflow-y-auto px-6 py-5">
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
        <aside className="w-[280px] shrink-0 overflow-y-auto border-l border-separator px-5 py-5 text-sm">
          <Facts hit={hit} details={details} />
        </aside>
      </div>
    </>
  )
}

function Gallery({ images }: { images: ProjectDetails['gallery'] }) {
  const sorted = useMemo(() => [...images].sort((a, b) => Number(b.featured) - Number(a.featured)), [images])
  const [at, setAt] = useState(0)
  const img = sorted[at]
  return (
    <figure className="mb-6">
      <div className="relative overflow-hidden rounded-[12px] bg-tint/[0.04]">
        <img src={img.url} alt={img.title ?? ''} className="mx-auto max-h-[380px] w-full object-contain" />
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

/** The project's description: Modrinth's Markdown, cleaned of anything that could run. */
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

function Facts({ hit, details }: { hit: SearchHit; details: ProjectDetails | null }) {
  const versions = details?.gameVersions ?? hit.versions
  const range = versions.length ? (versions.length === 1 ? versions[0] : `${versions[0]} – ${versions[versions.length - 1]}`) : null
  const side = (s?: string) => (s === 'required' ? 'Required' : s === 'optional' ? 'Optional' : s === 'unsupported' ? 'Not needed' : '—')
  const links = details
    ? [
        { url: `https://modrinth.com/${details.projectType}/${details.slug}`, label: 'Modrinth page', icon: <ExternalLink /> },
        { url: details.sourceUrl, label: 'Source code', icon: <Code2 /> },
        { url: details.issuesUrl, label: 'Report a problem', icon: <Bug /> },
        { url: details.wikiUrl, label: 'Wiki', icon: <BookOpen /> },
        { url: details.discordUrl, label: 'Discord', icon: <MessageCircle /> }
      ].filter((l): l is { url: string; label: string; icon: React.JSX.Element } => !!l.url)
    : []

  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-2 gap-2">
        <Stat icon={<Download />} value={compact(details?.downloads ?? hit.downloads)} label="downloads" />
        <Stat icon={<Heart />} value={details ? compact(details.followers) : '…'} label="followers" />
      </div>

      <dl className="flex flex-col gap-1.5">
        {range && <Fact label="Minecraft">{range}</Fact>}
        {details && details.loaders.length > 0 && <Fact label="Loaders">{details.loaders.map(cap).join(', ')}</Fact>}
        {details && <Fact label="On the client">{side(details.clientSide)}</Fact>}
        {details && <Fact label="On a server">{side(details.serverSide)}</Fact>}
        {details?.updated && <Fact label="Updated">{formatAgo(Date.parse(details.updated))}</Fact>}
        {details?.published && <Fact label="Published">{new Date(details.published).toLocaleDateString()}</Fact>}
        {details?.license && <Fact label="License">{details.license.name || details.license.id}</Fact>}
      </dl>

      {(details?.categories ?? hit.displayCategories).length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {(details?.categories ?? hit.displayCategories).map((c) => (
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
                  <span className="min-w-0 flex-1 truncate font-medium text-fg">{v.versionNumber}</span>
                  {v.versionType !== 'release' && <span className="shrink-0 text-xs capitalize text-warning">{v.versionType}</span>}
                </div>
                <div className="truncate text-xs text-fg-3">
                  {v.loaders.map(cap).join(', ')} · {v.gameVersions.slice(-3).join(', ')} · {formatAgo(Date.parse(v.datePublished))}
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
              {l.icon}
              {l.label}
            </button>
          ))}
        </section>
      )}

      <p className="flex items-center gap-1.5 text-xs text-fg-3 [&_img]:size-3">
        <ModrinthLogo size={12} />
        From Modrinth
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

const cap = (s: string) => (s === 'neoforge' ? 'NeoForge' : s.charAt(0).toUpperCase() + s.slice(1))

function compact(n: number): string {
  return new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 }).format(n)
}
