import { useSyncExternalStore } from 'react'

// How the app looks, kept in this window's storage and applied as attributes on
// <html>, which the theme's CSS reacts to.

export interface Appearance {
  theme: 'system' | 'light' | 'dark'
  /** Interface size, as a zoom factor. */
  zoom: number
  contrast: 'normal' | 'high'
  reduceMotion: boolean
  /** The landscape behind the top of the sidebar. */
  sidebarArt: boolean
  consoleColors: boolean
  consoleSize: number
}

const DEFAULTS: Appearance = { theme: 'dark', zoom: 1, contrast: 'normal', reduceMotion: false, sidebarArt: true, consoleColors: true, consoleSize: 13 }
const KEY = 'appearance'

let current: Appearance = load()
const listeners = new Set<() => void>()
const media = window.matchMedia('(prefers-color-scheme: dark)')

function load(): Appearance {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') }
  } catch {
    return { ...DEFAULTS }
  }
}

export function resolvedTheme(a: Appearance = current): 'light' | 'dark' {
  return a.theme === 'system' ? (media.matches ? 'dark' : 'light') : a.theme
}

function apply(): void {
  const root = document.documentElement
  root.dataset.theme = resolvedTheme()
  root.dataset.contrast = current.contrast
  root.dataset.motion = current.reduceMotion ? 'reduce' : 'full'
  root.style.setProperty('--console-size', `${current.consoleSize}px`)
  void window.api.applyAppearance?.({ theme: current.theme, zoom: current.zoom }).catch(() => {})
  listeners.forEach((l) => l())
}

export function setAppearance(patch: Partial<Appearance>): void {
  current = { ...current, ...patch }
  localStorage.setItem(KEY, JSON.stringify(current))
  apply()
}

export function useAppearance(): Appearance {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => current
  )
}

/** Call once at startup. Follows the system when the scheme is set to System. */
export function initAppearance(): void {
  media.addEventListener('change', () => current.theme === 'system' && apply())
  apply()
}
