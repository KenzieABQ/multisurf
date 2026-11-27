import { mkdir, readdir, rename, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { BackupInfo, BackupReason, BackupSchedule, ServerSummary } from '@shared/types'
import { unzip, zipFolders } from './files'
import type { ServerManager } from './server-manager'
import { worldFolders } from './world'

const REASONS: BackupReason[] = ['manual', 'scheduled', 'before-import', 'before-reset', 'before-restore']
const FILE = /^(\d{8}-\d{6})--([a-z-]+)\.zip$/
const HOURS = [0, 1, 6, 12, 24]

/**
 * World backups as zip files in `<root>/backups/<server id>`. A running server keeps
 * playing: saving pauses for the few seconds the copy takes.
 */
export class BackupService {
  private timers = new Map<string, { every: number; timer: NodeJS.Timeout }>()

  constructor(private readonly m: ServerManager) {
    m.on('update', (s) => this.syncTimer(s))
    m.on('removed', (id) => this.clearTimer(id))
  }

  dir(id: string): string {
    return join(this.m.opts.root, 'backups', id)
  }

  async list(id: string): Promise<BackupInfo[]> {
    let names: string[] = []
    try {
      names = await readdir(this.dir(id))
    } catch {
      return []
    }
    const out: BackupInfo[] = []
    for (const file of names) {
      const match = FILE.exec(file)
      if (!match || !REASONS.includes(match[2] as BackupReason)) continue
      const info = await stat(join(this.dir(id), file))
      out.push({ file, createdAt: parseStamp(match[1]), sizeBytes: info.size, reason: match[2] as BackupReason })
    }
    return out.sort((a, b) => b.createdAt - a.createdAt)
  }

  async create(id: string, reason: BackupReason): Promise<BackupInfo> {
    const folders = await worldFolders(this.m, id)
    if (!folders.length) throw new Error('There’s no world to back up yet. Start the server once to create one.')
    await mkdir(this.dir(id), { recursive: true })
    const file = `${stamp(new Date())}--${reason}.zip`
    const dest = join(this.dir(id), file)
    await this.m.withSavesPaused(id, 'Backing up', async () => {
      const tmp = `${dest}.part`
      await rm(tmp, { force: true })
      await zipFolders(this.m.folderOf(id), folders, tmp)
      await rename(tmp, dest)
    })
    if (reason === 'scheduled') await this.prune(id)
    this.m.emitData(id, 'backups')
    const info = await stat(dest)
    return { file, createdAt: Date.now(), sizeBytes: info.size, reason }
  }

  async restore(id: string, file: string): Promise<void> {
    this.m.assertStopped(id, 'restore a backup')
    const source = this.pathOf(id, file)
    await stat(source)
    if ((await worldFolders(this.m, id)).length) await this.create(id, 'before-restore')
    this.m.setTask(id, 'Restoring backup')
    try {
      for (const f of await worldFolders(this.m, id)) await this.m.opts.trash(join(this.m.folderOf(id), f))
      await unzip(source, this.m.folderOf(id))
    } finally {
      this.m.setTask(id, undefined)
    }
    this.m.emitData(id, 'world')
    this.m.emitData(id, 'backups')
  }

  async remove(id: string, file: string): Promise<void> {
    await this.m.opts.trash(this.pathOf(id, file))
    this.m.emitData(id, 'backups')
  }

  pathOf(id: string, file: string): string {
    // File names come from the interface, so only accept ones this service makes.
    if (!FILE.test(file)) throw new Error('That backup doesn’t exist.')
    return join(this.dir(id), file)
  }

  async setSchedule(id: string, schedule: BackupSchedule): Promise<void> {
    if (!HOURS.includes(schedule.everyHours)) throw new Error('Choose how often to back up.')
    const keep = Math.max(1, Math.min(100, Math.round(schedule.keep)))
    await this.m.updateConfig(id, { backup: { everyHours: schedule.everyHours, keep } })
  }

  private async prune(id: string): Promise<void> {
    const keep = this.m.configOf(id).backup.keep
    const scheduled = (await this.list(id)).filter((b) => b.reason === 'scheduled')
    for (const old of scheduled.slice(keep)) await rm(join(this.dir(id), old.file), { force: true })
  }

  /** Automatic backups run only while the server runs, since nothing changes otherwise. */
  private syncTimer(s: ServerSummary): void {
    const id = s.config.id
    const every = s.state.status === 'running' ? s.config.backup.everyHours : 0
    const current = this.timers.get(id)
    if (current?.every === every) return
    this.clearTimer(id)
    if (!every) return
    const timer = setInterval(() => {
      this.create(id, 'scheduled').catch(() => {
        // A failed automatic backup shouldn't interrupt play. The next one tries again.
      })
    }, every * 3_600_000)
    this.timers.set(id, { every, timer })
  }

  private clearTimer(id: string): void {
    const current = this.timers.get(id)
    if (current) clearInterval(current.timer)
    this.timers.delete(id)
  }
}

function stamp(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

function parseStamp(s: string): number {
  const [, y, mo, d, h, mi, se] = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})$/.exec(s)!
  return new Date(+y, +mo - 1, +d, +h, +mi, +se).getTime()
}
