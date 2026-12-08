import { createElement, useCallback, useEffect, useSyncExternalStore } from 'react'
import appIconUrl from '@/assets/app-icon.png'
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { toast } from 'sonner'
import { isTauri } from './api'
import { getPrefs } from './prefs'
import { errorMessage } from './utils'

export interface UpdateInfo {
  version: string
  current: string
  notes: string | null
  date: string | null
}

interface State {
  available: UpdateInfo | null
  installing: boolean
  received: number
  total: number | null
  checking: boolean
  /** Set after a check that found nothing, for "Multisurf is up to date". */
  upToDate: boolean
}

// One updater for the whole window: the sidebar and Settings › About share it.
let state: State = { available: null, installing: false, received: 0, total: null, checking: false, upToDate: false }
const listeners = new Set<() => void>()
const set = (patch: Partial<State>) => {
  state = { ...state, ...patch }
  listeners.forEach((l) => l())
}

let subscribed = false
function subscribe(): void {
  if (subscribed || !isTauri) return
  subscribed = true
  // Tell the app whether to look for updates by itself; Settings changes it.
  syncAutoUpdate(getPrefs().autoUpdate)
  void listen<UpdateInfo>('update-available', (e) => {
    const fresh = state.available?.version !== e.payload.version
    set({ available: e.payload, upToDate: false })
    if (fresh) announce(e.payload)
  })
  void listen<{ received: number; total: number | null }>('update-progress', (e) => set({ received: e.payload.received, total: e.payload.total }))
}

export function syncAutoUpdate(enabled: boolean): void {
  if (isTauri) void invoke('set_auto_update', { enabled }).catch(() => {})
}

// Settings › Updates shows the notes; opening it is wired up by the settings dialog.
let showNotes: () => void = () => {}
export function onShowReleaseNotes(open: () => void): void {
  showNotes = open
}

const appIcon = () => createElement('img', { src: appIconUrl, alt: '', width: 30, height: 30, style: { margin: -3, maxWidth: 'none' } })

/** A notification, like the rest: the new version, a way to read what changed, and Update. */
function announce(info: UpdateInfo): void {
  toast(`Multisurf ${info.version} is available`, {
    id: 'update',
    icon: appIcon(),
    description: `You have ${info.current}. It installs when you say so, then Multisurf restarts.`,
    duration: Infinity,
    action: { label: 'Update', onClick: () => void install() },
    cancel: { label: 'What’s new', onClick: () => showNotes() }
  })
}

// After restarting into a new version, say so once, with its notes a click away.
const SEEN_KEY = 'updated-to'
export function announceUpdated(version: string | undefined): void {
  if (!version) return
  let before: string | null = null
  try {
    before = localStorage.getItem(SEEN_KEY)
    localStorage.setItem(SEEN_KEY, version)
  } catch {
    return
  }
  if (!before || before === version) return
  toast(`Updated to Multisurf ${version}`, {
    id: 'updated',
    icon: appIcon(),
    description: 'See what changed in this version.',
    duration: 12_000,
    action: { label: 'What’s new', onClick: () => window.api.openExternal(`https://github.com/KenzieABQ/multisurf/releases/tag/v${version}`) }
  })
}

/** Downloads and installs; the app then restarts into the new version. */
async function install(): Promise<void> {
  set({ installing: true, received: 0, total: null })
  try {
    await invoke('install_update')
  } catch (e) {
    toast.error(errorMessage(e))
    set({ installing: false })
  }
}

export function useUpdates() {
  useEffect(subscribe, [])
  const s = useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => state
  )

  const check = useCallback(async () => {
    if (!isTauri) return
    set({ checking: true, upToDate: false })
    try {
      const info = await invoke<UpdateInfo | null>('check_update')
      set({ available: info, upToDate: !info })
    } catch (e) {
      toast.error(errorMessage(e))
    } finally {
      set({ checking: false })
    }
  }, [])

  return { ...s, check, install }
}
