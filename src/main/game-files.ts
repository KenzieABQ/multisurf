import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { FileRoots } from './file-manager'
import { exists } from './files'

// Folders on the Play side that the Files page can browse. The launcher (src-tauri)
// owns them and keeps them under `<app data>/launcher`:
//   "game:default"        the game folder plain versions play in (Settings can move it)
//   "game:instance:<id>"  one Library instance's own game folder

const INSTANCE = /^game:instance:([A-Za-z0-9-]{1,80})$/

export function isGameScope(scope: unknown): scope is string {
  return typeof scope === 'string' && (scope === 'game:default' || INSTANCE.test(scope))
}

export function gameRoots(dataRoot: string): FileRoots {
  const launcher = join(dataRoot, 'launcher')
  return {
    async rootOf(scope) {
      if (scope === 'game:default') {
        try {
          const settings = JSON.parse(await readFile(join(launcher, 'settings.json'), 'utf8')) as { gameDir?: string | null }
          const custom = settings.gameDir?.trim()
          if (custom) return custom.startsWith('~/') ? join(homedir(), custom.slice(2)) : custom
        } catch {
          // No settings yet: the default folder.
        }
        return join(launcher, 'minecraft')
      }
      const id = INSTANCE.exec(scope)?.[1]
      if (!id || !(await exists(join(launcher, 'instances', id, 'instance.json')))) throw new Error('That instance no longer exists.')
      return join(launcher, 'instances', id, 'minecraft')
    }
  }
}
