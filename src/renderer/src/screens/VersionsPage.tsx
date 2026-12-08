import { useDeferredValue, useMemo, useRef, useState, type ReactNode } from 'react'
import { Check, Layers, Loader2, Play, RefreshCw, Search, Server } from 'lucide-react'
import { kindLabel, type VersionSummary } from '@/lib/api'
import type { Launcher, View } from '@/lib/useLauncher'
import { useFind } from '@/components/chrome'
import { VersionAvatar } from '@/components/version-icons'
import { Empty, Page } from '@/components/layout'
import { gameStatus } from '@/components/LaunchControls'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useSubTab } from '@/lib/subtabs'
import { useScrollFade } from '@/lib/scroll-fade'
import { cn, formatDate } from '@/lib/utils'
import { useNewLook } from '@/lib/appearance'

type Filter = 'release' | 'snapshot' | 'old' | 'installed'

function matches(v: VersionSummary, f: Filter) {
  switch (f) {
    case 'release':
      return v.kind === 'release'
    case 'snapshot':
      return v.kind === 'snapshot'
    case 'old':
      return v.kind === 'old_beta' || v.kind === 'old_alpha'
    case 'installed':
      return v.installed
  }
}

export function VersionsPage({
  launcher,
  actions,
  onNavigate,
  onHostServer
}: {
  launcher: Launcher
  actions: ReactNode
  onNavigate: (v: View) => void
  /** Opens the new-server wizard with this version picked. */
  onHostServer: (versionId: string) => void
}) {
  const { versions, versionsLoading, selectedVersion } = launcher
  // The title bar already has a filled Play; the new look keeps the row's quiet.
  const newLook = useNewLook()
  const [filter] = useSubTab<Filter>('play:versions')
  const listFade = useScrollFade<HTMLDivElement>()
  const [query, setQuery] = useState('')
  const q = useDeferredValue(query.trim().toLowerCase())
  const search = useRef<HTMLInputElement>(null)
  useFind(search)

  const all = versions?.versions ?? []
  const list = useMemo(() => all.filter((v) => matches(v, filter) && (!q || v.id.toLowerCase().includes(q))), [all, filter, q])
  const canPlay = gameStatus(launcher) === 'ready' && !!launcher.activeProfile

  const play = (id: string) => {
    launcher.updateSettings({ selectedVersion: id })
    onNavigate('play')
    void launcher.launch(id)
  }

  return (
    <Page title="Versions" actions={actions} tabs="play:versions" fill>
      <div className="flex h-full min-h-0 flex-col px-6 pb-4">
        <div className="flex items-center gap-2 pb-3">
          <div className="relative w-60">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-fg-3" aria-hidden="true" />
            <Input ref={search} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search  ⌘F" aria-label="Search versions" className="pl-8" />
          </div>
          <span className="ml-auto text-sm tabular-nums text-fg-3">
            {versions?.offline ? 'Offline · ' : ''}
            {list.length.toLocaleString()} versions
          </span>
          <Button variant="ghost" size="icon" onClick={launcher.refreshVersions} disabled={versionsLoading} tip="Check for new versions" aria-label="Refresh">
            {versionsLoading ? <Loader2 className="animate-spin" /> : <RefreshCw />}
          </Button>
        </div>

        <div ref={listFade} className="scroll-fade -mx-2.5 min-h-0 flex-1 overflow-y-auto">
          {list.length === 0 ? (
            <Empty icon={versionsLoading ? <Loader2 className="animate-spin" /> : <Layers />} title={versionsLoading ? 'Loading versions' : 'No versions match'}>
              {filter === 'installed' && !q ? 'Versions you play are downloaded once and show up here.' : undefined}
            </Empty>
          ) : (
            <ul className="pb-2" role="listbox" aria-label="Versions">
              {list.map((v) => {
                const selected = v.id === selectedVersion
                return (
                  <li
                    key={v.id}
                    role="option"
                    aria-selected={selected}
                    onClick={() => launcher.updateSettings({ selectedVersion: v.id })}
                    onDoubleClick={() => canPlay && play(v.id)}
                    className={cn('group flex h-12 items-center gap-3 rounded-[10px] px-2.5', selected ? 'bg-selected' : 'hover:bg-hover')}
                  >
                    <VersionAvatar kind={v.kind} size={28} />
                    <div className="min-w-0 flex-1 leading-tight">
                      <div className="flex items-center gap-2 text-base font-medium">
                        {v.id}
                        {v.id === versions?.latestRelease && <Tag tone="accent">Latest</Tag>}
                        {v.id === versions?.latestSnapshot && <Tag tone="warning">Latest snapshot</Tag>}
                        {v.local && <Tag>Local</Tag>}
                      </div>
                      <div className="text-sm text-fg-3">
                        {kindLabel(v.kind)} · {formatDate(v.releaseTime)}
                      </div>
                    </div>
                    {v.installed && (
                      <span className="flex items-center gap-1 text-sm text-fg-3">
                        <Check className="size-3.5" /> Installed
                      </span>
                    )}
                    {(v.kind === 'release' || v.kind === 'snapshot') && !v.local && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="opacity-0 transition-opacity focus-visible:opacity-100 group-hover:opacity-100"
                        tip={`Create a server running ${v.id}`}
                        onClick={(e) => {
                          e.stopPropagation()
                          onHostServer(v.id)
                        }}
                      >
                        <Server />
                        Host
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant={selected && !newLook ? 'primary' : 'secondary'}
                      className={cn('transition-opacity', !selected && 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100')}
                      disabled={!canPlay}
                      onClick={(e) => {
                        e.stopPropagation()
                        play(v.id)
                      }}
                    >
                      <Play className="fill-current" />
                      {v.installed ? 'Play' : 'Get and play'}
                    </Button>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      </div>
    </Page>
  )
}

function Tag({ tone, children }: { tone?: 'accent' | 'warning'; children: ReactNode }) {
  return (
    <span
      className={cn(
        'rounded-[5px] px-1.5 py-px text-xs font-medium',
        tone === 'accent' ? 'bg-accent/15 text-accent' : tone === 'warning' ? 'bg-warning/15 text-warning' : 'bg-fill-strong text-fg-2'
      )}
    >
      {children}
    </span>
  )
}
