import { useEffect, useRef } from 'react'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { isTauri } from './api'
import { getPrefs } from './prefs'
import type { Launcher } from './useLauncher'

export { getPrefs }

/**
 * Applies Settings › Game › "When the game starts": minimise or hide this window once
 * Minecraft is running, and bring it back when the game closes.
 */
export function useGameWindowPrefs(launcher: Launcher, showConsole: () => void): void {
  const running = launcher.game.running
  const was = useRef(running)
  const tucked = useRef(false)
  const consoleRef = useRef(showConsole)
  consoleRef.current = showConsole

  useEffect(() => {
    if (running === was.current) return
    was.current = running
    const prefs = getPrefs()
    if (running) {
      if (prefs.consoleOnGameStart) consoleRef.current()
      if (!isTauri || prefs.onGameStart === 'stay') return
      const win = getCurrentWindow()
      tucked.current = true
      void (prefs.onGameStart === 'hide' ? win.hide() : win.minimize()).catch(() => (tucked.current = false))
    } else if (tucked.current) {
      tucked.current = false
      if (!prefs.restoreOnGameExit || !isTauri) return
      const win = getCurrentWindow()
      void win
        .show()
        .then(() => win.unminimize())
        .then(() => win.setFocus())
        .catch(() => {})
    }
  }, [running])
}
