import { useMemo, useState, type ReactNode } from 'react'
import { AlertTriangle, ArrowUpCircle, Check, Circle, Send, ShieldAlert, Users, X } from 'lucide-react'
import { toast } from 'sonner'
import { activityOf } from '@shared/activity'
import type { Section as SectionId, ServerSummary } from '@shared/types'
import { CommandBar } from '@/components/CommandBar'
import { NoCommands } from '@/components/Locked'
import { useAccess } from '@/lib/remote'
import { Panel } from '@/components/layout'
import { Button } from '@/components/ui/button'
import { useData, useLog, useSystemInfo } from '@/lib/hooks'
import { ADDON_NOUN, KIND_TECH, joinAddress } from '@/lib/status'
import { setSubTab } from '@/lib/subtabs'
import { useNewLook } from '@/lib/appearance'
import { cn, errorMessage, formatAgo, formatBytes, formatMemory } from '@/lib/utils'

const DAY = 86_400_000

/** Everything the Overview needs beyond the server summary, loaded together and kept fresh. */
export function useOverviewFacts(server: ServerSummary) {
  const id = server.config.id
  const { data: backups } = useData(id, 'backups', () => window.api.listBackups(id))
  const { data: world } = useData(id, 'world', () => window.api.getWorld(id), [server.state.status])
  const { data: players } = useData(id, 'players', () => window.api.getPlayers(id), [server.state.status])
  const hasAddons = !!ADDON_NOUN[server.config.kind]
  const { data: addons } = useData(id, 'addons', () => (hasAddons ? window.api.listAddons(id) : Promise.resolve([])))
  const { data: versions } = useData(id, null, () => window.api.listVersions(server.config.kind).catch(() => []), [server.config.kind])
  const lagCount = useLagCount(id)
  return {
    lastBackup: backups ? (backups[0]?.createdAt ?? null) : undefined,
    world,
    players,
    addons,
    latest: versions?.[0]?.id ?? null,
    lagCount,
    loaded: !!backups && !!world && !!players
  }
}

/** "Can't keep up" warnings in the last ten minutes. */
function useLagCount(id: string): number {
  const lines = useLog(id)
  return useMemo(() => {
    const since = Date.now() - 10 * 60_000
    return lines.filter((l) => l.time >= since && activityOf(l)?.text === 'The server fell behind for a moment').length
  }, [lines])
}

type Facts = ReturnType<typeof useOverviewFacts>

/** Opens Settings on a given tab. */
function openSettings(tab: 'server' | 'rules' | 'startup' | 'software', onNavigate: (s: SectionId) => void) {
  setSubTab('server:settings', tab)
  onNavigate('settings')
}

// ----------------------------------------------------------------- attention

interface Item {
  key: string
  icon: ReactNode
  title: string
  detail: string
  action?: { label: string; run: () => void }
}

/** Things worth fixing, each with the button that fixes it. */
export function NeedsAttention({ server, facts, onNavigate }: { server: ServerSummary; facts: Facts; onNavigate: (s: SectionId) => void }) {
  const { config } = server
  const id = config.id
  const [busy, setBusy] = useState<string | null>(null)
  const run = (key: string, fn: () => Promise<unknown>, done: string) => async () => {
    setBusy(key)
    try {
      await fn()
      toast(done)
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setBusy(null)
    }
  }

  if (!facts.loaded || !config.installed) return null
  const items: Item[] = []

  if (facts.world?.exists && facts.lastBackup === null) {
    items.push({
      key: 'never',
      icon: <ShieldAlert className="text-warning" />,
      title: 'This world has never been backed up',
      detail: 'A backup takes a few seconds, and players can keep playing.',
      action: { label: 'Back up now', run: run('backup', () => window.api.createBackup(id), 'Backup saved') }
    })
  } else if (facts.lastBackup && Date.now() - facts.lastBackup > 3 * DAY && config.backup.everyHours === 0) {
    items.push({
      key: 'old',
      icon: <ShieldAlert className="text-warning" />,
      title: `Last backup was ${formatAgo(facts.lastBackup)}`,
      detail: 'Automatic backups keep a fresh copy while the server runs.',
      action: { label: 'Back up daily', run: run('schedule', () => window.api.setBackupSchedule(id, { everyHours: 24, keep: 7 }), 'Daily backups are on') }
    })
  }

  const publicAccess = (config.tunnel.enabled && !!config.tunnel.address) || config.upnp
  if (publicAccess && facts.players && !facts.players.whitelistEnabled) {
    items.push({
      key: 'open',
      icon: <Users className="text-warning" />,
      title: 'Anyone with the address can join',
      detail: 'Your server is reachable from the internet. Allowing only listed players keeps strangers out.',
      action: { label: 'Review players', run: () => onNavigate('players') }
    })
  }

  if (facts.latest && facts.latest !== config.version && /^\d/.test(facts.latest)) {
    items.push({
      key: 'update',
      icon: <ArrowUpCircle className="text-info" />,
      title: `Minecraft ${facts.latest} is available`,
      detail: `This server runs ${config.version}. Friends with the newest game can’t join until it matches.`,
      action: { label: 'Update…', run: () => openSettings('software', onNavigate) }
    })
  }

  if (facts.lagCount >= 3) {
    items.push({
      key: 'lag',
      icon: <AlertTriangle className="text-warning" />,
      title: `The server fell behind ${facts.lagCount} times in ten minutes`,
      detail: 'Lowering view distance usually helps the most. More memory helps with add-ons.',
      action: { label: 'Performance settings', run: () => openSettings('server', onNavigate) }
    })
  }

  if (!items.length) return null
  return (
    <Panel title="Needs attention" meta={items.length > 1 ? `${items.length} things` : undefined} flush>
      <div className="divide-y divide-separator">
        {items.map((item) => (
          <div key={item.key} className="flex items-center gap-3.5 px-4 py-3">
            <span className="[&_svg]:size-[18px]">{item.icon}</span>
            <div className="min-w-0 flex-1">
              <div className="text-base font-medium">{item.title}</div>
              <div className="text-sm text-fg-3">{item.detail}</div>
            </div>
            {item.action && (
              <Button size="sm" onClick={item.action.run} disabled={busy !== null}>
                {item.action.label}
              </Button>
            )}
          </div>
        ))}
      </div>
    </Panel>
  )
}

// ---------------------------------------------------------- getting started

const DISMISSED = (id: string) => `getting-started-done-${id}`

/** A short checklist that ticks itself off, for servers that are new. */
export function GettingStarted({ server, facts, onNavigate }: { server: ServerSummary; facts: Facts; onNavigate: (s: SectionId) => void }) {
  const { config } = server
  const [dismissed, setDismissed] = useState(() => localStorage.getItem(DISMISSED(config.id)) === '1')
  if (dismissed || !facts.loaded || !config.installed) return null

  const steps: { done: boolean; title: string; detail: string; action?: { label: string; run: () => void } }[] = [
    {
      done: !!facts.world?.exists,
      title: 'Start the server once',
      detail: 'This creates the world.',
      action: { label: 'Start', run: () => void window.api.startServer(config.id) }
    },
    {
      done: !!server.iconVersion || (!!server.motd && server.motd !== config.name && server.motd !== 'A Minecraft Server'),
      title: 'Give it an icon and a message',
      detail: 'Friends see both in their server list.',
      action: { label: 'Customize', run: () => openSettings('server', onNavigate) }
    },
    {
      done: (config.tunnel.enabled && !!config.tunnel.address) || config.upnp,
      title: 'Let friends outside your home join',
      detail: 'A free playit.gg address takes a minute.',
      action: { label: 'Set up', run: () => onNavigate('network') }
    },
    {
      done: (facts.players?.ops.length ?? 0) > 0,
      title: 'Make yourself an operator',
      detail: 'So you can use commands in the game.',
      action: { label: 'Players', run: () => onNavigate('players') }
    },
    {
      done: config.backup.everyHours > 0,
      title: 'Turn on automatic backups',
      detail: 'A copy of the world while the server runs.',
      action: { label: 'Backups', run: () => onNavigate('backups') }
    }
  ]
  const doneCount = steps.filter((s) => s.done).length
  if (doneCount === steps.length) return null

  return (
    <Panel
      title="Getting started"
      meta={`${doneCount} of ${steps.length} done`}
      action={
        <Button
          variant="ghost"
          size="icon-sm"
          tip="Hide checklist"
          aria-label="Hide checklist"
          onClick={() => {
            localStorage.setItem(DISMISSED(config.id), '1')
            setDismissed(true)
          }}
        >
          <X />
        </Button>
      }
    >
      <div className="mb-3 h-1 overflow-hidden rounded-full bg-fill-strong">
        <div className="h-full rounded-full bg-success transition-[width] duration-300" style={{ width: `${(doneCount / steps.length) * 100}%` }} />
      </div>
      <ul className="flex flex-col gap-1">
        {steps.map((step) => (
          <li key={step.title} className={cn('flex items-center gap-3 rounded-[10px] px-3 py-2', step.done ? 'opacity-55' : 'bg-tint/[0.035]')}>
            {step.done ? (
              <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-success text-canvas">
                <Check className="size-3" strokeWidth={3.5} />
              </span>
            ) : (
              <Circle className="size-5 shrink-0 text-fg-3" />
            )}
            <div className="min-w-0 flex-1">
              <div className={cn('text-base', step.done && 'line-through decoration-fg-3')}>{step.title}</div>
              {!step.done && <div className="text-sm text-fg-3">{step.detail}</div>}
            </div>
            {!step.done && step.action && (
              <Button size="sm" onClick={step.action.run}>
                {step.action.label}
              </Button>
            )}
          </li>
        ))}
      </ul>
    </Panel>
  )
}

// ------------------------------------------------------------------ invite

/** Copies a message ready to paste into a chat with friends. */
export function InviteButton({ server, small }: { server: ServerSummary; small?: boolean }) {
  const info = useSystemInfo()
  const { config } = server
  const address = config.tunnel.enabled && config.tunnel.address ? config.tunnel.address : info?.lanAddress ? joinAddress(info.lanAddress, config.port) : null
  const [copied, setCopied] = useState(false)
  // The new look keeps Play as the page's one filled button.
  const newLook = useNewLook()
  if (!address) return null
  const mods = config.kind === 'fabric' || config.kind === 'forge' || config.kind === 'neoforge'
  const message = [
    `Join my Minecraft server “${config.name}”!`,
    `Address: ${address}`,
    `Version: Minecraft ${config.version}${mods ? ` with ${KIND_TECH[config.kind]} (you’ll need the same mods)` : ''}`,
    'In Minecraft: Multiplayer → Add Server, then paste the address.'
  ].join('\n')
  return (
    <Button
      variant={newLook ? 'secondary' : 'primary'}
      size={small ? 'sm' : 'md'}
      tip="A ready-to-send message with the address and version"
      onClick={async () => {
        await window.api.copyText(message)
        setCopied(true)
        setTimeout(() => setCopied(false), 1600)
      }}
    >
      {copied ? <Check /> : <Send />}
      {copied ? 'Invite copied' : 'Copy invite'}
    </Button>
  )
}

// ---------------------------------------------------------------- health

/** The graphs say how much; this says whether it's fine. */
export function healthOf(running: boolean, cpu: number | undefined, lagCount: number): { label: string; tone: string } | null {
  if (!running) return null
  if (lagCount >= 3) return { label: 'Struggling to keep up', tone: 'text-danger' }
  if (lagCount >= 1 || (cpu ?? 0) > 250) return { label: 'A bit busy', tone: 'text-warning' }
  return { label: 'Running smoothly', tone: 'text-success' }
}

// ------------------------------------------------------------------ facts

/** The facts about the server, as a short list. */
export function Details({ server, facts }: { server: ServerSummary; facts: Facts }) {
  const { config } = server
  const noun = ADDON_NOUN[config.kind]
  const update = facts.latest && facts.latest !== config.version && /^\d/.test(facts.latest)
  const rows: [string, ReactNode, string?][] = [
    [
      'Software',
      <span key="v" className="flex items-center gap-1.5">
        {KIND_TECH[config.kind]} {config.version}
        {update && <span className="rounded-[5px] bg-info/15 px-1.5 py-px text-xs font-medium text-info">Update</span>}
      </span>
    ],
    ['World', facts.world ? (facts.world.exists ? formatBytes(facts.world.sizeBytes) : 'Not created yet') : '…'],
    ['Last backup', facts.lastBackup === undefined ? '…' : facts.lastBackup ? formatAgo(facts.lastBackup) : 'Never', facts.lastBackup === null && facts.world?.exists ? 'text-warning' : undefined],
    noun
      ? [noun.title, facts.addons ? `${facts.addons.filter((a) => a.enabled).length} on` : '…']
      : ['Who can join', facts.players ? (facts.players.whitelistEnabled ? `${facts.players.whitelist.length} listed players` : 'Anyone') : '…'],
    ['Memory', formatMemory(config.memoryMb)],
    ['Port', String(config.port)]
  ]
  return (
    <Panel title="Details">
      <dl className="flex flex-col">
        {rows.map(([label, value, tone]) => (
          <div key={label} className="flex h-8 items-center justify-between gap-4 text-base">
            <dt className="shrink-0 text-fg-3">{label}</dt>
            <dd className={cn('selectable min-w-0 truncate text-right tabular-nums', tone)}>{value}</dd>
          </div>
        ))}
      </dl>
    </Panel>
  )
}

// ---------------------------------------------------------------- command

/** Type a command or chat message without leaving the Overview. */
export function CommandBox({ server, facts }: { server: ServerSummary; facts: Facts }) {
  const canCommand = useAccess().can('moderator')
  if (server.state.status !== 'running') return null
  if (!canCommand) return <NoCommands />
  const known = [...new Set([...(facts.players?.whitelist ?? []), ...(facts.players?.ops ?? [])].map((p) => p.name))]
  return <CommandBar server={server} knownPlayers={known} />
}
