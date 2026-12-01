import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ArrowDown, Search, Trash2 } from 'lucide-react'
import type { Launcher } from '@/lib/useLauncher'
import { CopyButton } from '@/components/bits'
import { GameLogRow, levelOf } from '@/components/gamelog'
import { useFind } from '@/components/chrome'
import { Page } from '@/components/layout'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Segmented } from '@/components/ui/segmented'

const RENDER_LIMIT = 3000

/** Multisurf's console, minus the command bar: the game client takes no commands from outside. */
export function GameConsolePage({ launcher, actions }: { launcher: Launcher; actions: ReactNode }) {
  const { lines } = launcher
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<'all' | 'game' | 'problems'>('all')
  const [atBottom, setAtBottom] = useState(true)
  const scroller = useRef<HTMLDivElement>(null)
  const search = useRef<HTMLInputElement>(null)
  useFind(search)

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    const out = lines.filter((l) => {
      if (filter === 'game' && l.stream === 'launcher') return false
      if (filter === 'problems' && !['warn', 'error'].includes(levelOf(l))) return false
      return !q || l.text.toLowerCase().includes(q)
    })
    return out.length > RENDER_LIMIT ? out.slice(-RENDER_LIMIT) : out
  }, [lines, query, filter])

  // Follow new lines only while the reader is already at the bottom.
  useLayoutEffect(() => {
    const el = scroller.current
    if (el && atBottom) el.scrollTop = el.scrollHeight
  }, [visible, atBottom])

  return (
    <Page
      title="Console"
      actions={
        <>
          <CopyButton value={visible.map((l) => l.text).join('\n')} label="Copy messages" />
          <Button variant="ghost" size="icon" onClick={launcher.clearConsole} disabled={!lines.length} tip="Clear" aria-label="Clear">
            <Trash2 />
          </Button>
          {actions}
        </>
      }
      fill
    >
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
              { value: 'game', label: 'Game only' },
              { value: 'problems', label: 'Warnings and errors' }
            ]}
          />
          <span className="ml-auto text-sm tabular-nums text-fg-3">
            {visible.length === lines.length ? `${lines.length.toLocaleString()} messages` : `${visible.length.toLocaleString()} of ${lines.length.toLocaleString()}`}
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
            aria-label="Game console"
          >
            {visible.length === 0 ? (
              <div className="p-2 font-sans text-base text-fg-3">
                {lines.length === 0 ? 'Nothing yet. Press Play to see the launcher and the game’s messages here.' : 'No messages match.'}
              </div>
            ) : (
              visible.map((line) => <GameLogRow key={line.id} line={line} />)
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
      </div>
    </Page>
  )
}
