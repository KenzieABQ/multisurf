import { useCallback, useEffect, useSyncExternalStore } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { toast } from 'sonner'
import { isTauri } from './api'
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
  void listen<UpdateInfo>('update-available', (e) => set({ available: e.payload, upToDate: false }))
  void listen<{ received: number; total: number | null }>('update-progress', (e) => set({ received: e.payload.received, total: e.payload.total }))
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

  /** Downloads and installs; the app then restarts into the new version. */
  const install = useCallback(async () => {
    set({ installing: true, received: 0, total: null })
    try {
      await invoke('install_update')
    } catch (e) {
      toast.error(errorMessage(e))
      set({ installing: false })
    }
  }, [])

  return { ...s, check, install }
}
