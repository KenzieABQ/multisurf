import { useState, type FormEvent, type ReactNode } from 'react'
import { Loader2, MoreHorizontal, Plus, Users, X } from 'lucide-react'
import { toast } from 'sonner'
import type { PlayerAction, PlayerEntry, PlayersData, ServerSummary } from '@shared/types'
import { contextMenu } from '@/components/overlays'
import { Locked } from '@/components/Locked'
import { PlayerAvatar } from '@/components/icons'
import { Page, Section } from '@/components/layout'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Segmented } from '@/components/ui/segmented'
import { Switch } from '@/components/ui/switch'
import { useData } from '@/lib/hooks'
import { cn, errorMessage } from '@/lib/utils'

export function PlayersPage({ server, controls }: { server: ServerSummary; controls: ReactNode }) {
  const id = server.config.id
  const { data, error } = useData(id, 'players', () => window.api.getPlayers(id), [server.state.status])
  const act = (action: PlayerAction) => window.api.playerAction(id, action)

  return (
    <Page title="Players" actions={controls}>
      {error && <p className="mt-3 text-sm text-danger">{error}</p>}
      {data && (
        <Locked need="moderator" dim={false}>
          <PlayerLists data={data} server={server} act={act} />
        </Locked>
      )}
    </Page>
  )
}

function PlayerLists({ data, server, act }: { data: PlayersData; server: ServerSummary; act: (a: PlayerAction) => Promise<void> }) {
  const run = (action: PlayerAction) => void act(action).catch((err) => toast.error(errorMessage(err)))
  const isOp = (name: string) => data.ops.some((p) => p.name.toLowerCase() === name.toLowerCase())
  const running = server.state.status === 'running'

  const menuFor = (name: string) => (e: React.MouseEvent) => {
    e.preventDefault()
    const op = isOp(name)
    const banned = data.banned.some((p) => p.name.toLowerCase() === name.toLowerCase())
    const allowed = data.whitelist.some((p) => p.name.toLowerCase() === name.toLowerCase())
    contextMenu(e, [
      { label: op ? 'Remove operator' : 'Make operator', run: () => run({ type: op ? 'deop' : 'op', name }) },
      { label: allowed ? 'Remove from allowed players' : 'Add to allowed players', run: () => run({ type: allowed ? 'disallow' : 'allow', name }) },
      'separator',
      { label: 'Kick', disabled: !(running && data.online.includes(name)), run: () => run({ type: 'kick', name }) },
      { label: banned ? 'Unban' : 'Ban', run: () => run({ type: banned ? 'unban' : 'ban', name }) },
      'separator',
      { label: 'Copy name', run: () => void window.api.copyText(name) }
    ])
  }

  const [list, setList] = useState<'allowed' | 'ops' | 'banned'>('allowed')
  const lists = {
    allowed: {
      entries: data.whitelist,
      about: data.whitelistEnabled
        ? 'Only these players can join. Everyone else is turned away.'
        : 'The list is saved, but it’s off: anyone with the address can join.',
      empty: data.whitelistEnabled ? 'No one can join until you add players.' : 'No one on the list yet.',
      addLabel: 'Allow',
      onAdd: (name: string) => act({ type: 'allow', name }),
      onRemove: (name: string) => act({ type: 'disallow', name }),
      removeLabel: 'Remove from allowed players'
    },
    ops: {
      entries: data.ops,
      about: 'Operators can use every command, like changing game mode, teleporting or banning.',
      empty: 'No operators yet. Add yourself to use commands in the game.',
      addLabel: 'Make operator',
      onAdd: (name: string) => act({ type: 'op', name }),
      onRemove: (name: string) => act({ type: 'deop', name }),
      removeLabel: 'Remove operator'
    },
    banned: {
      entries: data.banned,
      about: 'Banned players can’t join, even if they’re on the allowed list.',
      empty: 'No one is banned.',
      addLabel: 'Ban',
      onAdd: (name: string) => act({ type: 'ban', name }),
      onRemove: (name: string) => act({ type: 'unban', name }),
      removeLabel: 'Unban'
    }
  }[list]

  return (
    <>
      <Section title="Online now" description={running ? `${data.online.length} of ${data.max} players. Right-click a player for more.` : 'Players show up here while the server runs.'}>
        {data.online.length > 0 ? (
          <ul className="grid grid-cols-2 gap-2.5 lg:grid-cols-3">
            {data.online.map((name) => (
              <li
                key={name}
                onContextMenu={menuFor(name)}
                className="card group flex items-center gap-3 rounded-[12px] p-3 transition-colors hover:bg-surface-2"
              >
                <span className="relative">
                  <PlayerAvatar name={name} size={36} />
                  <span className="absolute -bottom-0.5 -right-0.5 size-2.5 rounded-full bg-success ring-2 ring-surface" aria-hidden="true" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="selectable block truncate font-medium">{name}</span>
                  <span className="block truncate text-sm text-fg-2">{isOp(name) ? 'Operator' : 'Player'}</span>
                </span>
                <Button size="icon-sm" variant="ghost" tip="More" aria-label={`More for ${name}`} onClick={menuFor(name)}>
                  <MoreHorizontal />
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <div className="card flex items-center gap-3 rounded-[12px] px-4 py-5 text-sm text-fg-2">
            <Users className="size-4 text-fg-3" aria-hidden="true" />
            {running ? 'No one is playing right now. Share the address from Overview to invite friends.' : 'Start the server to see who joins.'}
          </div>
        )}
      </Section>

      <Section title="Who can join" description="Lists the server keeps between restarts.">
        <div className="ms-group overflow-hidden rounded-[12px]">
          <div className="flex items-center justify-between gap-3 px-4 pt-3">
            <Segmented
              label="List"
              value={list}
              onValueChange={setList}
              options={[
                { value: 'allowed', label: <>Allowed <Count n={data.whitelist.length} /></> },
                { value: 'ops', label: <>Operators <Count n={data.ops.length} /></> },
                { value: 'banned', label: <>Banned <Count n={data.banned.length} /></> }
              ]}
            />
            {list === 'allowed' && (
              <label className="flex items-center gap-2.5 text-sm text-fg-2">
                Only allowed players
                <Switch checked={data.whitelistEnabled} onCheckedChange={(enabled) => run({ type: 'whitelist', enabled })} aria-label="Only allow players on the list" />
              </label>
            )}
          </div>
          <p className="px-4 pb-1 pt-2.5 text-sm text-fg-2">{lists.about}</p>
          <PlayerList key={list} {...lists} onContextMenu={menuFor} />
        </div>
      </Section>
    </>
  )
}

function Count({ n }: { n: number }) {
  return <span className="tabular-nums text-fg-3">{n}</span>
}

interface PlayerListProps {
  entries: PlayerEntry[]
  about?: string
  empty: string
  addLabel: string
  removeLabel: string
  onAdd: (name: string) => Promise<void>
  onRemove: (name: string) => Promise<void>
  onContextMenu: (name: string) => (e: React.MouseEvent) => void
}

function PlayerList({ entries, empty, addLabel, removeLabel, onAdd, onRemove, onContextMenu }: PlayerListProps) {
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function add(e: FormEvent) {
    e.preventDefault()
    const trimmed = name.trim()
    if (!trimmed) return setError('Enter a player name.')
    setBusy(true)
    try {
      await onAdd(trimmed)
      setName('')
      setError(null)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div>
      {entries.length === 0 ? (
        <p className="px-4 py-4 text-sm text-fg-3">{empty}</p>
      ) : (
        <ul className="px-1.5 py-1">
          {entries.map((p) => (
            <PlayerRow key={p.uuid || p.name} name={p.name} uuid={p.uuid} detail={p.detail} onContextMenu={onContextMenu(p.name)}>
              <Button size="icon-sm" variant="ghost" tip={removeLabel} aria-label={`${removeLabel}: ${p.name}`} onClick={() => onRemove(p.name).catch((err) => toast.error(errorMessage(err)))}>
                <X />
              </Button>
            </PlayerRow>
          ))}
        </ul>
      )}
      <form onSubmit={add} className="flex items-center gap-1.5 border-t border-separator bg-tint/[0.02] px-4 py-3 [&>input]:flex-1">
        <Input
          value={name}
          onChange={(e) => {
            setName(e.target.value)
            setError(null)
          }}
          placeholder="Player name"
          aria-label={`Player to ${addLabel.toLowerCase()}`}
          aria-invalid={!!error}
          maxLength={16}
        />
        <Button type="submit" disabled={busy}>
          {busy ? <Loader2 className="animate-spin" /> : <Plus />}
          {addLabel}
        </Button>
      </form>
      {error && <p className="px-4 pb-3 text-sm text-danger">{error}</p>}
    </div>
  )
}

function PlayerRow({ name, uuid, detail, children, onContextMenu }: { name: string; uuid?: string; detail?: string; children?: ReactNode; onContextMenu?: (e: React.MouseEvent) => void }) {
  return (
    <li className="group flex h-11 items-center gap-3 rounded-lg px-2.5 transition-colors hover:bg-hover" onContextMenu={onContextMenu}>
      <PlayerAvatar name={name} uuid={uuid} size={28} />
      <span className="selectable truncate">{name}</span>
      {detail && <span className="truncate text-sm text-fg-3">{detail}</span>}
      <span className={cn('ml-auto flex items-center opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100')}>{children}</span>
    </li>
  )
}
