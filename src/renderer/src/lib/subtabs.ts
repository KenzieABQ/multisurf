import { useSyncExternalStore } from 'react'

// The sections inside a page (Versions' Releases and Snapshots, a server's Settings
// sections…). They show as a tree under the page in the sidebar, so the page and the
// sidebar share the choice through this store instead of the page's own state.

export interface SubTab {
  value: string
  label: string
}

/** Sections of pages whose sections don't depend on data. Dynamic ones are built in the sidebar. */
export const SUB_TABS = {
  'play:discover': [
    { value: 'modpack', label: 'Modpacks' },
    { value: 'mod', label: 'Mods' },
    { value: 'resourcepack', label: 'Resource packs' },
    { value: 'shader', label: 'Shaders' }
  ],
  'play:versions': [
    { value: 'release', label: 'Releases' },
    { value: 'snapshot', label: 'Snapshots' },
    { value: 'old', label: 'Beta and Alpha' },
    { value: 'installed', label: 'Installed' }
  ],
  'play:console': [
    { value: 'all', label: 'All messages' },
    { value: 'game', label: 'Game only' },
    { value: 'problems', label: 'Warnings and errors' }
  ],
  'server:console': [
    { value: 'all', label: 'All messages' },
    { value: 'problems', label: 'Warnings and errors' }
  ],
  'server:addons': [
    { value: 'installed', label: 'Installed' },
    { value: 'browse', label: 'Browse Modrinth' }
  ],
  'server:settings': [
    { value: 'server', label: 'Server' },
    { value: 'rules', label: 'Game rules' },
    { value: 'startup', label: 'Startup' },
    { value: 'software', label: 'Manage' }
  ]
} satisfies Record<string, SubTab[]>

export type SubTabKey = keyof typeof SUB_TABS

const values = new Map<string, string>()
const listeners = new Set<() => void>()

export function getSubTab(key: string, fallback: string): string {
  return values.get(key) ?? fallback
}

export function setSubTab(key: string, value: string): void {
  if (values.get(key) === value) return
  values.set(key, value)
  listeners.forEach((l) => l())
}

const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}

/** A page's current section, defaulting to its first. */
export function useSubTab<T extends string>(key: SubTabKey): [T, (value: T) => void] {
  const fallback = SUB_TABS[key][0].value
  const value = useSyncExternalStore(subscribe, () => values.get(key) ?? fallback) as T
  return [value, (v: T) => setSubTab(key, v)]
}

/** Every section's current value, for the sidebar. */
export function useSubTabs(): (key: string, fallback: string) => string {
  useSyncExternalStore(subscribe, () => version())
  return getSubTab
}

let counter = 0
listeners.add(() => counter++)
const version = () => counter

/** Every section chosen so far, for back and forward. */
export function subTabSnapshot(): Record<string, string> {
  return Object.fromEntries(values)
}
