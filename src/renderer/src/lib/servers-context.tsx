import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import type { ServerSummary } from '@shared/types'
import { isTauri } from './api'
import { onRemoteEvent } from './engine-bridge'
import { useTarget, useTargetMac } from './remote'
import { errorMessage } from './utils'

interface ServersState {
  servers: ServerSummary[]
  /** False until the engine has answered. Stays false while the engine is not needed. */
  loaded: boolean
  upsert: (server: ServerSummary) => void
}

const ServersContext = createContext<ServersState>({ servers: [], loaded: false, upsert: () => {} })
export const useServersContext = () => useContext(ServersContext)

const upsertInto = (list: ServerSummary[], next: ServerSummary) =>
  list.some((s) => s.config.id === next.config.id) ? list.map((s) => (s.config.id === next.config.id ? next : s)) : [...list, next]

/**
 * Multisurf's useServers, started only once servers are wanted: when the Servers side
 * opens, or at launch if any server exists. Until then the engine isn't started at all.
 * With another Mac selected (lib/remote.ts) these are its servers, reloaded whenever
 * the connection comes back or this Mac's access there changes.
 */
export function ServersProvider({ active, children }: { active: boolean; children: ReactNode }) {
  const [servers, setServers] = useState<ServerSummary[]>([])
  const [loaded, setLoaded] = useState(false)
  const upsert = useCallback((next: ServerSummary) => setServers((list) => upsertInto(list, next)), [])
  const target = useTarget()
  const mac = useTargetMac()
  const online = !target || mac?.state === 'online'

  useEffect(() => {
    setServers([])
    setLoaded(false)
  }, [target])

  useEffect(() => {
    if (!active && !target) return
    let alive = true
    const load = () => {
      if (target && !online) return void setLoaded(true)
      window.api
        .listServers()
        .then((list) => {
          if (!alive) return
          setServers(list)
          setLoaded(true)
        })
        .catch((err) => {
          if (!alive) return
          if (!target) toast.error(errorMessage(err))
          setLoaded(true)
        })
    }
    load()
    const offUpdate = window.api.onServerUpdate((next) => setServers((list) => upsertInto(list, next)))
    const offRemoved = window.api.onServerRemoved((id) => setServers((list) => list.filter((s) => s.config.id !== id)))
    const offRemote = isTauri ? [onRemoteEvent('remote:connected', load), onRemoteEvent('remote:access', load)] : []
    return () => {
      alive = false
      offUpdate()
      offRemoved()
      offRemote.forEach((off) => off())
    }
  }, [active, target, online])

  return <ServersContext.Provider value={{ servers, loaded, upsert }}>{children}</ServersContext.Provider>
}
