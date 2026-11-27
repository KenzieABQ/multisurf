import { networkInterfaces, totalmem } from 'node:os'
import type { SystemInfo } from '@shared/types'

const GB = 1024

/** Memory limits that leave macOS and other apps enough room. */
export function memoryLimits(totalMb = Math.floor(totalmem() / 1024 / 1024)) {
  const roundDown = (mb: number) => Math.floor(mb / 512) * 512
  const maxMemoryMb = Math.max(GB, roundDown(totalMb - 3 * GB))
  const recommendedMemoryMb = Math.min(maxMemoryMb, Math.max(GB, Math.min(4 * GB, roundDown((totalMb - 4 * GB) / 2))))
  return { totalMemoryMb: totalMb, maxMemoryMb, recommendedMemoryMb }
}

/** The address other devices on the same Wi-Fi or network use to reach this Mac. */
export function lanAddress(): string | null {
  const all = networkInterfaces()
  const preferred = ['en0', 'en1']
  const names = [...preferred.filter((n) => all[n]), ...Object.keys(all).filter((n) => !preferred.includes(n))]
  for (const name of names) {
    if (/^(lo|utun|awdl|llw|bridge|anpi|ap)/.test(name)) continue
    const v4 = all[name]?.find((a) => a.family === 'IPv4' && !a.internal)
    if (v4) return v4.address
  }
  return null
}

export function systemInfo(): SystemInfo {
  return { ...memoryLimits(), lanAddress: lanAddress() }
}
