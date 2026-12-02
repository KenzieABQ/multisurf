import { useEffect, useRef, useState } from 'react'
import { Check, Download, Loader2, Package, Search } from 'lucide-react'
import { toast } from 'sonner'
import type { ModrinthHit, ServerSummary } from '@shared/types'
import { ModrinthLogo } from '@/components/icons'
import { useFind } from '@/components/chrome'
import { Empty } from '@/components/layout'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { isActive } from '@/lib/status'
import { errorMessage, modrinthImageFallback } from '@/lib/utils'

interface Props {
  server: ServerSummary
  noun: { one: string; many: string; title: string }
}

/** Search Modrinth for plugins or mods that work with this server's version, and install them with one click. */
export function ModrinthBrowser({ server, noun }: Props) {
  const id = server.config.id
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<ModrinthHit[] | null>(null)
  const [total, setTotal] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [loadingMore, setLoadingMore] = useState(false)
  const [installing, setInstalling] = useState<string | null>(null)
  const request = useRef(0)
  const search = useRef<HTMLInputElement>(null)
  useFind(search)

  // Search as you type, a moment after the last key.
  useEffect(() => {
    const ticket = ++request.current
    const timer = setTimeout(() => {
      setError(null)
      window.api
        .searchModrinth(id, query, 0)
        .then((page) => {
          if (ticket !== request.current) return
          setHits(page.hits)
          setTotal(page.total)
        })
        .catch((err) => ticket === request.current && setError(errorMessage(err)))
    }, query ? 300 : 0)
    return () => clearTimeout(timer)
  }, [id, query])

  async function more() {
    setLoadingMore(true)
    try {
      const page = await window.api.searchModrinth(id, query, hits?.length ?? 0)
      setHits((h) => [...(h ?? []), ...page.hits])
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setLoadingMore(false)
    }
  }

  async function install(hit: ModrinthHit) {
    setInstalling(hit.id)
    try {
      const added = await window.api.installModrinth(id, hit.id)
      setHits((h) => h?.map((x) => (x.id === hit.id ? { ...x, installed: true } : x)) ?? null)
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

  return (
    <div className="pb-10">
      <div className="flex items-center gap-3">
        <div className="relative w-80">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-fg-3" aria-hidden="true" />
          <Input ref={search} autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder={`Search ${noun.many}  ⌘F`} aria-label={`Search ${noun.many}`} className="pl-8" />
        </div>
        <span className="flex items-center gap-1.5 text-sm text-fg-3">
          {hits ? `${total.toLocaleString()} for Minecraft ${server.config.version}` : 'Loading…'} · from
          <ModrinthLogo size={14} />
          <span className="font-medium text-fg-2">Modrinth</span>
        </span>
      </div>

      {error ? (
        <p className="mt-6 text-sm text-danger">{error.includes('modrinth') || error.includes('fetch') ? 'Couldn’t reach Modrinth. Check your internet connection.' : error}</p>
      ) : hits && hits.length === 0 ? (
        <Empty icon={<Package />} title="Nothing found">
          Try another word, or check that the {noun.one} supports Minecraft {server.config.version}.
        </Empty>
      ) : (
        <ul className="-mx-1.5 mt-3">
          {hits?.map((hit) => (
            <li key={hit.id} className="flex items-center gap-3 rounded-md px-2 py-2.5 hover:bg-hover">
              {hit.iconUrl ? (
                <img src={hit.iconUrl} onError={modrinthImageFallback} alt="" width={40} height={40} className="size-10 shrink-0 rounded-[9px] bg-fill object-cover" draggable={false} />
              ) : (
                <span className="flex size-10 shrink-0 items-center justify-center rounded-[9px] bg-fill text-fg-3">
                  <Package className="size-5" />
                </span>
              )}
              <div className="min-w-[140px] flex-1">
                <div className="flex min-w-0 items-baseline gap-2">
                  <button className="min-w-0 shrink truncate font-medium hover:underline" onClick={() => window.api.openExternal(`https://modrinth.com/project/${hit.slug}`)}>
                    {hit.title}
                  </button>
                  <span className="min-w-0 shrink-[2] truncate text-sm text-fg-3">by {hit.author}</span>
                </div>
                <div className="line-clamp-2 text-sm text-fg-3">{hit.description}</div>
              </div>
              <span className="hidden shrink-0 items-center gap-1 text-sm tabular-nums text-fg-3 min-[1000px]:flex">
                <Download className="size-3" aria-hidden="true" />
                {compact(hit.downloads)}
              </span>
              {hit.installed ? (
                <span className="flex w-24 items-center justify-center gap-1 text-sm text-success">
                  <Check className="size-3.5" /> Installed
                </span>
              ) : (
                <Button className="w-24" onClick={() => install(hit)} disabled={installing !== null}>
                  {installing === hit.id && <Loader2 className="animate-spin" />}
                  {installing === hit.id ? 'Installing' : 'Install'}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}

      {hits && hits.length < total && (
        <div className="mt-3 flex justify-center">
          <Button variant="ghost" onClick={more} disabled={loadingMore}>
            {loadingMore && <Loader2 className="animate-spin" />}
            Show more
          </Button>
        </div>
      )}
    </div>
  )
}

function compact(n: number): string {
  return new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 }).format(n)
}
