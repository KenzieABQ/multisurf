import { createContext, useContext } from 'react'
import type { Launcher } from './useLauncher'

/** The launcher's state, for server screens that hand off to the game (Play on this server). */
export const LauncherContext = createContext<Launcher | null>(null)

export function useLauncherContext(): Launcher {
  const l = useContext(LauncherContext)
  if (!l) throw new Error('LauncherContext is missing')
  return l
}

/** Lets server screens switch the app to a Play-side page, e.g. the game console. */
export const NavigateContext = createContext<(target: { mode: 'play' | 'servers'; view?: string }) => void>(() => {})
