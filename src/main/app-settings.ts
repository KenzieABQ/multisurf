import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app, powerSaveBlocker } from 'electron'
import type { AppSettings } from '@shared/types'
import type { ServerManager } from './server-manager'
import type { MenuBarIcon } from './tray'

const DEFAULTS: AppSettings = { openAtLogin: false, menuBarIcon: true, preventSleep: true }

/** App-wide preferences, plus the behaviors they switch on. */
export class AppSettingsService {
  private settings: AppSettings
  private blocker: number | null = null

  constructor(
    private readonly m: ServerManager,
    private readonly tray: MenuBarIcon
  ) {
    this.settings = this.load()
    m.on('update', () => this.syncSleep())
  }

  get(): AppSettings {
    return { ...this.settings, openAtLogin: app.getLoginItemSettings().openAtLogin }
  }

  set(patch: Partial<AppSettings>): AppSettings {
    const next: AppSettings = { ...this.settings }
    for (const key of Object.keys(DEFAULTS) as (keyof AppSettings)[]) if (typeof patch[key] === 'boolean') next[key] = patch[key]
    this.settings = next
    try {
      writeFileSync(this.file, JSON.stringify(next, null, 2))
    } catch {
      // Keep the setting for this session even if it can't be saved.
    }
    this.apply()
    return this.get()
  }

  apply(): void {
    if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: this.settings.openAtLogin })
    this.tray.setVisible(this.settings.menuBarIcon)
    this.syncSleep()
  }

  /** Keeps the Mac awake while any server runs. Closing the lid still sleeps it. */
  private syncSleep(): void {
    const want = this.settings.preventSleep && this.m.hasRunning()
    if (want && this.blocker === null) this.blocker = powerSaveBlocker.start('prevent-app-suspension')
    if (!want && this.blocker !== null) {
      powerSaveBlocker.stop(this.blocker)
      this.blocker = null
    }
  }

  private get file(): string {
    return join(app.getPath('userData'), 'app-settings.json')
  }

  private load(): AppSettings {
    try {
      return { ...DEFAULTS, ...JSON.parse(readFileSync(this.file, 'utf8')) }
    } catch {
      return { ...DEFAULTS }
    }
  }
}
