import type { Section, ServerKind, ServerStatus } from '@shared/types'

export const STATUS: Record<ServerStatus, { label: string; dot: string; text: string; pulse?: boolean }> = {
  installing: { label: 'Setting up', dot: 'bg-fg-2', text: 'text-fg-2', pulse: true },
  stopped: { label: 'Stopped', dot: 'bg-fg-3', text: 'text-fg-2' },
  starting: { label: 'Starting', dot: 'bg-warning', text: 'text-warning', pulse: true },
  running: { label: 'Running', dot: 'bg-success', text: 'text-success' },
  stopping: { label: 'Stopping', dot: 'bg-warning', text: 'text-warning', pulse: true },
  crashed: { label: 'Stopped unexpectedly', dot: 'bg-danger', text: 'text-danger' }
}

/** What people choose in the wizard. */
export const KIND_LABEL: Record<ServerKind, string> = {
  vanilla: 'Plain',
  paper: 'Plugins',
  purpur: 'Plugins',
  folia: 'Plugins',
  spigot: 'Plugins',
  fabric: 'Mods',
  quilt: 'Mods',
  forge: 'Mods',
  neoforge: 'Mods'
}

/** What the software is called. */
export const KIND_TECH: Record<ServerKind, string> = {
  vanilla: 'Vanilla',
  paper: 'Paper',
  purpur: 'Purpur',
  folia: 'Folia',
  spigot: 'Spigot',
  fabric: 'Fabric',
  quilt: 'Quilt',
  forge: 'Forge',
  neoforge: 'NeoForge'
}

export const ADDON_NOUN: Record<ServerKind, { one: string; many: string; title: string } | null> = {
  vanilla: null,
  paper: { one: 'plugin', many: 'plugins', title: 'Plugins' },
  purpur: { one: 'plugin', many: 'plugins', title: 'Plugins' },
  folia: { one: 'plugin', many: 'plugins', title: 'Plugins' },
  spigot: { one: 'plugin', many: 'plugins', title: 'Plugins' },
  fabric: { one: 'mod', many: 'mods', title: 'Mods' },
  quilt: { one: 'mod', many: 'mods', title: 'Mods' },
  forge: { one: 'mod', many: 'mods', title: 'Mods' },
  neoforge: { one: 'mod', many: 'mods', title: 'Mods' }
}

export function isActive(status: ServerStatus): boolean {
  return status === 'starting' || status === 'running' || status === 'stopping'
}

/** Minecraft assumes 25565, so friends only type the port when it's different. */
export function joinAddress(host: string, port: number): string {
  return port === 25565 ? host : `${host}:${port}`
}

export const SECTION_TITLE: Record<Exclude<Section, 'addons'>, string> = {
  overview: 'Overview',
  console: 'Console',
  players: 'Players',
  settings: 'Settings',
  world: 'World',
  backups: 'Backups',
  network: 'Network',
  files: 'Files'
}
