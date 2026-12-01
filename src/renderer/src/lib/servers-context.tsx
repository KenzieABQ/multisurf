import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import type { ServerSummary } from '@shared/types'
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
 */
export function ServersProvider({ active, children }: { active: boolean; children: ReactNode }) {
  const [servers, setServers] = useState<ServerSummary[]>([])
  const [loaded, setLoaded] = useState(false)
  const upsert = useCallback((next: ServerSummary) => setServers((list) => upsertInto(list, next)), [])

  useEffect(() => {
    if (!active) return
    let alive = true
    window.api
      .listServers()
      .then((list) => {
        if (!alive) return
        setServers(list)
        setLoaded(true)
      })
      .catch((err) => {
        toast.error(errorMessage(err))
        setLoaded(true)
      })
    const offUpdate = window.api.onServerUpdate((next) => setServers((list) => upsertInto(list, next)))
    const offRemoved = window.api.onServerRemoved((id) => setServers((list) => list.filter((s) => s.config.id !== id)))
    return () => {
      alive = false
      offUpdate()
      offRemoved()
    }
  }, [active])

  return <ServersContext.Provider value={{ servers, loaded, upsert }}>{children}</ServersContext.Provider>
}
