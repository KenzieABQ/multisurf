import type { LogLevel, Problem } from '@shared/types'

// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;?]*[A-Za-z]/g

export function stripAnsi(text: string): string {
  return text.replace(ANSI, '')
}

/** Works for both Vanilla ("[12:00:00] [Server thread/WARN]:") and Paper ("[12:00:00 WARN]:"). */
export function levelOf(text: string): LogLevel {
  if (/[\s/](ERROR|FATAL|SEVERE)\]/.test(text) || /^\s*(Exception|Caused by|java\.lang\.\w*Error)/.test(text)) return 'error'
  if (/[\s/]WARN(ING)?\]/.test(text)) return 'warn'
  return 'info'
}

/** The line every server prints once it accepts players. */
export function isReadyLine(text: string): boolean {
  return /\]:? Done \([\d.,]+s\)!/.test(text)
}

export interface CrashContext {
  port: number
  memoryMb: number
  javaMajor: number
  nextFreePort: number
  maxMemoryMb: number
}

/**
 * Turns the last lines of a crashed server into a plain explanation and, where
 * possible, one fix the user can apply with a click.
 */
export function diagnose(lines: string[], ctx: CrashContext): Problem {
  const text = lines.join('\n')

  if (/FAILED TO BIND TO PORT|Address already in use/i.test(text)) {
    return portInUse(ctx.port, ctx.nextFreePort)
  }
  if (/You need to agree to the EULA/i.test(text)) {
    return {
      code: 'eula',
      title: 'The Minecraft EULA hasn’t been accepted',
      detail: 'Minecraft servers only run after you accept Mojang’s end user license agreement.',
      fix: { label: 'Accept EULA', action: { type: 'accept-eula' } }
    }
  }
  if (/UnsupportedClassVersionError|Unsupported Java|class file version|requires running the server with Java/i.test(text)) {
    return {
      code: 'wrong-java',
      title: 'This server needs a different Java version',
      detail: `The server didn’t accept Java ${ctx.javaMajor}. Reinstalling Java downloads a fresh copy of the right version.`,
      fix: { label: 'Reinstall Java', action: { type: 'reinstall-java' } }
    }
  }
  if (/Could not reserve enough space|Invalid maximum heap size|Initial heap size set to a larger value/i.test(text)) {
    const lower = Math.max(1024, Math.min(ctx.maxMemoryMb, ctx.memoryMb - 1024))
    return {
      code: 'not-enough-memory',
      title: 'Your Mac couldn’t give the server that much memory',
      detail: `The server asked for ${formatMb(ctx.memoryMb)}. Close other apps or give it less.`,
      fix: { label: `Use ${formatMb(lower)}`, action: { type: 'set-memory', memoryMb: lower } }
    }
  }
  if (/OutOfMemoryError/.test(text)) {
    const higher = Math.min(ctx.maxMemoryMb, ctx.memoryMb + 1024)
    return {
      code: 'out-of-memory',
      title: 'The server ran out of memory',
      detail: `It had ${formatMb(ctx.memoryMb)}. Big worlds and add-ons need more.`,
      fix:
        higher > ctx.memoryMb
          ? { label: `Give it ${formatMb(higher)}`, action: { type: 'set-memory', memoryMb: higher } }
          : undefined
    }
  }
  return {
    code: 'crash',
    title: 'The server stopped unexpectedly',
    detail: 'The console shows the last messages before it stopped.',
    fix: { label: 'Open console', action: { type: 'open-console' } }
  }
}

export function portInUse(port: number, nextFreePort: number): Problem {
  return {
    code: 'port-in-use',
    title: `Port ${port} is already in use`,
    detail: 'Another server or app on this Mac is using it. Friends will need the new address after the change.',
    fix: { label: `Use port ${nextFreePort}`, action: { type: 'change-port', port: nextFreePort } }
  }
}

export function formatMb(mb: number): string {
  return mb % 1024 === 0 ? `${mb / 1024} GB` : `${(mb / 1024).toFixed(1)} GB`
}
