import { useEffect, useState, type ReactNode } from 'react'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import { open, save } from '@tauri-apps/plugin-dialog'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { api, events, isTauri, LOADER_LABEL, type BundleOptions, type BundlePlan, type BundleProgress } from '@/lib/api'
import type { Launcher } from '@/lib/useLauncher'
import { errorMessage, formatBytes } from '@/lib/utils'
import { confirmed } from './overlays'
import { Button } from './ui/button'
import { Checkbox } from './ui/checkbox'
import { Progress } from './ui/progress'

// Export and import for offline use: everything chosen versions and instances need,
// in one .multisurf file to carry to another Mac (USB stick, AirDrop, a drive).

function useBundleProgress(): [BundleProgress | null, (p: BundleProgress | null) => void] {
  const [p, setP] = useState<BundleProgress | null>(null)
  useEffect(() => {
    const un = events.onBundleProgress(setP)
    return () => void un.then((f) => f())
  }, [])
  return [p, setP]
}

function Check({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode }) {
  return (
    <label className="flex h-8 items-center gap-2.5 rounded-[7px] px-2 text-base hover:bg-hover">
      <Checkbox checked={checked} onCheckedChange={(v) => onChange(v === true)} />
      <span className="min-w-0 flex-1 truncate">{children}</span>
    </label>
  )
}

const SERVER_LABEL: Record<string, string> = { vanilla: 'Vanilla', paper: 'Paper', fabric: 'Fabric', forge: 'Forge', neoforge: 'NeoForge' }

const toggle = (list: string[], item: string, on: boolean) => (on ? [...new Set([...list, item])] : list.filter((x) => x !== item))

export function ExportDialog({ launcher, open: isOpen, onClose }: { launcher: Launcher; open: boolean; onClose: () => void }) {
  const [options, setOptions] = useState<BundleOptions | null>(null)
  const [versions, setVersions] = useState<string[]>([])
  const [instances, setInstances] = useState<string[]>([])
  const [java, setJava] = useState<string[]>([])
  const [servers, setServers] = useState<string[]>([])
  const [plan, setPlan] = useState<BundlePlan | null>(null)
  const [planError, setPlanError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useBundleProgress()

  useEffect(() => {
    if (!isOpen) return
    setPlan(null)
    setProgress(null)
    api.bundleOptions().then((o) => {
      setOptions(o)
      // A sensible start: what Play has selected, and the Java it would use.
      const sel = launcher.selectedInstance
      setInstances(sel ? [sel.id] : [])
      setVersions(!sel && launcher.selectedVersion && o.versions.includes(launcher.selectedVersion) ? [launcher.selectedVersion] : [])
      setJava(o.java.filter(([n]) => !n.endsWith('-x64')).slice(-1).map(([n]) => n))
      setServers([])
    })
  }, [isOpen, launcher.selectedInstance, launcher.selectedVersion, setProgress])

  useEffect(() => {
    if (!isOpen || (!versions.length && !instances.length && !java.length && !servers.length)) return setPlan(null)
    let alive = true
    setPlanError(null)
    const t = setTimeout(
      () =>
        api
          .bundlePlan(versions, instances, java, servers)
          .then((p) => alive && setPlan(p))
          .catch((e) => alive && (setPlan(null), setPlanError(errorMessage(e)))),
      200
    )
    return () => {
      alive = false
      clearTimeout(t)
    }
  }, [isOpen, versions, instances, java, servers])

  // A server needs its Java to start, so choosing one brings its Java along when it's here.
  const pickServer = (id: string, on: boolean) => {
    setServers((l) => toggle(l, id, on))
    const major = options?.servers.find((k) => k.id === id)?.javaMajor
    if (on && major && options?.java.some(([n]) => n === String(major))) setJava((l) => toggle(l, String(major), true))
  }

  const run = async () => {
    if (!isTauri) return
    const day = new Date().toISOString().slice(0, 10)
    const dest = await save({ title: 'Export for offline use', defaultPath: `Multisurf ${day}.multisurf`, filters: [{ name: 'Multisurf export', extensions: ['multisurf'] }] })
    if (!dest) return
    setBusy(true)
    try {
      const done = await api.exportBundle(dest.endsWith('.multisurf') ? dest : `${dest}.multisurf`, versions, instances, java, servers)
      toast(`Exported ${done.files.toLocaleString()} files (${formatBytes(done.bytes)})`)
      onClose()
    } catch (e) {
      toast.error(errorMessage(e))
    } finally {
      setBusy(false)
      setProgress(null)
    }
  }

  const nothing = !versions.length && !instances.length && !java.length && !servers.length
  return (
    <DialogPrimitive.Root open={isOpen} onOpenChange={(v) => !v && !busy && onClose()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 animate-fade-in bg-[var(--scrim)]" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          className="fixed left-1/2 top-1/2 z-50 flex max-h-[min(620px,calc(100vh-64px))] w-[480px] -translate-x-1/2 -translate-y-1/2 animate-pop-in flex-col rounded-[16px] bg-menu p-6 shadow-[0_0_0_0.5px_rgb(var(--tint-rgb)/0.14),0_24px_60px_var(--drop-strong)]"
        >
          <DialogPrimitive.Title className="text-lg font-semibold">Export for offline use</DialogPrimitive.Title>
          <p className="mt-1 text-sm text-fg-3">
            Packs what you choose into one file. Import it in Multisurf on another Mac to play, and create servers, with no internet.
          </p>
          {!options ? (
            <Loader2 className="mx-auto my-10 size-5 animate-spin text-fg-3" />
          ) : (
            <div className="mt-4 min-h-0 flex-1 overflow-y-auto rounded-[10px] bg-tint/[0.035] p-1.5">
              {(launcher.instances?.length ?? 0) > 0 && <h3 className="px-2 pb-0.5 pt-1.5 text-xs font-medium text-fg-3">Instances (with their mods and worlds)</h3>}
              {(launcher.instances ?? []).map((i) => (
                <Check key={i.id} checked={instances.includes(i.id)} onChange={(v) => setInstances((l) => toggle(l, i.id, v))}>
                  {i.name} <span className="text-fg-3">· {LOADER_LABEL[i.loader]} {i.minecraft}</span>
                </Check>
              ))}
              <h3 className="px-2 pb-0.5 pt-2 text-xs font-medium text-fg-3">Minecraft versions</h3>
              {options.versions.length === 0 && <p className="px-2 py-1 text-sm text-fg-3">Play a version once to download it, then it can be exported.</p>}
              {options.versions.map((v) => (
                <Check key={v} checked={versions.includes(v)} onChange={(on) => setVersions((l) => toggle(l, v, on))}>
                  Minecraft {v}
                </Check>
              ))}
              <h3 className="px-2 pb-0.5 pt-2 text-xs font-medium text-fg-3">Server files (to create servers offline)</h3>
              {options.servers.length === 0 && (
                <p className="px-2 py-1 text-sm text-fg-3">Start a server once and its files are saved here, ready to export.</p>
              )}
              {options.servers.map((k) => (
                <Check key={k.id} checked={servers.includes(k.id)} onChange={(on) => pickServer(k.id, on)}>
                  {SERVER_LABEL[k.kind] ?? k.kind} {k.version} <span className="text-fg-3">· Java {k.javaMajor} · {formatBytes(k.bytes)}</span>
                </Check>
              ))}
              <h3 className="px-2 pb-0.5 pt-2 text-xs font-medium text-fg-3">Java</h3>
              {options.java.length === 0 && <p className="px-2 py-1 text-sm text-fg-3">No Java downloaded by Multisurf yet. Get one in Settings › Java.</p>}
              {options.java.map(([n, size]) => (
                <Check key={n} checked={java.includes(n)} onChange={(on) => setJava((l) => toggle(l, n, on))}>
                  Java {n.replace('-x64', ' for Intel')} <span className="text-fg-3">· {formatBytes(size)}</span>
                </Check>
              ))}
            </div>
          )}
          <div className="mt-3 min-h-5 text-sm">
            {busy && progress ? (
              <>
                <Progress value={progress.total ? (progress.done / progress.total) * 100 : undefined} />
                <span className="mt-1.5 block tabular-nums text-fg-3">
                  {progress.label} {formatBytes(progress.done)} of {formatBytes(progress.total)}
                </span>
              </>
            ) : planError ? (
              <span className="text-danger">{planError}</span>
            ) : plan ? (
              <span className={plan.missing ? 'text-warning' : 'text-fg-3'}>
                {plan.files.toLocaleString()} files, {formatBytes(plan.bytes)}
                {plan.missing ? ` · ${plan.missing} files aren’t downloaded yet. Play those versions once first.` : ''}
              </span>
            ) : null}
          </div>
          <div className="mt-4 flex justify-end gap-2">
            <Button onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            <Button variant="primary" disabled={busy || nothing || !!planError || !isTauri} onClick={run}>
              {busy && <Loader2 className="animate-spin" />}
              Export…
            </Button>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}

/** Choose a .multisurf file and unpack it into this Mac's Multisurf. */
export function useImport(launcher: Launcher) {
  const [progress, setProgress] = useBundleProgress()
  const [busy, setBusy] = useState(false)
  const run = async () => {
    if (!isTauri) return
    const file = await open({ title: 'Import a Multisurf export', multiple: false, directory: false, filters: [{ name: 'Multisurf export', extensions: ['multisurf'] }] })
    if (typeof file !== 'string') return
    const ok = await confirmed({
      title: 'Import this export?',
      detail: 'Its versions, instances, server files and Java are added to this Mac. Instances with the same name are replaced with the ones in the file.',
      confirmLabel: 'Import'
    })
    if (!ok) return
    setBusy(true)
    try {
      const info = await api.importBundle(file)
      await launcher.refreshInstances()
      launcher.refreshVersions()
      launcher.rescanJava()
      const parts = [
        info.instances.length && `${info.instances.length} ${info.instances.length === 1 ? 'instance' : 'instances'}`,
        info.versions.length && `Minecraft ${info.versions.join(', ')}`,
        info.java.length && `Java ${info.java.join(', ')}`,
        info.servers?.length && `server files for ${info.servers.join(', ')}`
      ].filter(Boolean)
      toast(`Imported ${parts.join(', ')}. Ready to play offline.`)
    } catch (e) {
      toast.error(errorMessage(e))
    } finally {
      setBusy(false)
      setProgress(null)
    }
  }
  return { run, busy, progress }
}
