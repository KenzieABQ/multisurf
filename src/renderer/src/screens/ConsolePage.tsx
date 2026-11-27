import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ArrowDown, Search } from 'lucide-react'
import type { ServerSummary } from '@shared/types'
import { LogRow } from '@/components/bits'
import { CommandBar } from '@/components/CommandBar'
import { useFind } from '@/components/chrome'
import { Page } from '@/components/layout'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Segmented } from '@/components/ui/segmented'
import { useData, useLog } from '@/lib/hooks'

export function ConsolePage({ server, controls }: { server: ServerSummary; controls: ReactNode }) {
  const { config } = server
  const lines = useLog(config.id)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<'all' | 'problems'>('all')
  const [atBottom, setAtBottom] = useState(true)
  const scroller = useRef<HTMLDivElement>(null)
  const search = useRef<HTMLInputElement>(null)
  useFind(search)

  // Players and game rules for autocomplete.
  const { data: players } = useData(config.id, 'players', () => window.api.getPlayers(config.id))
  const { data: rules } = useData(config.id, 'gamerules', () => window.api.getGameRules(config.id), [server.state.live])
  const knownPlayers = useMemo(() => [...new Set([...(players?.whitelist ?? []), ...(players?.ops ?? [])].map((p) => p.name))], [players])
  const gamerules = useMemo(() => (rules?.rules ?? []).map((r) => r.key.replace(/^minecraft:/, '')), [rules])

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    return lines.filter(
      (l) => (filter === 'all' || l.level === 'warn' || l.level === 'error') && (!q || l.text.toLowerCase().includes(q))
    )
  }, [lines, query, filter])

  // Follow new lines only while the reader is already at the bottom.
  useLayoutEffect(() => {
    const el = scroller.current
    if (el && atBottom) el.scrollTop = el.scrollHeight
  }, [visible, atBottom])

  return (
    <Page title="Console" actions={controls} fill>
      <div className="flex h-full min-h-0 flex-col px-6 pb-4">
        <div className="flex items-center gap-2 pb-3">
          <div className="relative w-60">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-fg-3" aria-hidden="true" />
            <Input ref={search} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search  ⌘F" aria-label="Search messages" className="pl-8" />
          </div>
          <Segmented
            label="Which messages"
            value={filter}
            onValueChange={setFilter}
            options={[
              { value: 'all', label: 'All' },
              { value: 'problems', label: 'Warnings and errors' }
            ]}
          />
          <span className="ml-auto text-sm tabular-nums text-fg-3">
            {visible.length === lines.length ? `${lines.length} messages` : `${visible.length} of ${lines.length}`}
          </span>
        </div>

        <div className="relative min-h-0 flex-1 rounded-[10px] bg-tint/[0.025]">
          <div
            ref={scroller}
            onScroll={() => {
              const el = scroller.current
              if (el) setAtBottom(el.scrollHeight - el.scrollTop - el.clientHeight < 40)
            }}
            className="selectable h-full overflow-y-auto px-2 py-2.5 font-mono"
            style={{ fontSize: 'var(--console-size)', lineHeight: '1.55' }}
            role="log"
            aria-live="polite"
            aria-label="Server console"
          >
            {visible.length === 0 ? (
              <div className="p-2 font-sans text-base text-fg-3">
                {lines.length === 0 ? 'Nothing yet. Start the server to see its messages.' : 'No messages match.'}
              </div>
            ) : (
              visible.map((line) => <LogRow key={line.n} line={line} />)
            )}
          </div>
          {!atBottom && (
            <Button
              size="sm"
              className="absolute bottom-3 right-4 bg-menu shadow-[0_0_0_0.5px_rgb(var(--tint-rgb)/0.14),0_6px_16px_var(--drop-strong)] hover:bg-menu"
              onClick={() => {
                setAtBottom(true)
                scroller.current?.scrollTo({ top: scroller.current.scrollHeight })
              }}
            >
              <ArrowDown />
              Latest
            </Button>
          )}
        </div>

        <CommandBar server={server} knownPlayers={knownPlayers} gamerules={gamerules} autoFocus className="mt-3" />
      </div>
    </Page>
  )
}
