import { useEffect, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { isTauri } from './api'

export interface EngineStatus {
  running: boolean
  hasServers: boolean
  dataDir: string
}

/**
 * Whether the server engine is running and whether any server exists, read without
 * starting the engine, so the Play side stays light for people without servers.
 */
export function useEngineStatus(): EngineStatus | null {
  const [status, setStatus] = useState<EngineStatus | null>(isTauri ? null : { running: true, hasServers: true, dataDir: '' })
  useEffect(() => {
    if (!isTauri) return
    const refresh = () => void invoke<EngineStatus>('engine_status').then(setStatus).catch(() => {})
    refresh()
    const subs = [
      listen<{ channel: string }>('engine-event', (e) => {
        if (e.payload.channel === 'servers:update' || e.payload.channel === 'servers:removed' || e.payload.channel === 'engine:ready') refresh()
      }),
      listen('engine-exit', refresh)
    ]
    return () => subs.forEach((p) => void p.then((un) => un()))
  }, [])
  return status
}
