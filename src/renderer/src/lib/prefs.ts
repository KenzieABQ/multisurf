import { useSyncExternalStore } from 'react'

// Behaviour preferences for this window, kept in its storage like Appearance.

export interface Prefs {
  /** Which half the app opens to. "last" remembers. */
  startIn: 'last' | 'play' | 'servers'
  /** What the Multisurf window does once Minecraft opens. */
  onGameStart: 'stay' | 'minimize' | 'hide'
  /** Bring the window back when the game closes (after minimize or hide). */
  restoreOnGameExit: boolean
  /** Switch to the game console when Minecraft starts. */
  consoleOnGameStart: boolean
  /** Ask before stopping a server that has players online. */
  confirmStopWithPlayers: boolean
  /** Look for a new Multisurf at launch and every few hours, and say when there is one. */
  autoUpdate: boolean
}

export const DEFAULT_PREFS: Prefs = {
  startIn: 'last',
  onGameStart: 'stay',
  restoreOnGameExit: true,
  consoleOnGameStart: false,
  confirmStopWithPlayers: true,
  autoUpdate: true
}
const KEY = 'prefs'

function load(): Prefs {
  try {
    return { ...DEFAULT_PREFS, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') }
  } catch {
    return { ...DEFAULT_PREFS }
  }
}

let current = load()
const listeners = new Set<() => void>()

export const getPrefs = () => current

export function setPrefs(patch: Partial<Prefs>): void {
  current = { ...current, ...patch }
  try {
    localStorage.setItem(KEY, JSON.stringify(current))
  } catch {
    // Storage unavailable: keep it for this session.
  }
  listeners.forEach((l) => l())
}

export function usePrefs(): Prefs {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => current
  )
}
