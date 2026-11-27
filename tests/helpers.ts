import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { DataTopic, ServerStatus, ServerSummary } from '@shared/types'
import { JavaManager } from '../src/main/java'
import { ServerManager } from '../src/main/server-manager'

export const MIN = 60_000

/** Java is shared between runs under SMOKE_ROOT so it downloads once. */
export function makeManager(smokeRoot: string, dir: string): ServerManager {
  return new ServerManager({
    root: dir,
    java: new JavaManager(join(smokeRoot, 'java'), join(smokeRoot, 'downloads')),
    maxMemoryMb: 4096,
    trash: (path) => rm(path, { recursive: true, force: true }),
    // Stay clear of ports real servers on this Mac use.
    firstPort: 25700
  })
}

export function waitFor(manager: ServerManager, id: string, test: (s: ServerSummary) => boolean, ms: number): Promise<ServerSummary> {
  const now = manager.list().find((s) => s.config.id === id)
  if (now && test(now)) return Promise.resolve(now)
  const failure = (why: string) => {
    const state = manager.list().find((s) => s.config.id === id)?.state
    const tail = manager.getLog(id).slice(-25).map((l) => `  ${l.text}`).join('\n')
    return new Error(`${why}. Last state: ${JSON.stringify(state)}\nLast console lines:\n${tail}`)
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      manager.off('update', onUpdate)
      reject(failure('Timed out'))
    }, ms)
    const onUpdate = (s: ServerSummary) => {
      if (s.config.id !== id) return
      if (test(s)) {
        clearTimeout(timer)
        manager.off('update', onUpdate)
        resolve(s)
      } else if (s.state.status === 'crashed') {
        // Waiting longer can't help once the server has crashed.
        clearTimeout(timer)
        manager.off('update', onUpdate)
        reject(failure('The server crashed'))
      }
    }
    manager.on('update', onUpdate)
  })
}

export function waitForData(manager: ServerManager, id: string, topic: DataTopic, ms: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`No ${topic} change`)), ms)
    const on = (sid: string, t: DataTopic) => {
      if (sid !== id || t !== topic) return
      clearTimeout(timer)
      manager.off('data', on)
      resolve()
    }
    manager.on('data', on)
  })
}

export const is = (status: ServerStatus) => (s: ServerSummary) => s.state.status === status
