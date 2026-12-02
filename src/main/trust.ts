import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFile, mkdtemp, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import * as tls from 'node:tls'
import { promisify } from 'node:util'
import { exists } from './files'

const run = promisify(execFile)

// School and work Macs often inspect HTTPS traffic with a certificate their admin
// installed in the keychain. macOS trusts it; Node and Java ship their own lists and
// don't, so downloads from Mojang fail with "PKIX path building failed". These helpers
// add the Mac's extra certificates to both.

/** Certificates the Mac trusts that aren't in the usual public list. Empty on most Macs. */
export function extraSystemCertificates(): string[] {
  try {
    const bundled = new Set(tls.getCACertificates('bundled'))
    return [...new Set(tls.getCACertificates('system'))].filter((pem) => !bundled.has(pem))
  } catch {
    return []
  }
}

/** Makes this process's own HTTPS requests trust the Mac's certificates too. */
export function trustSystemCertificates(): void {
  const extra = extraSystemCertificates()
  if (!extra.length) return
  try {
    tls.setDefaultCACertificates([...tls.getCACertificates('default'), ...extra])
  } catch (err) {
    console.error('Couldn’t add the Mac’s certificates:', err)
  }
}

const STORE_PASSWORD = 'changeit'
const building = new Map<string, Promise<string | null>>()

/**
 * Java flags that make it trust the Mac's extra certificates as well as its own.
 * Builds a copy of Java's certificate store next to that Java, once per set of
 * certificates. Returns no flags when there's nothing to add or the copy fails.
 */
export async function javaTrustArgs(java: string, log?: (line: string) => void): Promise<string[]> {
  const extra = extraSystemCertificates()
  if (!extra.length) return []
  const home = dirname(dirname(java))
  const hash = createHash('sha256').update(extra.join('\n')).digest('hex').slice(0, 12)
  const store = join(home, 'lib', 'security', `multisurf-cacerts-${hash}`)
  let job = building.get(store)
  if (!job) {
    // Kept for the session, so a Mac with nothing Java can use isn't retried every start.
    job = buildStore(home, store, extra, log)
    building.set(store, job)
  }
  const path = await job
  return path ? [`-Djavax.net.ssl.trustStore=${path}`, `-Djavax.net.ssl.trustStorePassword=${STORE_PASSWORD}`] : []
}

async function buildStore(home: string, store: string, extra: string[], log?: (line: string) => void): Promise<string | null> {
  if (await exists(store)) return store
  const base = join(home, 'lib', 'security', 'cacerts')
  const keytool = join(home, 'bin', 'keytool')
  if (!(await exists(base)) || !(await exists(keytool))) return null
  log?.(`Adding ${extra.length} certificate${extra.length === 1 ? '' : 's'} from this Mac to Java…`)
  const scratch = await mkdtemp(join(dirname(store), '.trust-'))
  try {
    const draft = join(scratch, 'cacerts')
    await copyFile(base, draft)
    let added = 0
    for (const [i, pem] of extra.entries()) {
      const file = join(scratch, `${i}.pem`)
      await writeFile(file, pem)
      try {
        await run(keytool, ['-importcert', '-noprompt', '-trustcacerts', '-alias', `multisurf-mac-${i}`, '-file', file, '-keystore', draft, '-storepass', STORE_PASSWORD])
        added++
      } catch {
        // Already in Java's list, or not a certificate keytool accepts. Skip it.
      }
    }
    if (!added) return null
    await rename(draft, store)
    return store
  } catch (err) {
    log?.(`Couldn’t add this Mac’s certificates to Java: ${err instanceof Error ? err.message : String(err)}`)
    return null
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
}
