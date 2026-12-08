import { type ReactNode } from 'react'
import { AlertTriangle, Archive, ArrowRight, CloudSun, Globe, Home, Laptop, Loader2, LogIn, LogOut, MessageSquare, Save, Server, Skull, Sun, Trophy } from 'lucide-react'
import { toast } from 'sonner'
import { activityOf, type Activity, type ActivityKind } from '@shared/activity'
import type { Problem, QuickAction, Section as SectionId, ServerSummary } from '@shared/types'
import { contextMenu } from '@/components/overlays'
import { Locked } from '@/components/Locked'
import { useAccess } from '@/lib/remote'
import { CopyButton } from '@/components/bits'
import { PlayerAvatar, ServerAvatar } from '@/components/icons'
import { MotdText } from '@/components/MotdEditor'
import { Page, Panel } from '@/components/layout'
import { PowerControls } from '@/components/ServerControls'
import { PlayOnServerButton } from '@/components/ServerPlay'
import { Sparkline } from '@/components/Sparkline'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { Tip } from '@/components/ui/tooltip'
import { useAction, useLog, useNow, useStats, useSystemInfo } from '@/lib/hooks'
import { CommandBox, Details, GettingStarted, healthOf, InviteButton, NeedsAttention, useOverviewFacts } from './OverviewExtras'
import { KIND_TECH, STATUS, joinAddress } from '@/lib/status'
import { cn, errorMessage, formatBytes, formatMemory, formatUptime } from '@/lib/utils'
import { HideIps } from '@/components/Sensitive'

interface Props {
  server: ServerSummary
  onNavigate: (section: SectionId) => void
}

/**
 * The server at a glance: who it is and the buttons that run it, then a dashboard.
 * The left column is what's happening (attention, performance, console, activity);
 * the right is how to join and the facts about it.
 */
export function OverviewPage({ server, onNavigate }: Props) {
  const { config, state } = server
  const now = useNow()
  const status = STATUS[state.status]
  const running = state.status === 'running'
  const facts = useOverviewFacts(server)
  const admin = useAccess().can('admin')

  return (
    <Page title="Overview" className="max-w-[1100px]">
      <header className="flex flex-wrap items-center gap-x-6 gap-y-4 pt-2">
        <div className="flex min-w-0 flex-1 items-center gap-4">
          <Tip content={admin ? 'Change server icon' : config.name}>
            <button
              className="shrink-0 rounded-[14px] transition-opacity enabled:hover:opacity-80"
              disabled={!admin}
              onClick={() => void window.api.chooseServerIcon(config.id).catch((err) => toast.error(errorMessage(err)))}
              aria-label="Change server icon"
            >
              <ServerAvatar id={config.id} kind={config.kind} iconVersion={server.iconVersion} size={56} />
            </button>
          </Tip>
          <div className="min-w-0">
            <h1 className="truncate text-2xl font-semibold tracking-[-0.015em]">{config.name}</h1>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-base text-fg-2">
              <span className={cn('size-2 rounded-full', status.dot, status.pulse && 'animate-pulse')} aria-hidden="true" />
              <span className={status.text}>{status.label}</span>
              {running && state.startedAt && <span>· up {formatUptime(state.startedAt, now)}</span>}
              <span>
                · {KIND_TECH[config.kind]} {config.version}
              </span>
            </div>
            {server.motd && server.motd !== config.name && <MotdText text={server.motd} className="motd-adapt mt-1 block max-w-[440px] truncate text-sm" />}
          </div>
        </div>
        {/* open the game straight into this server. */}
        <div className="flex items-center gap-2">
          <PlayOnServerButton server={server} />
          <PowerControls server={server} />
        </div>
      </header>

      {state.problem && <ProblemBanner server={server} problem={state.problem} onNavigate={onNavigate} />}
      {state.status === 'installing' && <InstallProgress server={server} />}

      {config.installed && state.status !== 'installing' && (
        <div className="@container mt-7">
          <div className="grid grid-cols-1 gap-4 @3xl:grid-cols-[minmax(0,1fr)_320px]">
            <div className="flex min-w-0 flex-col gap-4">
              <NeedsAttention server={server} facts={facts} onNavigate={onNavigate} />
              <GettingStarted server={server} facts={facts} onNavigate={onNavigate} />
              <Performance server={server} lagCount={facts.lagCount} />
              {running && <ConsolePanel server={server} facts={facts} onNavigate={onNavigate} />}
              <ActivityFeed server={server} onNavigate={onNavigate} />
            </div>
            <div className="flex min-w-0 flex-col gap-4">
              <JoinCard server={server} onNavigate={onNavigate} />
              <OnlinePlayers server={server} onNavigate={onNavigate} />
              <Details server={server} facts={facts} />
            </div>
          </div>
        </div>
      )}
    </Page>
  )
}

function ProblemBanner({ server, problem, onNavigate }: { server: ServerSummary; problem: Problem; onNavigate: (s: SectionId) => void }) {
  const { busy, run } = useAction()
  const fix = problem.fix
  return (
    <div role="alert" className="mt-6 flex items-start gap-3 rounded-[12px] bg-danger/[0.09] px-4 py-3">
      <AlertTriangle className="mt-px size-4 shrink-0 text-danger" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <div className="text-base font-medium">{problem.title}</div>
        <p className="selectable mt-0.5 text-sm text-fg-2">{problem.detail}</p>
      </div>
      {fix && (
        <Button
          variant="primary"
          disabled={busy !== null}
          onClick={() => (fix.action.type === 'open-console' ? onNavigate('console') : run('fix', () => window.api.applyFix(server.config.id, fix.action)))}
        >
          {busy && <Loader2 className="animate-spin" />}
          {fix.label}
        </Button>
      )}
    </div>
  )
}

function InstallProgress({ server }: { server: ServerSummary }) {
  const install = server.state.install
  const pct = install && install.total > 0 ? (install.received / install.total) * 100 : undefined
  return (
    <div className="mt-9 max-w-md">
      <div className="flex items-baseline justify-between gap-4">
        <span className="text-base font-medium">{install?.label ?? 'Getting things ready'}</span>
        <span className="text-sm tabular-nums text-fg-3">{install && install.total > 0 ? `${formatBytes(install.received)} of ${formatBytes(install.total)}` : ''}</span>
      </div>
      <Progress value={pct} className="mt-2.5" />
      <p className="mt-2.5 text-sm text-fg-3">This happens once. Later starts take a few seconds.</p>
    </div>
  )
}

// -------------------------------------------------------------------- join

/** Every address the server answers on, with the best one first and an invite to paste. */
function JoinCard({ server, onNavigate }: { server: ServerSummary; onNavigate: (s: SectionId) => void }) {
  const info = useSystemInfo()
  const { config, state } = server
  const running = state.status === 'running'
  const lan = info?.lanAddress ? joinAddress(info.lanAddress, config.port) : null
  const local = joinAddress('localhost', config.port)
  const publicAddress = config.tunnel.enabled ? (config.tunnel.address ?? null) : null

  const rows: { icon: ReactNode; label: string; value: string }[] = [
    ...(publicAddress ? [{ icon: <Globe />, label: 'Anywhere', value: publicAddress }] : []),
    ...(lan ? [{ icon: <Home />, label: 'Same Wi-Fi', value: lan }] : []),
    { icon: <Laptop />, label: 'This Mac', value: local }
  ]

  return (
    <Panel title="Join" meta={running ? undefined : 'once it’s running'} action={<InviteButton server={server} small />} flush>
      <ul className="px-1.5 pb-1.5">
        {rows.map((r) => (
          <li key={r.label} className="group flex h-11 items-center gap-3 rounded-[10px] pl-2.5 pr-1 hover:bg-hover">
            <span className="text-fg-3 [&_svg]:size-4">{r.icon}</span>
            <div className="min-w-0 flex-1 leading-tight">
              <div className="text-xs text-fg-3">{r.label}</div>
              <div className={cn('selectable truncate font-mono text-sm', running ? 'text-fg' : 'text-fg-2')}>
                <HideIps text={r.value} />
              </div>
            </div>
            <span className="opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
              <CopyButton value={r.value} label={`Copy ${r.label.toLowerCase()} address`} small />
            </span>
          </li>
        ))}
      </ul>
      {!publicAddress && (
        <button
          onClick={() => onNavigate('network')}
          className="flex w-full items-center justify-between gap-2 border-t border-separator px-4 py-2.5 text-left text-sm text-fg-2 transition-colors hover:text-fg"
        >
          Let friends outside your home join
          <ArrowRight className="size-3.5" />
        </button>
      )}
    </Panel>
  )
}

// ------------------------------------------------------------- performance

function Performance({ server, lagCount }: { server: ServerSummary; lagCount: number }) {
  const { config, state, players } = server
  const running = state.status === 'running'
  const samples = useStats(config.id, running)
  const last = samples.at(-1)
  const health = healthOf(running, last?.cpu, lagCount)
  if (!running) return null

  const memory = last ? `${(last.memoryMb / 1024).toFixed(1)} of ${formatMemory(config.memoryMb)}` : '—'
  return (
    <Panel
      title="Performance"
      action={
        health && (
          <span className="flex items-center gap-1.5 pr-1.5 text-sm">
            <span className={cn('size-1.5 rounded-full bg-current', health.tone)} aria-hidden="true" />
            <span className={health.tone}>{health.label}</span>
          </span>
        )
      }
    >
      <dl className="grid grid-cols-3 gap-6">
        <Graph label="Players" value={`${players.online.length} of ${players.max}`} values={samples.map((s) => s.players)} max={Math.max(4, players.max / 2)} tone="text-accent" />
        <Graph
          label="Processor"
          value={last ? `${Math.round(last.cpu)}%` : '—'}
          values={samples.map((s) => s.cpu)}
          max={100}
          tone={last && last.cpu > 300 ? 'text-warning' : 'text-accent'}
          tip="Share of one processor core. Over 100% means it’s using several."
        />
        <Graph
          label="Memory used"
          value={memory}
          values={samples.map((s) => s.memoryMb)}
          max={config.memoryMb * 1.3}
          tone="text-accent"
          tip="Java reserves memory up front, so this sits near the limit even when quiet."
        />
      </dl>
    </Panel>
  )
}

function Graph({ label, value, values, max, tone, tip }: { label: string; value: string; values: number[]; max: number; tone: string; tip?: string }) {
  const stat = (
    <div className="min-w-0">
      <dt className="text-sm text-fg-3">{label}</dt>
      <dd className="mt-0.5 truncate text-lg font-medium tabular-nums tracking-tight">{value}</dd>
      <Sparkline values={values} max={max} height={32} className={cn('mt-2', tone)} label={`${label} over the last few minutes`} />
    </div>
  )
  return tip ? <Tip content={tip}>{stat}</Tip> : stat
}

// ----------------------------------------------------------------- console

function ConsolePanel({ server, facts, onNavigate }: { server: ServerSummary; facts: Parameters<typeof CommandBox>[0]['facts']; onNavigate: (s: SectionId) => void }) {
  const id = server.config.id
  const { busy, run } = useAction()
  const quick = (key: string, action: QuickAction, done?: string) => run(key, () => window.api.quickAction(id, action), done)
  return (
    <Panel
      title="Console"
      action={
        <Button variant="ghost" size="sm" onClick={() => onNavigate('console')}>
          Open console
        </Button>
      }
    >
      <CommandBox server={server} facts={facts} />
      <Locked need="moderator">
      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        <Button size="sm" onClick={() => quick('save', { type: 'save' }, 'World saved')} disabled={busy === 'save'} tip="Write the world to disk now">
          {busy === 'save' ? <Loader2 className="animate-spin" /> : <Save />}
          Save world
        </Button>
        <Button size="sm" onClick={() => run('backup', () => window.api.createBackup(id), 'Backup saved')} disabled={busy === 'backup'} tip="Players can keep playing">
          {busy === 'backup' ? <Loader2 className="animate-spin" /> : <Archive />}
          Back up now
        </Button>
        <Button size="sm" variant="ghost" onClick={() => quick('day', { type: 'time', value: 'day' })} tip="Set the time to morning">
          <Sun />
          Day
        </Button>
        <Button size="sm" variant="ghost" onClick={() => quick('weather', { type: 'weather', value: 'clear' })} tip="Stop rain and storms">
          <CloudSun />
          Clear weather
        </Button>
      </div>
      </Locked>
    </Panel>
  )
}

// ----------------------------------------------------------------- players

function OnlinePlayers({ server, onNavigate }: { server: ServerSummary; onNavigate: (s: SectionId) => void }) {
  const online = server.players.online
  const id = server.config.id
  const running = server.state.status === 'running'
  const act = (type: 'op' | 'kick' | 'ban', name: string) => window.api.playerAction(id, { type, name }).catch((err) => toast.error(errorMessage(err)))
  return (
    <Panel
      title="Online"
      meta={running ? `${online.length} of ${server.players.max}` : undefined}
      action={
        <Button variant="ghost" size="sm" onClick={() => onNavigate('players')}>
          All players
        </Button>
      }
      flush
    >
      {online.length === 0 ? (
        <p className="px-4 pb-4 text-sm text-fg-3">{running ? 'No one is playing right now.' : 'Players show up here while the server runs.'}</p>
      ) : (
        <ul className="flex flex-col px-1.5 pb-1.5">
          {online.map((name) => (
            <li
              key={name}
              className="flex h-9 items-center gap-2.5 rounded-[8px] px-2.5 hover:bg-hover"
              onContextMenu={(e) => {
                e.preventDefault()
                contextMenu(e, [
                  { label: 'Make operator', run: () => act('op', name) },
                  { label: 'Kick', run: () => act('kick', name) },
                  { label: 'Ban', run: () => act('ban', name) },
                  'separator',
                  { label: 'Copy name', run: () => window.api.copyText(name) }
                ])
              }}
            >
              <PlayerAvatar name={name} size={24} />
              <span className="selectable truncate">{name}</span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  )
}

// ---------------------------------------------------------------- activity

const ACTIVITY_ICON: Record<ActivityKind, ReactNode> = {
  join: <LogIn className="text-success" />,
  leave: <LogOut />,
  chat: <MessageSquare />,
  death: <Skull />,
  advancement: <Trophy className="text-warning" />,
  server: <Server />,
  problem: <AlertTriangle className="text-warning" />,
  remote: <Laptop className="text-info" />
}

function ActivityFeed({ server, onNavigate }: { server: ServerSummary; onNavigate: (s: SectionId) => void }) {
  const items = useLog(server.config.id)
    .map(activityOf)
    .filter((a): a is Activity => a !== null)
    .slice(-8)
    .reverse()
  return (
    <Panel
      title="Activity"
      action={
        <Button variant="ghost" size="sm" onClick={() => onNavigate('console')}>
          Full log
        </Button>
      }
    >
      {items.length === 0 ? (
        <p className="text-sm text-fg-3">Joins, chat, deaths and advancements show up here.</p>
      ) : (
        <ul className="flex flex-col">
          {items.map((a) => (
            <li key={a.n} className="flex h-7 items-center gap-2.5 text-base">
              <span className="text-fg-3 [&_svg]:size-3.5">{ACTIVITY_ICON[a.kind]}</span>
              <span className={cn('min-w-0 flex-1 truncate', a.kind === 'chat' ? 'text-fg-2' : 'text-fg')}>
                {a.kind === 'chat' ? (
                  <>
                    <span className="text-fg">{a.player}</span> {a.text}
                  </>
                ) : (
                  a.text
                )}
              </span>
              <span className="shrink-0 text-sm tabular-nums text-fg-3">{new Date(a.time).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}</span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  )
}
