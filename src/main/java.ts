import { execFile } from 'node:child_process'
import { access, mkdir, readdir, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { downloadFile, fetchJson } from './http'

const run = promisify(execFile)

interface AdoptiumAsset {
  binary: { package: { name: string; link: string; checksum: string; size: number } }
}

/**
 * Downloads Eclipse Temurin Java runtimes into the app's own folder, one per
 * major version, so users never have to install Java themselves.
 */
export class JavaManager {
  private pending = new Map<number, Promise<string>>()

  constructor(
    private readonly dir: string,
    private readonly downloadsDir: string
  ) {}

  javaPath(major: number): string {
    return join(this.dir, String(major), 'Contents', 'Home', 'bin', 'java')
  }

  async isInstalled(major: number): Promise<boolean> {
    try {
      await access(this.javaPath(major))
      return true
    } catch {
      return false
    }
  }

  /** Returns the java binary, downloading it first if needed. */
  ensure(major: number, onProgress?: (received: number, total: number) => void): Promise<string> {
    const running = this.pending.get(major)
    if (running) return running
    const job = this.install(major, onProgress).finally(() => this.pending.delete(major))
    this.pending.set(major, job)
    return job
  }

  async remove(major: number): Promise<void> {
    await rm(join(this.dir, String(major)), { recursive: true, force: true })
  }

  private async install(major: number, onProgress?: (received: number, total: number) => void): Promise<string> {
    if (await this.isInstalled(major)) return this.javaPath(major)

    const arch = process.arch === 'arm64' ? 'aarch64' : 'x64'
    const assets = await fetchJson<AdoptiumAsset[]>(
      `https://api.adoptium.net/v3/assets/latest/${major}/hotspot?architecture=${arch}&image_type=jre&os=mac&vendor=eclipse`
    )
    const pkg = assets[0]?.binary.package
    if (!pkg) throw new Error(`Java ${major} isn't available for this Mac.`)

    const archive = join(this.downloadsDir, pkg.name)
    await downloadFile(pkg.link, archive, { sha256: pkg.checksum, onProgress })

    const staging = join(this.dir, `.staging-${major}`)
    await rm(staging, { recursive: true, force: true })
    await mkdir(staging, { recursive: true })
    try {
      await run('/usr/bin/tar', ['-xzf', archive, '-C', staging])
      const [top] = (await readdir(staging)).filter((name) => !name.startsWith('.'))
      if (!top) throw new Error('The Java download was empty.')
      const target = join(this.dir, String(major))
      await rm(target, { recursive: true, force: true })
      await rename(join(staging, top), target)
    } finally {
      await rm(staging, { recursive: true, force: true })
      await rm(archive, { force: true })
    }

    // Confirm it actually runs before anyone depends on it.
    await run(this.javaPath(major), ['-version'])
    return this.javaPath(major)
  }
}
