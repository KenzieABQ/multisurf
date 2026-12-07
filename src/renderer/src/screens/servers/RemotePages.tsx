import { Laptop, Loader2, RotateCw, Unplug } from 'lucide-react'
import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { remote, roleLabel, setTarget, type RemoteMac } from '@/lib/remote'
import { openAppSettings } from './AppSettingsDialog'

// What the Servers side shows for another Mac when there's nothing to manage there:
// it can't be reached, or it shares no servers with this Mac.

function Centered({ icon, title, children, actions }: { icon: ReactNode; title: string; children: ReactNode; actions: ReactNode }) {
  return (
    <div data-tauri-drag-region className="flex h-full flex-col items-center justify-center px-10 text-center">
      <div className="mb-4 flex size-12 items-center justify-center rounded-2xl bg-fill text-fg-2 [&_svg]:size-6">{icon}</div>
      <h1 className="text-lg font-semibold">{title}</h1>
      <div className="mt-1.5 max-w-md text-base text-fg-3">{children}</div>
      <div className="mt-5 flex gap-2">{actions}</div>
    </div>
  )
}

export function RemoteOffline({ mac }: { mac: RemoteMac | null }) {
  if (!mac) return null
  if (mac.state === 'connecting') {
    return (
      <Centered icon={<Loader2 className="animate-spin" />} title={`Connecting to ${mac.name}…`} actions={<SwitchBack />}>
        {mac.manual ?? mac.addresses[0] ?? ''}
      </Centered>
    )
  }
  return (
    <Centered
      icon={<Unplug />}
      title={`Can’t reach ${mac.name}`}
      actions={
        <>
          <SwitchBack />
          <Button onClick={() => openAppSettings('remote')}>Address…</Button>
          <Button variant="primary" onClick={() => void remote.reconnect(mac.id)}>
            <RotateCw />
            Try again
          </Button>
        </>
      }
    >
      {mac.error ?? 'It may be asleep, or Multisurf may be closed there.'} Multisurf keeps trying in the background.
    </Centered>
  )
}

export function NothingShared({ mac }: { mac: RemoteMac | null }) {
  return (
    <Centered icon={<Laptop />} title={`No servers on ${mac?.name ?? 'this Mac'} yet`} actions={<SwitchBack />}>
      {mac?.role
        ? `You’re a ${roleLabel(mac.role)} there. Creating servers needs Admin access to every server, so ask its owner to share one with this Mac.`
        : 'Ask its owner to share a server with this Mac.'}
    </Centered>
  )
}

function SwitchBack() {
  return <Button onClick={() => setTarget(null)}>Back to This Mac</Button>
}
