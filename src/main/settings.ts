import { readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { SaveResult, SettingsData, SettingsPatch, StartupOptions } from '@shared/types'
import { LIVE_SETTINGS, liveValue } from './mgmt'
import { Properties } from './properties'
import { clamp, ICON_FILE, isActive, writeAtomic, type ServerManager } from './server-manager'

/** A server that has started once writes 40+ keys. Fewer means it hasn't run yet. */
const COMPLETE_KEY_COUNT = 20
/** The app manages these itself; showing or editing them would only break the connection. */
const APP_MANAGED = /^management-server-/

export async function getSettings(m: ServerManager, id: string): Promise<SettingsData> {
  const config = m.configOf(id)
  let text = ''
  try {
    text = await readFile(join(m.folderOf(id), 'server.properties'), 'utf8')
  } catch {
    // Not written yet.
  }
  const props = new Properties(text)
  const pending = await m.readPending(id)
  const properties: Record<string, string> = {}
  for (const key of props.keys()) if (!APP_MANAGED.test(key)) properties[key] = props.get(key) ?? ''
  Object.assign(properties, pending.properties)
  return {
    name: config.name,
    memoryMb: config.memoryMb,
    maxMemoryMb: m.opts.maxMemoryMb,
    properties,
    pending: Object.keys(pending.properties),
    liveKeys: m.isLive(id) ? Object.keys(LIVE_SETTINGS) : [],
    complete: props.keys().length >= COMPLETE_KEY_COUNT,
    startup: { ...config.startup }
  }
}

export async function saveSettings(m: ServerManager, id: string, patch: SettingsPatch): Promise<SaveResult> {
  const config = m.configOf(id)
  const running = isActive(m.statusOf(id))
  const live = m.isLive(id)
  const configPatch: Partial<typeof config> = {}
  const appliedLive: string[] = []
  let restartNeeded = false

  if (patch.name !== undefined) {
    const name = patch.name.trim()
    if (!name) throw new Error('Give your server a name.')
    if (name.length > 40) throw new Error('Keep the name under 40 characters.')
    configPatch.name = name
  }
  if (patch.memoryMb !== undefined && patch.memoryMb !== config.memoryMb) {
    configPatch.memoryMb = clamp(Math.round(patch.memoryMb / 512) * 512, 1024, m.opts.maxMemoryMb)
    restartNeeded = running
  }
  if (patch.startup) {
    configPatch.startup = parseStartup(patch.startup)
    if (configPatch.startup.javaArgs !== config.startup.javaArgs) restartNeeded ||= running
  }

  const changes = Object.entries(patch.properties ?? {})
  for (const [key, value] of changes) {
    if (!/^[a-z0-9][a-z0-9.\-_]*$/i.test(key) || APP_MANAGED.test(key)) throw new Error(`“${key}” can’t be changed here.`)
    if (/[\r\n]/.test(value)) throw new Error('Settings can’t contain line breaks.')
    if (key === 'server-port') {
      const port = Number(value)
      if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Choose a port between 1024 and 65535.')
      if (m.isPortTaken(port, id)) throw new Error(`Another of your servers already uses port ${port}.`)
      if (!running) configPatch.port = port
    }
  }

  if (changes.length) {
    if (running) {
      // A running server rewrites server.properties from memory, so edits to the file
      // would be lost. Apply what the API can change now; keep the rest for the next start.
      const pending = await m.readPending(id)
      for (const [key, value] of changes) {
        const setting = LIVE_SETTINGS[key]
        if (live && setting) {
          await m.rpc(id, `minecraft:serversettings/${setting.method}/set`, [liveValue(setting.kind, value)])
          appliedLive.push(key)
          delete pending.properties[key]
        } else {
          pending.properties[key] = value
          restartNeeded = true
        }
      }
      await m.writePending(id, pending)
      if (appliedLive.length) await m.refresh(id)
    } else {
      const props = await m.readProperties(id)
      const pending = await m.readPending(id)
      for (const [key, value] of changes) {
        props.set(key, value)
        delete pending.properties[key]
      }
      await m.writeProperties(id, props)
      await m.writePending(id, pending)
    }
  }

  if (Object.keys(configPatch).length) await m.updateConfig(id, configPatch)
  m.emitData(id, 'settings')
  return { restartNeeded, appliedLive }
}

function parseStartup(s: StartupOptions): StartupOptions {
  if (s.dailyRestart !== null && !/^([01]\d|2[0-3]):[0-5]\d$/.test(s.dailyRestart)) throw new Error('Use a time like 04:00 for the daily restart.')
  if (s.javaArgs.length > 1000) throw new Error('Java arguments are too long.')
  return { autoStart: !!s.autoStart, restartOnCrash: !!s.restartOnCrash, dailyRestart: s.dailyRestart, javaArgs: s.javaArgs.trim() }
}

/** Saves any image as the 64×64 PNG Minecraft shows in the server list. */
export async function setServerIcon(m: ServerManager, id: string, source: string): Promise<void> {
  const { nativeImage } = await import('electron')
  let image = nativeImage.createFromPath(source)
  if (image.isEmpty()) throw new Error('That file isn’t an image the app can read.')
  const { width, height } = image.getSize()
  const side = Math.min(width, height)
  image = image.crop({ x: Math.floor((width - side) / 2), y: Math.floor((height - side) / 2), width: side, height: side })
  image = image.resize({ width: 64, height: 64, quality: 'best' })
  await writeAtomic(join(m.folderOf(id), ICON_FILE), image.toPNG())
  await m.refresh(id)
}

export async function removeServerIcon(m: ServerManager, id: string): Promise<void> {
  await rm(join(m.folderOf(id), ICON_FILE), { force: true })
  await m.refresh(id)
}
