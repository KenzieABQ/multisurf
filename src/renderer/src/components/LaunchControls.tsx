import { Loader2, Play, Square } from 'lucide-react'
import type { Launcher } from '@/lib/useLauncher'
import { Button } from './ui/button'
import type { GameStatus } from './version-icons'

export function gameStatus(l: Launcher): GameStatus {
  if (l.game.running) return 'running'
  if (l.game.launching || l.status) return 'launching'
  return 'ready'
}

/** The one main action, in every page's title bar, changing with the game's state (Multisurf's ServerControls). */
export function LaunchControls({ launcher }: { launcher: Launcher }) {
  const status = gameStatus(launcher)
  const version = launcher.selectedInstance?.name ?? launcher.selectedVersion

  if (status === 'launching') {
    return (
      <span className="flex items-center gap-2 px-2 text-sm text-fg-2">
        <Loader2 className="size-3.5 animate-spin" />
        {launcher.status?.message ?? 'Launching'}
      </span>
    )
  }
  if (status === 'running') {
    return (
      <Button onClick={launcher.stop} tip="Quit Minecraft" shortcut="⌘.">
        <Square className="size-3! fill-current" />
        Stop
      </Button>
    )
  }
  return (
    <Button
      variant="primary"
      onClick={() => void launcher.play()}
      disabled={!version || !launcher.activeProfile}
      tip={version ? `Play ${version}` : 'Choose a version'}
      shortcut="⌘R"
    >
      <Play className="fill-current" />
      Play
    </Button>
  )
}

/** Play and Stop side by side, for the Play page header (Multisurf's PowerControls). */
export function PowerControls({ launcher }: { launcher: Launcher }) {
  const status = gameStatus(launcher)
  const version = launcher.selectedInstance?.name ?? launcher.selectedVersion
  return (
    <div className="flex items-center gap-2">
      <Button
        variant={status === 'ready' ? 'primary' : 'secondary'}
        className="h-9 px-4"
        disabled={status !== 'ready' || !version || !launcher.activeProfile}
        onClick={() => void launcher.play()}
        tip={launcher.activeProfile ? `Play ${version ?? ''}` : 'Add an account first'}
        shortcut="⌘R"
      >
        {status === 'launching' ? <Loader2 className="animate-spin" /> : <Play className="fill-current" />}
        {status === 'launching' ? 'Launching' : 'Play'}
      </Button>
      <Button className="h-9 px-4" disabled={status !== 'running'} onClick={launcher.stop} tip="Quit Minecraft" shortcut="⌘.">
        <Square className="size-3! fill-current" />
        Stop
      </Button>
    </div>
  )
}
