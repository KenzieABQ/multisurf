// Remote control (src-tauri/src/remote): which Mac the Servers side shows, the Macs
// this one is paired with, what this Mac lets others do, and the current role.
// Outside Tauri (npm run ui) there are no other Macs and everything is local.

import { useEffect, useState, useSyncExternalStore } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { toast } from 'sonner'
import type { ServerSummary } from '@shared/types'
import { isTauri } from './api'

export type Role = 'viewer' | 'moderator' | 'admin'

export const ROLES: { value: Role; label: string; description: string }[] = [
  { value: 'viewer', label: 'Viewer', description: 'Sees servers, consoles, players and graphs. Changes nothing.' },
  { value: 'moderator', label: 'Moderator', description: 'Also starts and stops servers, runs console commands, manages players and makes backups.' },
  {
    value: 'admin',
    label: 'Admin',
    description: 'Also changes settings, files, mods, plugins, worlds and versions, and creates servers. Mods and plugins run on this Mac, so only give this to people you trust with it.'
  }
]
export const roleLabel = (r: Role | null | undefined) => ROLES.find((x) => x.value === r)?.label ?? 'No access'

/** A Mac this one controls. */
export interface RemoteMac {
  id: string
  name: string
  /** Short fingerprint to compare with the one the host shows. */
  fingerprint: string
  state: 'online' | 'connecting' | 'offline'
  error: string | null
  role: Role | null
  /** Null: every server. */
  servers: string[] | null
  /** Connected address, host:port. Null while offline or through the relay. */
  address: string | null
  /** Connected through Multisurf's relay. */
  relayed: boolean
  addresses: string[]
  manual: string | null
  version: string | null
}

/** A Mac that controls this one. */
export interface Device {
  id: string
  name: string
  role: Role
  servers: string[] | null
  pairedAt: number
  lastSeen: number
  online: boolean
}

export interface HostStatus {
  enabled: boolean
  listening: boolean
  port: number
  error: string | null
  name: string
  fingerprint: string | null
  addresses: string[]
  devices: Device[]
  invites: { id: string; role: Role; servers: string[] | null; expires: number }[]
  /** Whether paired Macs may come through Multisurf's relay. */
  relayOn: boolean
  relay: 'off' | 'connecting' | 'online' | 'offline'
  relayError: string | null
}

export interface InviteOut {
  id: string
  code: string
  expires: number
  addresses: string[]
}

// ---------------------------------------------------------------- the target

const TARGET_KEY = 'server-target'
let target: string | null = (() => {
  try {
    return isTauri ? localStorage.getItem(TARGET_KEY) : null
  } catch {
    return null
  }
})()
const targetListeners = new Set<() => void>()

/** The paired Mac whose servers show, or null for this Mac. */
export const getTarget = () => target

export function setTarget(next: string | null): void {
  if (next === target) return
  target = next
  try {
    if (next) localStorage.setItem(TARGET_KEY, next)
    else localStorage.removeItem(TARGET_KEY)
  } catch {
    // Remembering is a convenience.
  }
  targetListeners.forEach((l) => l())
}

export const useTarget = () =>
  useSyncExternalStore(
    (l) => {
      targetListeners.add(l)
      return () => targetListeners.delete(l)
    },
    () => target
  )

// ---------------------------------------------------------------- paired Macs

let macs: RemoteMac[] = []
const macListeners = new Set<() => void>()
let watching = false

function watchMacs(): void {
  if (watching || !isTauri) return
  watching = true
  const set = (list: RemoteMac[]) => {
    macs = list
    // A Mac that was forgotten can't stay selected.
    if (target && !list.some((m) => m.id === target)) setTarget(null)
    macListeners.forEach((l) => l())
  }
  void invoke<RemoteMac[]>('remote_hosts').then(set).catch(() => {})
  void listen<RemoteMac[]>('remote-hosts', (e) => set(e.payload))
  watchTransfers()
}

export function useRemoteMacs(): RemoteMac[] {
  watchMacs()
  return useSyncExternalStore(
    (l) => {
      macListeners.add(l)
      return () => macListeners.delete(l)
    },
    () => macs
  )
}

/** The selected paired Mac, or null on this Mac. */
export function useTargetMac(): RemoteMac | null {
  const t = useTarget()
  const list = useRemoteMacs()
  return t ? (list.find((m) => m.id === t) ?? null) : null
}

// ---------------------------------------------------------------- access

const RANK: Record<Role, number> = { viewer: 0, moderator: 1, admin: 2 }

export interface AccessInfo {
  /** Looking at another Mac's servers. */
  remote: boolean
  mac: RemoteMac | null
  role: Role | 'owner'
  /** Whether this role can do what needs `need`. */
  can: (need: Role) => boolean
  /** Creating servers needs Admin on every server. */
  canCreate: boolean
}

export function accessOf(mac: RemoteMac | null, remote: boolean): AccessInfo {
  if (!remote) return { remote: false, mac: null, role: 'owner', can: () => true, canCreate: true }
  const role = mac?.role ?? 'viewer'
  return {
    remote: true,
    mac,
    role,
    can: (need) => mac?.state === 'online' && RANK[role] >= RANK[need],
    canCreate: mac?.state === 'online' && role === 'admin' && mac.servers === null
  }
}

export function useAccess(): AccessInfo {
  const t = useTarget()
  const mac = useTargetMac()
  return accessOf(mac, t !== null)
}

export const NEEDS: Record<Role, string> = {
  viewer: '',
  moderator: 'Needs Moderator access on this Mac',
  admin: 'Needs Admin access on this Mac'
}

/** Where friends on this side reach a server: localhost here, the host's address remotely. */
export function joinHost(): string {
  const mac = target ? macs.find((m) => m.id === target) : null
  const address = mac?.address ?? mac?.manual ?? mac?.addresses[0]
  if (!address) return 'localhost'
  return address.replace(/:\d+$/, '')
}

// ---------------------------------------------------------------- this Mac as host

export function useHostStatus(): { status: HostStatus | null; reload: () => void } {
  const [status, setStatus] = useState<HostStatus | null>(null)
  const [tick, setTick] = useState(0)
  useEffect(() => {
    if (!isTauri) return
    let alive = true
    void invoke<HostStatus>('remote_host_status').then((s) => alive && setStatus(s))
    const un = listen('remote-host', () => void invoke<HostStatus>('remote_host_status').then((s) => alive && setStatus(s)))
    return () => {
      alive = false
      void un.then((f) => f())
    }
  }, [tick])
  return { status, reload: () => setTick((t) => t + 1) }
}

/** This Mac's own servers, whichever Mac the Servers side shows. */
export async function localServers(): Promise<ServerSummary[]> {
  if (!isTauri) return window.api.listServers()
  return invoke<ServerSummary[]>('engine_call', { method: 'servers:list', args: [], target: null })
}

export const remote = {
  enable: (on: boolean) => invoke<HostStatus>('remote_host_enable', { on }),
  setPort: (port: number) => invoke<HostStatus>('remote_host_port', { port }),
  setRelay: (on: boolean) => invoke<HostStatus>('remote_host_relay', { on }),
  invite: (role: Role, servers: string[] | null) => invoke<InviteOut>('remote_invite', { role, servers }),
  cancelInvite: (id: string) => invoke<void>('remote_invite_cancel', { id }),
  updateDevice: (id: string, role: Role, servers: string[] | null) => invoke<void>('remote_device_update', { id, role, servers }),
  revokeDevice: (id: string) => invoke<void>('remote_device_revoke', { id }),
  pair: (code: string) => invoke<RemoteMac>('remote_pair', { code }),
  forget: (id: string) => invoke<void>('remote_forget', { id }),
  setAddress: (id: string, address: string | null) => invoke<void>('remote_set_address', { id, address }),
  reconnect: (id: string) => invoke<void>('remote_reconnect', { id }),
  upload: (target: string, server: string, purpose: 'files' | 'addons' | 'world' | 'icon', paths: string[], dir?: string) =>
    invoke<number>('remote_upload', { target, server, purpose, dir: dir ?? null, paths }),
  download: (target: string, server: string, purpose: 'files' | 'world' | 'backup', options: Record<string, unknown> = {}) =>
    invoke<boolean>('remote_download', { target, server, purpose, options })
}

// ---------------------------------------------------------------- transfer progress

function watchTransfers(): void {
  void listen<{ id: string; label: string; done: number; total: number; finished: boolean }>('remote-transfer', (e) => {
    const { id, label, done, total, finished } = e.payload
    if (finished) return void toast.dismiss(`transfer-${id}`)
    const pct = total ? Math.floor((done / total) * 100) : 0
    toast.loading(`${label} · ${pct}%`, { id: `transfer-${id}`, duration: Infinity })
  })
}
