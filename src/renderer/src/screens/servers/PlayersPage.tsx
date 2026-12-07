import { useState, type FormEvent, type ReactNode } from 'react'
import { Loader2, Plus, X } from 'lucide-react'
import { toast } from 'sonner'
import type { PlayerAction, PlayerEntry, PlayersData, ServerSummary } from '@shared/types'
import { contextMenu } from '@/components/overlays'
import { Locked } from '@/components/Locked'
import { PlayerAvatar } from '@/components/icons'
import { Page, Section } from '@/components/layout'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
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

  return (
    <>
      <Section title="Online now" description={running ? `${data.online.length} of ${data.max} players` : 'Players show up here while the server runs.'}>
        {data.online.length > 0 && (
          <ul className="-mx-1.5">
            {data.online.map((name) => (
              <PlayerRow key={name} name={name} detail={isOp(name) ? 'Operator' : undefined} onContextMenu={menuFor(name)}>
                <Button size="sm" variant="ghost" onClick={() => run({ type: 'kick', name })}>
                  Kick
                </Button>
              </PlayerRow>
            ))}
          </ul>
        )}
      </Section>

      <Section
        title="Allowed players"
        description="When this is on, only people on the list can join."
        action={
          <Switch
            checked={data.whitelistEnabled}
            onCheckedChange={(enabled) => run({ type: 'whitelist', enabled })}
            aria-label="Only allow players on the list"
          />
        }
      >
        <PlayerList
          entries={data.whitelist}
          empty={data.whitelistEnabled ? 'No one can join until you add players.' : 'Anyone with the address can join.'}
          addLabel="Allow"
          onAdd={(name) => act({ type: 'allow', name })}
          onRemove={(name) => act({ type: 'disallow', name })}
          removeLabel="Remove from allowed players"
          onContextMenu={menuFor}
        />
      </Section>

      <Section title="Operators" description="Operators can use every command, like changing game mode or teleporting.">
        <PlayerList
          entries={data.ops}
          empty="No operators yet. Add yourself to use commands in the game."
          addLabel="Make operator"
          onAdd={(name) => act({ type: 'op', name })}
          onRemove={(name) => act({ type: 'deop', name })}
          removeLabel="Remove operator"
          onContextMenu={menuFor}
        />
      </Section>

      <Section title="Banned" description="Banned players can’t join, even if they’re on the allowed list.">
        <PlayerList
          entries={data.banned}
          empty="No one is banned."
          addLabel="Ban"
          onAdd={(name) => act({ type: 'ban', name })}
          onRemove={(name) => act({ type: 'unban', name })}
          removeLabel="Unban"
          onContextMenu={menuFor}
        />
      </Section>
    </>
  )
}

interface PlayerListProps {
  entries: PlayerEntry[]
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
        <p className="px-0.5 pb-2 text-sm text-fg-3">{empty}</p>
      ) : (
        <ul className="-mx-1.5 mb-2">
          {entries.map((p) => (
            <PlayerRow key={p.uuid || p.name} name={p.name} uuid={p.uuid} detail={p.detail} onContextMenu={onContextMenu(p.name)}>
              <Button size="icon-sm" variant="ghost" tip={removeLabel} aria-label={`${removeLabel}: ${p.name}`} onClick={() => onRemove(p.name).catch((err) => toast.error(errorMessage(err)))}>
                <X />
              </Button>
            </PlayerRow>
          ))}
        </ul>
      )}
      <form onSubmit={add} className="flex items-center gap-1.5 [&>input]:w-56">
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
      {error && <p className="mt-1.5 text-sm text-danger">{error}</p>}
    </div>
  )
}

function PlayerRow({ name, uuid, detail, children, onContextMenu }: { name: string; uuid?: string; detail?: string; children?: ReactNode; onContextMenu?: (e: React.MouseEvent) => void }) {
  return (
    <li className="group flex h-11 items-center gap-3 rounded-lg px-2 hover:bg-hover" onContextMenu={onContextMenu}>
      <PlayerAvatar name={name} uuid={uuid} size={28} />
      <span className="selectable truncate">{name}</span>
      {detail && <span className="truncate text-sm text-fg-3">{detail}</span>}
      <span className={cn('ml-auto flex items-center opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100')}>{children}</span>
    </li>
  )
}
