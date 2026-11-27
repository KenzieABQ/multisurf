import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app, screen, type BrowserWindow, type Rectangle } from 'electron'

// Mac apps reopen where you left them.

const file = () => join(app.getPath('userData'), 'window.json')

export function loadBounds(defaults: { width: number; height: number }): Partial<Rectangle> {
  try {
    const saved = JSON.parse(readFileSync(file(), 'utf8')) as Rectangle
    const area = screen.getDisplayMatching(saved).workArea
    const visible =
      saved.x < area.x + area.width - 100 && saved.x + saved.width > area.x + 100 && saved.y >= area.y - 20 && saved.y < area.y + area.height - 100
    if (visible && saved.width >= 900 && saved.height >= 600) return saved
  } catch {
    // First launch, or the file is unreadable.
  }
  return defaults
}

export function rememberBounds(win: BrowserWindow): void {
  let timer: NodeJS.Timeout | undefined
  const save = () => {
    clearTimeout(timer)
    timer = setTimeout(() => {
      if (win.isDestroyed() || win.isFullScreen() || win.isMinimized()) return
      try {
        writeFileSync(file(), JSON.stringify(win.getNormalBounds()))
      } catch {
        // Not worth interrupting anyone over.
      }
    }, 400)
  }
  win.on('resize', save)
  win.on('move', save)
}
