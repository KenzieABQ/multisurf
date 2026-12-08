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
  private pending = new Map<string, Promise<string>>()

  constructor(
    private readonly dir: string,
    private readonly downloadsDir: string
  ) {}

  javaPath(major: number, jdk = false): string {
    return join(this.dir, folderName(major, jdk), 'Contents', 'Home', 'bin', 'java')
  }

  async isInstalled(major: number, jdk = false): Promise<boolean> {
    try {
      await access(this.javaPath(major, jdk))
      if (jdk) await access(join(this.dir, folderName(major, jdk), 'Contents', 'Home', 'bin', 'javac'))
      return true
    } catch {
      return false
    }
  }

  /** Returns the java binary, downloading it first if needed. */
  ensure(major: number, onProgress?: (received: number, total: number) => void): Promise<string> {
    return this.queue(major, false, onProgress)
  }

  /** A full JDK (with javac), for tools that compile code, like Spigot's BuildTools. */
  ensureJdk(major: number, onProgress?: (received: number, total: number) => void): Promise<string> {
    return this.queue(major, true, onProgress)
  }

  private queue(major: number, jdk: boolean, onProgress?: (received: number, total: number) => void): Promise<string> {
    const key = folderName(major, jdk)
    const running = this.pending.get(key)
    if (running) return running
    const job = this.install(major, jdk, onProgress).finally(() => this.pending.delete(key))
    this.pending.set(key, job)
    return job
  }

  async remove(major: number): Promise<void> {
    await rm(join(this.dir, String(major)), { recursive: true, force: true })
    await rm(join(this.dir, folderName(major, true)), { recursive: true, force: true })
  }

  private async install(major: number, jdk: boolean, onProgress?: (received: number, total: number) => void): Promise<string> {
    if (await this.isInstalled(major, jdk)) return this.javaPath(major, jdk)

    const arch = process.arch === 'arm64' ? 'aarch64' : 'x64'
    const assets = await fetchJson<AdoptiumAsset[]>(
      `https://api.adoptium.net/v3/assets/latest/${major}/hotspot?architecture=${arch}&image_type=${jdk ? 'jdk' : 'jre'}&os=mac&vendor=eclipse`
    )
    const pkg = assets[0]?.binary.package
    if (!pkg) throw new Error(`Java ${major} isn't available for this Mac.`)

    const archive = join(this.downloadsDir, pkg.name)
    await downloadFile(pkg.link, archive, { sha256: pkg.checksum, onProgress })

    const staging = join(this.dir, `.staging-${folderName(major, jdk)}`)
    await rm(staging, { recursive: true, force: true })
    await mkdir(staging, { recursive: true })
    try {
      await run('/usr/bin/tar', ['-xzf', archive, '-C', staging])
      const [top] = (await readdir(staging)).filter((name) => !name.startsWith('.'))
      if (!top) throw new Error('The Java download was empty.')
      const target = join(this.dir, folderName(major, jdk))
      await rm(target, { recursive: true, force: true })
      await rename(join(staging, top), target)
    } finally {
      await rm(staging, { recursive: true, force: true })
      await rm(archive, { force: true })
    }

    // Confirm it actually runs before anyone depends on it.
    await run(this.javaPath(major, jdk), ['-version'])
    return this.javaPath(major, jdk)
  }
}

function folderName(major: number, jdk: boolean): string {
  return jdk ? `${major}-jdk` : String(major)
}
