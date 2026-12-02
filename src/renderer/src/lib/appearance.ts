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
  /** Color of buttons, switches and selection. */
  accent: AccentId
  corners: 'square' | 'default' | 'round'
  font: 'inter' | 'system'
  consoleFont: 'jetbrains' | 'sf-mono' | 'menlo'
}

export type AccentId = 'blue' | 'purple' | 'pink' | 'red' | 'orange' | 'yellow' | 'green' | 'graphite'

/** Accents in dark and light, close to the macOS ones. */
export const ACCENTS: Record<AccentId, { label: string; dark: string; light: string }> = {
  blue: { label: 'Blue', dark: '#3b7cf6', light: '#2563eb' },
  purple: { label: 'Purple', dark: '#a463f2', light: '#8b3fe0' },
  pink: { label: 'Pink', dark: '#f74f9e', light: '#e0347f' },
  red: { label: 'Red', dark: '#ff5257', light: '#e5373c' },
  orange: { label: 'Orange', dark: '#f7821b', light: '#e06c00' },
  yellow: { label: 'Yellow', dark: '#ffc600', light: '#c79400' },
  green: { label: 'Green', dark: '#62ba46', light: '#3f9a29' },
  graphite: { label: 'Graphite', dark: '#8c8c8c', light: '#6e6e73' }
}

const CORNERS = { square: [4, 6], default: [8, 12], round: [12, 16] } as const
const FONTS = { inter: "'Inter Variable', ui-sans-serif, system-ui, sans-serif", system: "-apple-system, BlinkMacSystemFont, 'SF Pro Text', system-ui, sans-serif" }
const MONO = {
  jetbrains: "'JetBrains Mono', ui-monospace, Menlo, monospace",
  'sf-mono': "ui-monospace, 'SF Mono', Menlo, monospace",
  menlo: 'Menlo, Monaco, monospace'
}

export const DEFAULTS: Appearance = {
  theme: 'dark',
  zoom: 1,
  contrast: 'normal',
  reduceMotion: false,
  sidebarArt: true,
  consoleColors: true,
  consoleSize: 13,
  accent: 'blue',
  corners: 'default',
  font: 'inter',
  consoleFont: 'jetbrains'
}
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
  // macOS draws the traffic lights at a fixed spot in the window, unaffected by the
  // interface size. Zoom scales every CSS pixel, so the title bar is sized in
  // un-zoomed pixels to keep the buttons centred in it and clear of the content.
  const zoom = Math.min(1.3, Math.max(0.8, current.zoom || 1))
  // Inline values beat the theme's stylesheet, so these follow light and dark too.
  const accent = ACCENTS[current.accent] ?? ACCENTS.blue
  const accentColor = root.dataset.theme === 'light' ? accent.light : accent.dark
  root.style.setProperty('--color-accent', accentColor)
  root.style.setProperty('--color-accent-strong', `color-mix(in srgb, ${accentColor} 86%, black)`)
  const [control, menu] = CORNERS[current.corners] ?? CORNERS.default
  root.style.setProperty('--radius-control', `${control}px`)
  root.style.setProperty('--radius-menu', `${menu}px`)
  root.style.setProperty('--font-sans', FONTS[current.font] ?? FONTS.inter)
  root.style.setProperty('--font-mono', MONO[current.consoleFont] ?? MONO.jetbrains)
  root.style.setProperty('--titlebar-h', `${52 / zoom}px`)
  // The buttons end about 74pt in; leave a clear gap before the sidebar button.
  root.style.setProperty('--traffic-w', `${100 / zoom}px`)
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
