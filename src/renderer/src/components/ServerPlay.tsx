import { useSyncExternalStore } from 'react'
import { Gamepad2, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import type { ServerSummary } from '@shared/types'
import { useLauncherContext } from '@/lib/launcher-context'
import { joinHost } from '@/lib/remote'
import { cn, errorMessage } from '@/lib/utils'
import { gameStatus } from './LaunchControls'
import { Button } from './ui/button'
import { useNewLook } from '@/lib/appearance'

// Where the launcher and the servers meet: open the game straight into one of your
// servers, starting the server first if it isn't running.

/** Why the game can't join this server from here, or null if it can. */
export function joinBlocker(s: ServerSummary): string | null {
  if (s.config.kind === 'forge' || s.config.kind === 'neoforge') {
    return 'Forge and NeoForge servers need the same mods in the game, and Multisurf opens vanilla Minecraft.'
  }
  if (!s.config.installed || s.state.status === 'installing') return 'The server is still being set up.'
  return null
}

// One join at a time, shared by every screen that shows the button.
let joining: string | null = null
const listeners = new Set<() => void>()
const setJoining = (id: string | null) => {
  joining = id
  listeners.forEach((l) => l())
}
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}

function waitUntilRunning(id: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      stop()
      reject(new Error('The server is taking too long to start. Its console shows why.'))
    }, 10 * 60_000)
    const stop = window.api.onServerUpdate((s) => {
      if (s.config.id !== id) return
      if (s.state.status === 'running') {
        clearTimeout(timer)
        stop()
        resolve()
      } else if (s.state.status === 'crashed' || s.state.problem) {
        clearTimeout(timer)
        stop()
        reject(new Error(s.state.problem?.title ?? 'The server stopped before it was ready.'))
      }
    })
  })
}

export function useJoinServer() {
  const launcher = useLauncherContext()
  const current = useSyncExternalStore(subscribe, () => joining)

  const join = async (server: ServerSummary) => {
    if (!launcher.activeProfile) return void toast.error('Add an offline account first, under Play › Accounts.')
    if (gameStatus(launcher) !== 'ready') return void toast.error('Minecraft is already open.')
    const blocker = joinBlocker(server)
    if (blocker) return void toast.error(blocker)
    const { id, name, version, port } = server.config
    setJoining(id)
    try {
      if (server.state.status !== 'running') {
        const ready = waitUntilRunning(id)
        if (server.state.status === 'stopped' || server.state.status === 'crashed') await window.api.startServer(id)
        toast(`Starting ${name}. Minecraft opens when it’s ready.`)
        await ready
      }
      // Another Mac's server is reached at that Mac's address.
      await launcher.launch(version, `${joinHost()}:${port}`)
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setJoining(null)
    }
  }

  return { join, joining: current }
}

/** "Play" on a running server, "Start and play" on a stopped one. */
export function PlayOnServerButton({ server, className, size }: { server: ServerSummary; className?: string; size?: 'sm' | 'md' }) {
  const launcher = useLauncherContext()
  const { join, joining } = useJoinServer()
  const running = server.state.status === 'running'
  const busy = joining === server.config.id
  const blocker = joinBlocker(server)
  const gameOpen = gameStatus(launcher) !== 'ready'
  // In a list (small), the new look keeps it quiet so the page's own Play stays the one filled button.
  const newLook = useNewLook()
  const filled = running && !(newLook && size === 'sm')
  const tip =
    blocker ??
    (gameOpen
      ? 'Minecraft is already open'
      : running
        ? `Open Minecraft ${server.config.version} and join`
        : `Start the server, then open Minecraft ${server.config.version} and join`)

  return (
    <Button
      variant={filled ? 'primary' : 'secondary'}
      size={size === 'sm' ? 'sm' : 'md'}
      className={cn(size !== 'sm' && 'h-9 px-4', className)}
      disabled={!!blocker || gameOpen || (joining !== null && !busy) || busy}
      onClick={() => join(server)}
      tip={tip}
    >
      {busy ? <Loader2 className="animate-spin" /> : <Gamepad2 />}
      {busy ? (running ? 'Opening Minecraft' : 'Waiting for server') : running ? 'Play' : 'Start and play'}
    </Button>
  )
}
