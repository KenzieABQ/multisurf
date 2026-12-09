import { useEffect, useState, type ReactNode } from 'react'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import { Laptop, Loader2, Plus } from 'lucide-react'
import { toast } from 'sonner'
import type { ServerSummary } from '@shared/types'
import { CopyButton } from '@/components/bits'
import { Group, Row } from '@/components/layout'
import { confirmed } from '@/components/overlays'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { NumberField } from '@/components/ui/number-field'
import { Select } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { isTauri } from '@/lib/api'
import { localServers, remote, roleLabel, ROLES, setTarget, useHostStatus, useRemoteMacs, type Device, type HostStatus, type RemoteMac, type Role } from '@/lib/remote'
import { cn, errorMessage } from '@/lib/utils'
import { HideIps } from '@/components/Sensitive'

// Settings › Remote access: other Macs controlling this one (with a role each), and
// the Macs this one controls. src-tauri/src/remote does the work.

const fail = (err: unknown) => toast.error(errorMessage(err))

function Heading({ title, description, action }: { title: string; description?: string; action?: ReactNode }) {
  return (
    <div className="mb-2 mt-8 flex items-end justify-between gap-4 px-0.5 first:mt-3">
      <div className="min-w-0">
        <h3 className="text-base font-semibold">{title}</h3>
        {description && <p className="mt-0.5 text-sm text-fg-3">{description}</p>}
      </div>
      {action && <div className="flex shrink-0 gap-1.5">{action}</div>}
    </div>
  )
}

function ago(seconds: number): string {
  const s = Math.max(0, Date.now() / 1000 - seconds)
  if (s < 90) return 'just now'
  if (s < 3600) return `${Math.round(s / 60)} min ago`
  if (s < 86400) return `${Math.round(s / 3600)} h ago`
  return new Date(seconds * 1000).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
}

function scopeText(servers: string[] | null, all: ServerSummary[]): string {
  if (servers === null) return 'every server'
  const names = servers.map((id) => all.find((s) => s.config.id === id)?.config.name).filter(Boolean)
  if (!names.length) return 'no servers'
  return names.length <= 2 ? names.join(' and ') : `${names.length} servers`
}

export function RemoteSection() {
  const { status, reload } = useHostStatus()
  const macs = useRemoteMacs()
  const [servers, setServers] = useState<ServerSummary[]>([])
  const [inviting, setInviting] = useState(false)
  const [connecting, setConnecting] = useState(false)
  const [editing, setEditing] = useState<Device | null>(null)
  const [addressFor, setAddressFor] = useState<RemoteMac | null>(null)

  useEffect(() => {
    void localServers().then(setServers).catch(() => {})
  }, [])

  if (!isTauri) return <p className="mt-3 px-0.5 text-sm text-fg-3">Remote access works in the app.</p>

  const toggle = async (on: boolean) => {
    await remote.enable(on).catch(fail)
    reload()
  }

  return (
    <>
      <p className="mt-3 px-0.5 text-sm text-fg-3">
        Run this Mac’s servers from another Mac, or another Mac’s from this one. Each Mac gets a role, and only sees the servers you share with it. Everything between
        Macs is encrypted.
      </p>

      <Heading title="This Mac" />
      <Group>
        <Row
          label="Let other Macs control this one"
          description={
            status?.enabled
              ? 'Multisurf keeps running when you close its window, so paired Macs can reach it.'
              : 'Off: no other Mac can connect.'
          }
        >
          <Switch checked={!!status?.enabled} onCheckedChange={(v) => void toggle(v)} aria-label="Let other Macs control this one" />
        </Row>
        {status?.enabled && (
          <>
            <Row label="Connect through Multisurf’s relay" description={relayText(status)}>
              <Switch
                checked={status.relayOn}
                onCheckedChange={(v) => void remote.setRelay(v).then(reload).catch(fail)}
                aria-label="Connect through Multisurf’s relay"
              />
            </Row>
            <Row
              label="Addresses"
              description={status.addresses.length ? 'Other Macs on this network find it by itself. From elsewhere, use one of these through Tailscale or a forwarded port.' : 'This Mac isn’t on a network.'}
            >
              <span className="selectable max-w-[260px] text-right font-mono text-sm text-fg-2">
                {status.addresses.map((a) => `${a}:${status.port}`).join(', ') || '—'}
              </span>
            </Row>
            <Row label="Port" description="The TCP port other Macs connect to.">
              <NumberField
                value={status.port}
                min={1024}
                max={65535}
                commitOnBlur
                onChange={(port) => void remote.setPort(port).then(reload).catch(fail)}
                aria-label="Port"
              />
            </Row>
            <Row label="This Mac’s code" description="Paired Macs show the same code next to its name. If they don’t match, don’t connect.">
              <span className="selectable font-mono text-sm text-fg-2">{status.fingerprint ?? '…'}</span>
            </Row>
          </>
        )}
      </Group>
      {status?.error && <p className="mt-2 px-0.5 text-sm text-danger">{status.error}</p>}

      {status?.enabled && (
        <>
          <Heading
            title="Macs that can control this one"
            action={
              <Button size="sm" variant="primary" disabled={!status.listening && status.relay === 'off'} onClick={() => setInviting(true)}>
                <Plus />
                Invite a Mac
              </Button>
            }
          />
          <Devices status={status} servers={servers} onEdit={setEditing} />
        </>
      )}

      <Heading
        title="Macs this one controls"
        description="Their servers appear under the Mac menu at the top of the Servers sidebar."
        action={
          <Button size="sm" onClick={() => setConnecting(true)}>
            <Plus />
            Connect to a Mac
          </Button>
        }
      />
      {macs.length ? (
        <Group>
          {macs.map((m) => (
            <MacRow key={m.id} mac={m} onAddress={() => setAddressFor(m)} />
          ))}
        </Group>
      ) : (
        <Group>
          <Row label="None yet" description="On the Mac with the servers, turn on remote access and invite this Mac. Then paste the code here." />
        </Group>
      )}

      <InviteDialog open={inviting} onClose={() => setInviting(false)} servers={servers} />
      <ConnectDialog open={connecting} onClose={() => setConnecting(false)} />
      <AccessDialog device={editing} servers={servers} onClose={() => setEditing(null)} />
      <AddressDialog mac={addressFor} onClose={() => setAddressFor(null)} />
    </>
  )
}

function relayText(status: HostStatus): string {
  const why = 'For Macs on other networks, or when a firewall blocks the port, as on many school and work Macs. Everything stays encrypted between the Macs.'
  if (!status.relayOn) return `Off. ${why}`
  if (status.relay === 'online') return `Connected. ${why}`
  if (status.relay === 'offline') return status.relayError ?? 'Can’t reach the relay right now. Multisurf keeps trying.'
  return 'Connecting to the relay…'
}

function Devices({ status, servers, onEdit }: { status: HostStatus; servers: ServerSummary[]; onEdit: (d: Device) => void }) {
  const revoke = async (d: Device) => {
    const ok = await confirmed({
      title: `Remove ${d.name}?`,
      detail: 'It disconnects now and can’t connect again without a new invite.',
      confirmLabel: 'Remove',
      destructive: true
    })
    if (ok) await remote.revokeDevice(d.id).catch(fail)
  }
  if (!status.devices.length && !status.invites.length) {
    return (
      <Group>
        <Row label="None yet" description="Invite a Mac to give it a role here. The invite is a code you send it, which works once." />
      </Group>
    )
  }
  return (
    <Group>
      {status.devices.map((d) => (
        <Row
          key={d.id}
          label={
            <span className="flex items-center gap-2">
              <span className={cn('size-1.5 rounded-full', d.online ? 'bg-success' : 'bg-fg-3')} aria-label={d.online ? 'Connected' : 'Not connected'} />
              {d.name}
            </span>
          }
          description={`${d.online ? 'Connected' : `Last seen ${ago(d.lastSeen)}`} · ${scopeText(d.servers, servers)}`}
        >
          <Select
            aria-label={`${d.name}’s role`}
            value={d.role}
            options={ROLES.map((r) => ({ value: r.value, label: r.label }))}
            onValueChange={(role) => void remote.updateDevice(d.id, role as Role, d.servers).catch(fail)}
          />
          <Button size="sm" onClick={() => onEdit(d)}>
            Servers…
          </Button>
          <Button size="sm" variant="danger" onClick={() => void revoke(d)}>
            Remove
          </Button>
        </Row>
      ))}
      {status.invites.map((i) => (
        <Row key={i.id} label={<span className="text-fg-2">Invite waiting to be used</span>} description={`${roleLabel(i.role)} · ${scopeText(i.servers, servers)} · works until ${new Date(i.expires * 1000).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })}`}>
          <Button size="sm" variant="ghost" onClick={() => void remote.cancelInvite(i.id).catch(fail)}>
            Cancel
          </Button>
        </Row>
      ))}
    </Group>
  )
}

function MacRow({ mac, onAddress }: { mac: RemoteMac; onAddress: () => void }) {
  const forget = async () => {
    const ok = await confirmed({
      title: `Forget ${mac.name}?`,
      detail: 'This Mac stops controlling it. Connecting again needs a new invite.',
      confirmLabel: 'Forget',
      destructive: true
    })
    if (ok) await remote.forget(mac.id).catch(fail)
  }
  const state =
    mac.state === 'online'
      ? mac.relayed
        ? 'Connected through Multisurf’s relay'
        : `Connected at ${mac.address}`
      : mac.state === 'connecting'
        ? 'Connecting…'
        : (mac.error ?? 'Can’t reach it')
  return (
    <Row
      label={
        <span className="flex items-center gap-2">
          <Laptop className="size-4 text-fg-3" />
          {mac.name}
          <span className="font-mono text-sm text-fg-3">{mac.fingerprint}</span>
        </span>
      }
      description={
        <>
          {mac.role ? `${roleLabel(mac.role)} · ` : ''}
          <span className={cn(mac.state === 'offline' && 'text-warning')}>
            <HideIps text={state} />
          </span>
        </>
      }
    >
      {mac.state === 'offline' && (
        <Button size="sm" onClick={() => void remote.reconnect(mac.id)}>
          Try again
        </Button>
      )}
      {mac.state === 'online' && (
        <Button size="sm" onClick={() => setTarget(mac.id)}>
          Show servers
        </Button>
      )}
      <Button size="sm" variant="ghost" onClick={onAddress}>
        Address…
      </Button>
      <Button size="sm" variant="ghost" onClick={() => void forget()}>
        Forget
      </Button>
    </Row>
  )
}

// ---------------------------------------------------------------- dialogs

function Sheet({ open, onClose, title, children, width = 480 }: { open: boolean; onClose: () => void; title: string; children: ReactNode; width?: number }) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-[60] animate-fade-in bg-[var(--scrim)]" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          style={{ width }}
          className="fixed left-1/2 top-1/2 z-[60] max-h-[calc(100vh-64px)] -translate-x-1/2 -translate-y-1/2 animate-pop-in overflow-y-auto rounded-[16px] bg-menu p-6 shadow-[0_0_0_0.5px_rgb(var(--tint-rgb)/0.14),0_24px_60px_var(--drop-strong)]"
        >
          <DialogPrimitive.Title className="text-lg font-semibold">{title}</DialogPrimitive.Title>
          {children}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}

function RolePicker({ value, onChange }: { value: Role; onChange: (r: Role) => void }) {
  return (
    <div className="mt-2 flex flex-col gap-1.5" role="radiogroup" aria-label="Role">
      {ROLES.map((r) => (
        <button
          key={r.value}
          role="radio"
          aria-checked={value === r.value}
          onClick={() => onChange(r.value)}
          className={cn(
            'rounded-[10px] px-3.5 py-2.5 text-left outline-none ring-1 transition-colors focus-visible:ring-2 focus-visible:ring-accent/70',
            value === r.value ? 'bg-accent/10 ring-accent/60' : 'ring-tint/[0.1] hover:bg-hover'
          )}
        >
          <div className="text-base font-medium">{r.label}</div>
          <div className="mt-0.5 text-sm text-fg-3">{r.description}</div>
        </button>
      ))}
    </div>
  )
}

/** "Every server" or a chosen few. */
function ScopePicker({ servers, value, onChange }: { servers: ServerSummary[]; value: string[] | null; onChange: (v: string[] | null) => void }) {
  return (
    <div className="mt-2">
      <label className="flex items-center gap-2.5 text-base">
        <Checkbox checked={value === null} onCheckedChange={(v) => onChange(v === true ? null : servers.map((s) => s.config.id))} />
        Every server, including new ones
      </label>
      {value !== null && (
        <div className="ml-6 mt-2 flex flex-col gap-1.5">
          {servers.map((s) => (
            <label key={s.config.id} className="flex items-center gap-2.5 text-base">
              <Checkbox
                checked={value.includes(s.config.id)}
                onCheckedChange={(v) => onChange(v === true ? [...value, s.config.id] : value.filter((id) => id !== s.config.id))}
              />
              {s.config.name}
            </label>
          ))}
          {!servers.length && <p className="text-sm text-fg-3">This Mac has no servers yet.</p>}
        </div>
      )}
    </div>
  )
}

function InviteDialog({ open, onClose, servers }: { open: boolean; onClose: () => void; servers: ServerSummary[] }) {
  const [role, setRole] = useState<Role>('moderator')
  const [scope, setScope] = useState<string[] | null>(null)
  const [code, setCode] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!open) return
    setRole('moderator')
    setScope(null)
    setCode(null)
  }, [open])

  const create = async () => {
    setBusy(true)
    try {
      setCode((await remote.invite(role, scope)).code)
    } catch (err) {
      fail(err)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet open={open} onClose={onClose} title={code ? 'Send this code to the other Mac' : 'Invite a Mac'} width={520}>
      {code ? (
        <>
          <p className="mt-1.5 text-base text-fg-2">
            On the other Mac, open Settings › Remote access, click Connect to a Mac and paste it. It works once, within 24 hours.
          </p>
          <div className="selectable mt-4 break-all rounded-[10px] bg-fill p-3 font-mono text-sm leading-relaxed">{code}</div>
          <p className="mt-2 text-sm text-fg-3">Anyone with this code can join as {roleLabel(role)}, so send it only to the person it’s for.</p>
          <div className="mt-6 flex justify-end gap-2">
            <CopyButton value={code} label="Copy code" />
            <Button variant="primary" onClick={onClose}>
              Done
            </Button>
          </div>
        </>
      ) : (
        <>
          <div className="mt-4 text-sm font-medium text-fg-2">Role</div>
          <RolePicker value={role} onChange={setRole} />
          <div className="mt-5 text-sm font-medium text-fg-2">Servers it can see</div>
          <ScopePicker servers={servers} value={scope} onChange={setScope} />
          <div className="mt-6 flex justify-end gap-2">
            <Button onClick={onClose}>Cancel</Button>
            <Button variant="primary" disabled={busy || (scope !== null && !scope.length)} onClick={() => void create()}>
              {busy && <Loader2 className="animate-spin" />}
              Make invite code
            </Button>
          </div>
        </>
      )}
    </Sheet>
  )
}

function AccessDialog({ device, servers, onClose }: { device: Device | null; servers: ServerSummary[]; onClose: () => void }) {
  const [scope, setScope] = useState<string[] | null>(null)
  useEffect(() => setScope(device?.servers ?? null), [device])
  const save = async () => {
    if (!device) return
    await remote.updateDevice(device.id, device.role, scope).then(onClose).catch(fail)
  }
  return (
    <Sheet open={!!device} onClose={onClose} title={`Servers ${device?.name ?? ''} can see`}>
      <ScopePicker servers={servers} value={scope} onChange={setScope} />
      <div className="mt-6 flex justify-end gap-2">
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" disabled={scope !== null && !scope.length} onClick={() => void save()}>
          Save
        </Button>
      </div>
    </Sheet>
  )
}

function ConnectDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    if (!open) return
    setCode('')
    setError(null)
  }, [open])

  const connect = async () => {
    setBusy(true)
    setError(null)
    try {
      const mac = await remote.pair(code)
      toast.success(`Connected to ${mac.name} as ${roleLabel(mac.role)}`)
      setTarget(mac.id)
      onClose()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet open={open} onClose={onClose} title="Connect to a Mac">
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (code.trim() && !busy) void connect()
        }}
      >
        <p className="mt-1.5 text-base text-fg-2">Paste the invite code from the Mac with the servers. It makes one in Settings › Remote access.</p>
        <textarea
          autoFocus
          value={code}
          onChange={(e) => setCode(e.target.value)}
          placeholder="MS1-…"
          aria-label="Invite code"
          spellCheck={false}
          className="mt-4 h-28 w-full resize-none rounded-[10px] bg-fill p-3 font-mono text-sm text-fg outline-none placeholder:text-fg-3 focus:bg-fill-strong"
        />
        {error && <p className="mt-2 text-sm text-danger">{error}</p>}
        <div className="mt-6 flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={busy || !code.trim()}>
            {busy && <Loader2 className="animate-spin" />}
            {busy ? 'Connecting…' : 'Connect'}
          </Button>
        </div>
      </form>
    </Sheet>
  )
}

function AddressDialog({ mac, onClose }: { mac: RemoteMac | null; onClose: () => void }) {
  const [value, setValue] = useState('')
  useEffect(() => setValue(mac?.manual ?? ''), [mac])
  const save = (address: string | null) => {
    if (!mac) return
    void remote.setAddress(mac.id, address).then(onClose).catch(fail)
  }
  return (
    <Sheet open={!!mac} onClose={onClose} title={`Where to find ${mac?.name ?? 'this Mac'}`}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          save(value.trim() || null)
        }}
      >
        <p className="mt-1.5 text-base text-fg-2">
          On the same network it’s found by itself. From somewhere else, type an address that reaches it, such as its Tailscale name or a forwarded port. Add :port if it
          isn’t 47615.
        </p>
        <Input autoFocus value={value} onChange={(e) => setValue(e.target.value)} placeholder="my-mac.tailnet.ts.net" className="mt-4" aria-label="Address" spellCheck={false} />
        {mac && mac.addresses.length > 0 && <p className="mt-2 text-sm text-fg-3">Last reached at {mac.addresses.slice(0, 3).join(', ')}</p>}
        <div className="mt-6 flex justify-end gap-2">
          {mac?.manual && (
            <Button variant="ghost" onClick={() => save(null)}>
              Clear
            </Button>
          )}
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary">
            Save
          </Button>
        </div>
      </form>
    </Sheet>
  )
}
