import type { ReactNode } from 'react'
import { Select } from '@/components/ui/select'
import type { Launcher } from '@/lib/useLauncher'
import { FileManager, type FileScope } from './servers/FilesPage'

/**
 * Files on the Play side: the same file manager servers have, for the game folder
 * plain versions play in, or any Library instance's own folder.
 */
export function GameFilesPage({
  launcher,
  scope,
  onScope,
  actions
}: {
  launcher: Launcher
  /** "game:default" or "game:instance:<id>". */
  scope: string
  onScope: (scope: string) => void
  actions?: ReactNode
}) {
  const instances = launcher.instances ?? []
  // An instance that was deleted falls back to the game folder.
  const current = scope.startsWith('game:instance:') && !instances.some((i) => `game:instance:${i.id}` === scope) ? 'game:default' : scope
  const name = current === 'game:default' ? 'the game folder' : instances.find((i) => `game:instance:${i.id}` === current)?.name ?? 'this instance'
  const fileScope: FileScope = { id: current, kind: 'game', rootLabel: name, status: launcher.game.running ? 'running' : 'stopped' }

  return (
    <FileManager
      key={current}
      scope={fileScope}
      controls={
        <>
          <Select
            aria-label="Folder"
            className="w-48"
            value={current}
            onValueChange={onScope}
            options={[{ value: 'game:default', label: 'Game folder' }, ...instances.map((i) => ({ value: `game:instance:${i.id}`, label: i.name }))]}
          />
          {actions}
        </>
      }
    />
  )
}
