import { useCallback, useEffect, useRef, useState, type DragEvent } from 'react'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import { toast } from 'sonner'
import type { DataTopic, LogLine, ServerSummary, SystemInfo } from '@shared/types'
import { errorMessage } from './utils'

const LOG_LIMIT = 1000

function upsertInto(list: ServerSummary[], next: ServerSummary): ServerSummary[] {
  const i = list.findIndex((s) => s.config.id === next.config.id)
  if (i === -1) return [...list, next]
  const copy = list.slice()
  copy[i] = next
  return copy
}

/** All servers, kept current by events from the main process. */
export function useServers() {
  const [servers, setServers] = useState<ServerSummary[]>([])
  const [loaded, setLoaded] = useState(false)
  const upsert = useCallback((next: ServerSummary) => setServers((list) => upsertInto(list, next)), [])

  useEffect(() => {
    let alive = true
    void window.api.listServers().then((list) => {
      if (!alive) return
      setServers(list)
      setLoaded(true)
    })
    const offUpdate = window.api.onServerUpdate((next) => setServers((list) => upsertInto(list, next)))
    const offRemoved = window.api.onServerRemoved((id) => setServers((list) => list.filter((s) => s.config.id !== id)))
    return () => {
      alive = false
      offUpdate()
      offRemoved()
    }
  }, [])

  return { servers, loaded, upsert }
}

/** The console history for one server, followed live. */
export function useLog(id: string): LogLine[] {
  const [lines, setLines] = useState<LogLine[]>([])

  useEffect(() => {
    let alive = true
    let buffered: LogLine[] = []
    let ready = false
    setLines([])
    // Subscribe first so nothing printed during the initial fetch is lost.
    const off = window.api.onLog((serverId, incoming) => {
      if (serverId !== id) return
      if (!ready) buffered.push(...incoming)
      else setLines((prev) => trim([...prev, ...incoming]))
    })
    void window.api.getLog(id).then((history) => {
      if (!alive) return
      const lastN = history.at(-1)?.n ?? 0
      ready = true
      setLines(trim([...history, ...buffered.filter((l) => l.n > lastN)]))
      buffered = []
    })
    return () => {
      alive = false
      off()
    }
  }, [id])

  return lines
}

function trim(lines: LogLine[]): LogLine[] {
  return lines.length > LOG_LIMIT ? lines.slice(-LOG_LIMIT) : lines
}

/**
 * Loads page data and keeps it fresh: when the main process says it changed,
 * when the window comes back to the front, and when `deps` change.
 */
export function useData<T>(id: string, topic: DataTopic | null, load: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const loadRef = useRef(load)
  loadRef.current = load

  const reload = useCallback(() => {
    loadRef
      .current()
      .then((value) => {
        setData(value)
        setError(null)
      })
      .catch((err) => setError(errorMessage(err)))
  }, [])

  useEffect(() => {
    setData(null)
    reload()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, ...deps])

  useEffect(() => {
    const offData = window.api.onDataChanged((sid, t) => {
      if (sid === id && (topic === null || t === topic)) reload()
    })
    window.addEventListener('focus', reload)
    return () => {
      offData()
      window.removeEventListener('focus', reload)
    }
  }, [id, topic, reload])

  return { data, error, reload }
}

export function useSystemInfo(): SystemInfo | null {
  const [info, setInfo] = useState<SystemInfo | null>(null)
  useEffect(() => {
    void window.api.getSystemInfo().then(setInfo)
  }, [])
  return info
}

/** Re-renders every `ms`, for clocks like uptime. */
export function useNow(ms = 30_000): number {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms)
    return () => clearInterval(t)
  }, [ms])
  return now
}

/** Runs an action, tracks that it's busy, and shows any error as a toast. */
export function useAction() {
  const [busy, setBusy] = useState<string | null>(null)
  const run = useCallback(async (key: string, fn: () => Promise<unknown>, success?: string) => {
    setBusy(key)
    try {
      await fn()
      if (success) toast(success)
      return true
    } catch (err) {
      toast.error(errorMessage(err))
      return false
    } finally {
      setBusy(null)
    }
  }, [])
  return { busy, run }
}

/** Accepts files dragged from Finder onto an area. */
export function useFileDrop(onPaths: (paths: string[]) => void, enabled = true) {
  const [over, setOver] = useState(false)
  const depth = useRef(0)

  // in Tauri, files dropped on the window arrive as native drag-and-drop events
  // that carry their paths (DOM drop events don't). The page using this hook takes them.
  const latest = useRef(onPaths)
  latest.current = onPaths
  useEffect(() => {
    if (!enabled || !('__TAURI_INTERNALS__' in window)) return
    let unlisten: (() => void) | undefined
    let alive = true
    void getCurrentWebview()
        .onDragDropEvent((e) => {
          const p = e.payload
          if (p.type === 'enter' || p.type === 'over') setOver(true)
          else if (p.type === 'leave') setOver(false)
          else if (p.type === 'drop') {
            setOver(false)
            if (p.paths.length) latest.current(p.paths)
          }
        })
        .then((un) => (alive ? (unlisten = un) : un()))
    return () => {
      alive = false
      unlisten?.()
      setOver(false)
    }
  }, [enabled])
  const hasFiles = (e: DragEvent) => e.dataTransfer.types.includes('Files')

  return {
    over: enabled && over,
    handlers: {
      onDragEnter: (e: DragEvent) => {
        if (!enabled || !hasFiles(e)) return
        e.preventDefault()
        depth.current++
        setOver(true)
      },
      onDragOver: (e: DragEvent) => {
        if (!enabled || !hasFiles(e)) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'copy'
      },
      onDragLeave: () => {
        if (!enabled) return
        depth.current = Math.max(0, depth.current - 1)
        if (depth.current === 0) setOver(false)
      },
      onDrop: (e: DragEvent) => {
        if (!enabled) return
        e.preventDefault()
        depth.current = 0
        setOver(false)
        const paths = [...e.dataTransfer.files].map((f) => window.api.pathForFile(f)).filter(Boolean)
        if (paths.length) onPaths(paths)
      }
    }
  }
}


/** Resource samples for a running server, followed live. */
export function useStats(id: string, running: boolean): import('@shared/types').ResourceSample[] {
  const [samples, setSamples] = useState<import('@shared/types').ResourceSample[]>([])
  useEffect(() => {
    if (!running) return setSamples([])
    let alive = true
    void window.api.getStats(id).then((s) => alive && setSamples(s))
    const off = window.api.onStats((sid, sample) => {
      if (sid === id) setSamples((prev) => [...prev.slice(-199), sample])
    })
    return () => {
      alive = false
      off()
    }
  }, [id, running])
  return samples
}
