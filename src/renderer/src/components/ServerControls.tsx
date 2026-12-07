import { Loader2, Play, RotateCw, Square, X } from 'lucide-react'
import type { ServerSummary } from '@shared/types'
import { confirmed } from '@/components/overlays'
import { Button } from '@/components/ui/button'
import { getPrefs } from '@/lib/prefs'
import { useAccess } from '@/lib/remote'
import { ViewOnly } from './Locked'
import { useAction } from '@/lib/hooks'
import { cn } from '@/lib/utils'

/** The one main action, in every page's title bar, changing with the server's state. */
export function ServerControls({ server }: { server: ServerSummary }) {
  const { config, state } = server
  const { busy, run } = useAction()
  const start = () => run('start', () => window.api.startServer(config.id))
  const stop = async () => {
    const online = server.players.online.length
    if (online && state.status === 'running' && getPrefs().confirmStopWithPlayers) {
      const ok = await confirmed({
        title: `Stop ${config.name}?`,
        detail: `${online === 1 ? `${server.players.online[0]} is` : `${online} players are`} playing. The world is saved before it stops.`,
        confirmLabel: 'Stop',
        destructive: true
      })
      if (!ok) return
    }
    run('stop', () => window.api.stopServer(config.id))
  }
  const restart = () => run('restart', () => window.api.restartServer(config.id))
  const moderator = useAccess().can('moderator')

  if (!moderator) return <ViewOnly />
  if (state.task) {
    return (
      <span className="flex items-center gap-2 px-2 text-sm text-fg-2">
        <Loader2 className="size-3.5 animate-spin" />
        {state.task}
      </span>
    )
  }

  switch (state.status) {
    case 'installing':
      return (
        <Button onClick={() => run('cancel', () => window.api.cancelInstall(config.id))} disabled={busy === 'cancel'} tip="Stop downloading and installing">
          <X />
          Stop setup
        </Button>
      )
    case 'stopped':
    case 'crashed':
      return (
        <Button
          variant={state.problem ? 'secondary' : 'primary'}
          onClick={start}
          disabled={busy === 'start'}
          tip="Start the server"
          shortcut="⌘R"
        >
          {busy === 'start' ? <Loader2 className="animate-spin" /> : <Play className="fill-current" />}
          Start
        </Button>
      )
    case 'starting':
      return (
        <Button onClick={stop} tip="Stop loading" shortcut="⌘.">
          <Square className="fill-current" />
          Stop
        </Button>
      )
    case 'running':
      return (
        <>
          <Button variant="ghost" size="icon" onClick={restart} disabled={busy !== null} tip="Restart" shortcut="⇧⌘R" aria-label="Restart">
            <RotateCw className={cn(busy === 'restart' && 'animate-spin')} />
          </Button>
          <Button onClick={stop} disabled={busy !== null} tip="Save the world and stop" shortcut="⌘.">
            <Square className="size-3! fill-current" />
            Stop
          </Button>
        </>
      )
    case 'stopping':
      return (
        <Button disabled>
          <Loader2 className="animate-spin" />
          Saving and stopping
        </Button>
      )
  }
}

/** Start, restart and stop side by side, for the Overview. Each is enabled when it applies. */
export function PowerControls({ server }: { server: ServerSummary }) {
  const { config, state } = server
  const { busy, run } = useAction()
  const moderator = useAccess().can('moderator')
  const status = state.status
  if (!moderator) return <ViewOnly />
  if (status === 'installing') {
    return (
      <Button className="h-9 px-4" onClick={() => run('cancel', () => window.api.cancelInstall(config.id))} disabled={busy === 'cancel'} tip="Stop downloading and installing">
        {busy === 'cancel' ? <Loader2 className="animate-spin" /> : <X />}
        Stop setup
      </Button>
    )
  }
  const canStart = status === 'stopped' || status === 'crashed'
  const running = status === 'running'
  const canStop = running || status === 'starting'
  const working = busy !== null || !!state.task

  return (
    <div className="flex items-center gap-2">
      {state.task && (
        <span className="mr-1 flex items-center gap-2 text-sm text-fg-2">
          <Loader2 className="size-3.5 animate-spin" />
          {state.task}
        </span>
      )}
      <Button
        variant={canStart ? 'primary' : 'secondary'}
        className="h-9 px-4"
        disabled={!canStart || working}
        onClick={() => run('start', () => window.api.startServer(config.id))}
        tip="Start the server"
        shortcut="⌘R"
      >
        {status === 'starting' || busy === 'start' ? <Loader2 className="animate-spin" /> : <Play className="fill-current" />}
        {status === 'starting' ? 'Starting' : 'Start'}
      </Button>
      <Button
        className="h-9 px-4"
        disabled={!running || working}
        onClick={() => run('restart', () => window.api.restartServer(config.id))}
        tip="Save, stop and start again"
        shortcut="⇧⌘R"
      >
        <RotateCw className={cn(busy === 'restart' && 'animate-spin')} />
        Restart
      </Button>
      <Button
        className="h-9 px-4"
        disabled={!canStop || (working && status !== 'starting')}
        onClick={() => void stop()}
        tip={status === 'starting' ? 'Stop loading' : 'Save the world and stop'}
        shortcut="⌘."
      >
        {status === 'stopping' ? <Loader2 className="animate-spin" /> : <Square className="size-3! fill-current" />}
        {status === 'stopping' ? 'Stopping' : 'Stop'}
      </Button>
    </div>
  )
}
