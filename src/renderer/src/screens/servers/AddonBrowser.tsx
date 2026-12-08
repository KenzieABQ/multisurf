import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, Download, ExternalLink, Loader2, Package, Search } from 'lucide-react'
import { toast } from 'sonner'
import { PROVIDER_LABEL, type AddonProvider, type ModrinthHit, type ServerSummary } from '@shared/types'
import { ProviderLogo } from '@/components/icons'
import { useFind } from '@/components/chrome'
import { Empty } from '@/components/layout'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Segmented } from '@/components/ui/segmented'
import { isActive } from '@/lib/status'
import { errorMessage, modrinthImageFallback } from '@/lib/utils'
import { ProjectSheet, type SheetItem } from '../ProjectSheet'

interface Props {
  server: ServerSummary
  noun: { one: string; many: string; title: string }
}

/**
 * Search the catalogs that have plugins or mods for this server (Modrinth, CurseForge,
 * Hangar, SpigotMC) for ones that work with its version, and install them in one click.
 */
export function AddonBrowser({ server, noun }: Props) {
  const id = server.config.id
  const [providers, setProviders] = useState<AddonProvider[]>(['modrinth'])
  const [provider, setProvider] = useState<AddonProvider>('modrinth')
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<ModrinthHit[] | null>(null)
  const [total, setTotal] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [loadingMore, setLoadingMore] = useState(false)
  const [installing, setInstalling] = useState<string | null>(null)
  const [viewing, setViewing] = useState<ModrinthHit | null>(null)
  const request = useRef(0)
  const search = useRef<HTMLInputElement>(null)
  useFind(search)

  useEffect(() => {
    window.api
      .addonProviders(id)
      .then((list) => {
        setProviders(list)
        let saved: string | null = null
        try {
          saved = localStorage.getItem(`addons.provider.${server.config.kind}`)
        } catch {
          /* none saved */
        }
        setProvider(list.find((p) => p === saved) ?? list[0] ?? 'modrinth')
      })
      .catch(() => setProviders(['modrinth']))
  }, [id, server.config.kind])

  const choose = (p: AddonProvider) => {
    setProvider(p)
    try {
      localStorage.setItem(`addons.provider.${server.config.kind}`, p)
    } catch {
      /* not saved */
    }
  }

  // Search as you type, a moment after the last key.
  useEffect(() => {
    const ticket = ++request.current
    setHits(null)
    const timer = setTimeout(() => {
      setError(null)
      window.api
        .searchAddons(id, provider, query, 0)
        .then((page) => {
          if (ticket !== request.current) return
          setHits(page.hits)
          setTotal(page.total)
        })
        .catch((err) => ticket === request.current && setError(errorMessage(err)))
    }, query ? 300 : 0)
    return () => clearTimeout(timer)
  }, [id, query, provider])

  async function more() {
    setLoadingMore(true)
    try {
      const page = await window.api.searchAddons(id, provider, query, hits?.length ?? 0)
      setHits((h) => [...(h ?? []), ...page.hits.filter((n) => !h?.some((x) => x.id === n.id))])
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setLoadingMore(false)
    }
  }

  async function install(hit: ModrinthHit) {
    if (hit.external) {
      if (hit.pageUrl) void window.api.openExternal(hit.pageUrl)
      return
    }
    setInstalling(hit.id)
    try {
      const added = await window.api.installAddon(id, hit.provider ?? provider, hit.id)
      setHits((h) => h?.map((x) => (x.id === hit.id ? { ...x, installed: true } : x)) ?? null)
      setViewing((v) => (v?.id === hit.id ? { ...v, installed: true } : v))
      const extra = added.filter((t) => t !== hit.title)
      toast(
        `Installed ${hit.title}${extra.length ? ` and ${extra.join(', ')}, which it needs` : ''}.${isActive(server.state.status) ? ' Restart to load it.' : ''}`
      )
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setInstalling(null)
    }
  }

  const action = (hit: ModrinthHit, size?: 'md') =>
    hit.installed ? (
      <span className="flex w-24 items-center justify-center gap-1 text-sm text-success">
        <Check className="size-3.5" /> Installed
      </span>
    ) : hit.external ? (
      <Button size={size} className="w-24" onClick={() => install(hit)} tip="Paid, or only downloadable from its website">
        <ExternalLink />
        Website
      </Button>
    ) : (
      <Button size={size} className="w-24" variant={size ? 'primary' : undefined} onClick={() => install(hit)} disabled={installing !== null}>
        {installing === hit.id && <Loader2 className="animate-spin" />}
        {installing === hit.id ? 'Installing' : 'Install'}
      </Button>
    )

  const item = useMemo<SheetItem | null>(
    () =>
      viewing && {
        provider: viewing.provider ?? provider,
        id: viewing.id,
        title: viewing.title,
        author: viewing.author,
        description: viewing.description,
        iconUrl: viewing.iconUrl,
        downloads: viewing.downloads,
        categories: [],
        pageUrl: viewing.pageUrl
      },
    // Only a different project reloads the page, not its Installed state changing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [viewing?.id, viewing?.provider]
  )
  const from = PROVIDER_LABEL[provider]

  return (
    <div className="pb-10">
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative w-72">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-fg-3" aria-hidden="true" />
          <Input ref={search} autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder={`Search ${noun.many}  ⌘F`} aria-label={`Search ${noun.many}`} className="pl-8" />
        </div>
        {providers.length > 1 && (
          <Segmented
            label="Where from"
            value={provider}
            onValueChange={choose}
            options={providers.map((p) => ({ value: p, label: PROVIDER_LABEL[p], icon: <ProviderLogo provider={p} size={14} /> }))}
          />
        )}
        <span className="text-sm text-fg-3">{hits ? `${total.toLocaleString()} for Minecraft ${server.config.version}` : 'Loading…'}</span>
      </div>

      {error ? (
        <p className="mt-6 text-sm text-danger">{/fetch|network|ENOTFOUND|ECONN|timed out/i.test(error) ? `Couldn’t reach ${from}. Check your internet connection, or try another catalog.` : error}</p>
      ) : hits && hits.length === 0 ? (
        <Empty icon={<Package />} title="Nothing found">
          Try another word or catalog, or check that the {noun.one} supports Minecraft {server.config.version}.
        </Empty>
      ) : !hits ? (
        <Loader2 className="mx-auto mt-16 size-5 animate-spin text-fg-3" />
      ) : (
        <ul className="-mx-1.5 mt-3">
          {hits.map((hit) => (
            <li
              key={`${hit.provider ?? provider}:${hit.id}`}
              role="button"
              tabIndex={0}
              title={`More about ${hit.title}`}
              onClick={() => setViewing(hit)}
              onKeyDown={(e) => {
                if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                  e.preventDefault()
                  setViewing(hit)
                }
              }}
              className="flex cursor-pointer items-center gap-3 rounded-md px-2 py-2.5 hover:bg-hover"
            >
              {hit.iconUrl ? (
                <img src={hit.iconUrl} onError={modrinthImageFallback} alt="" width={40} height={40} loading="lazy" className="size-10 shrink-0 rounded-[9px] bg-fill object-cover" draggable={false} />
              ) : (
                <span className="flex size-10 shrink-0 items-center justify-center rounded-[9px] bg-fill text-fg-3">
                  <Package className="size-5" />
                </span>
              )}
              <div className="min-w-[140px] flex-1">
                <div className="flex min-w-0 items-baseline gap-2">
                  <span className="min-w-0 shrink truncate font-medium">{hit.title}</span>
                  {hit.author && <span className="min-w-0 shrink-[2] truncate text-sm text-fg-3">by {hit.author}</span>}
                </div>
                <div className="line-clamp-2 text-sm text-fg-3">{hit.description}</div>
              </div>
              <span className="hidden shrink-0 items-center gap-1 text-sm tabular-nums text-fg-3 min-[1000px]:flex">
                <Download className="size-3" aria-hidden="true" />
                {compact(hit.downloads)}
              </span>
              {/* The button acts on its own; it doesn't open the page. */}
              <span className="contents" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
                {action(hit)}
              </span>
            </li>
          ))}
        </ul>
      )}

      {hits && hits.length > 0 && hits.length < total && (
        <div className="mt-3 flex justify-center">
          <Button variant="ghost" onClick={more} disabled={loadingMore}>
            {loadingMore && <Loader2 className="animate-spin" />}
            Show more
          </Button>
        </div>
      )}

      <ProjectSheet
        item={item}
        load={(i) => window.api.addonProject(id, i.provider, i.id)}
        onClose={() => setViewing(null)}
        action={viewing ? action(viewing, 'md') : null}
      />
    </div>
  )
}

function compact(n: number): string {
  return new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 }).format(n)
}
