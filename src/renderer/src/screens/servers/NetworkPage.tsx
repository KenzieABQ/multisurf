import { useState, type ReactNode } from 'react'
import { AlertTriangle, CheckCircle2, Loader2, Router, XCircle } from 'lucide-react'
import { toast } from 'sonner'
import type { ReachabilityResult, ServerSummary } from '@shared/types'
import { CopyButton } from '@/components/bits'
import { Group, Page, Row, Section } from '@/components/layout'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { useData } from '@/lib/hooks'
import { joinAddress } from '@/lib/status'
import { cn, errorMessage } from '@/lib/utils'
import { useAccess } from '@/lib/remote'
import { TunnelSection } from './TunnelSection'
import { HideIps } from '@/components/Sensitive'

export function NetworkPage({ server, controls }: { server: ServerSummary; controls: ReactNode }) {
  const id = server.config.id
  const access = useAccess()
  const { data: net } = useData(id, 'network', () => window.api.getNetwork(id), [server.state.status])
  const [checking, setChecking] = useState(false)
  const [result, setResult] = useState<ReachabilityResult | null>(null)
  const running = server.state.status === 'running'
  const port = server.config.port

  async function check() {
    setChecking(true)
    setResult(null)
    try {
      setResult(await window.api.checkReachability(id))
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setChecking(false)
    }
  }

  const lan = net?.lanAddress ? joinAddress(net.lanAddress, port) : null
  const publicIp = result?.address ?? (net?.router.externalIp && !net.cgnat ? joinAddress(net.router.externalIp, port) : null)

  return (
    <Page title="Network" actions={controls}>
      <Section title="Addresses" className="mt-3">
        <Group>
          <AddressRow label="Friends on your Wi-Fi" value={lan} note={running ? 'Works now' : 'Works while the server runs'} good={running} />
          {server.config.tunnel.enabled && server.config.tunnel.address ? (
            <AddressRow label="Friends anywhere" value={server.config.tunnel.address} note="Through playit.gg" />
          ) : (
            <AddressRow
              label="Friends anywhere"
              value={publicIp}
              note={result ? (result.reachable ? 'Reachable from the internet' : 'Not reachable yet') : 'Set up below, then check it works'}
              good={result?.reachable}
              bad={result ? !result.reachable : undefined}
            />
          )}
          <AddressRow label="On this Mac" value={joinAddress('localhost', port)} note="For playing on the same Mac" />
        </Group>
      </Section>

      <TunnelSection server={server} />

      {net?.cgnat && (
        <div role="alert" className="mt-6 flex gap-3 rounded-[10px] bg-warning/[0.09] px-4 py-3">
          <AlertTriangle className="mt-px size-4 shrink-0 text-warning" aria-hidden="true" />
          <div className="text-sm">
            <div className="text-base font-medium">Your internet provider blocks incoming connections</div>
            <p className="mt-0.5 text-fg-2">
              Your router’s internet address (<HideIps text={net.router.externalIp ?? ""} />) is shared with other customers, so port forwarding can’t work. Use the
              playit.gg address above instead.
            </p>
          </div>
        </div>
      )}

      <Section title="Or use your own address" description={`Faster for friends nearby, but your router needs to send Minecraft connections on port ${port} to this Mac.`}>
        <Group>
          <Row
            label="Set up my router automatically"
            description={
              net === null
                ? 'Looking for your router…'
                : net.router.found
                  ? `Asks ${net.router.name ?? 'your router'} to forward port ${port} while the server runs (UPnP), and removes it when it stops.`
                  : 'Your router didn’t answer. It may not support automatic setup (UPnP), or it’s switched off in its settings. Use the steps below instead.'
            }
          >
            {net?.upnpMapped && <span className="text-sm text-success">Forwarding</span>}
            <Switch checked={net?.upnpEnabled ?? false} disabled={!access.can('admin')} onCheckedChange={(v) => window.api.setUpnp(id, v).catch((err) => toast.error(errorMessage(err)))} aria-label="Set up my router automatically" />
          </Row>
          {net?.upnpError && net.upnpEnabled && (
            <div className="px-3.5 py-2.5 text-sm text-danger">{net.upnpError}</div>
          )}
          <Row label="Check from the internet" description="Asks mcsrvstat.us to connect to your public address, the way a friend would. Your address is sent to that service.">
            <Button onClick={check} disabled={checking || !access.can('moderator')} tip={running ? undefined : 'Start the server first'}>
              {checking && <Loader2 className="animate-spin" />}
              Check
            </Button>
          </Row>
          {result && (
            <div className={cn('flex items-start gap-2.5 px-3.5 py-3 text-sm', result.reachable ? 'text-success' : 'text-danger')}>
              {result.reachable ? <CheckCircle2 className="mt-px size-4 shrink-0" /> : <XCircle className="mt-px size-4 shrink-0" />}
              <div>
                <div className="font-medium"><HideIps text={result.reachable ? `Friends can join at ${result.address}` : `Friends can’t reach ${result.address} yet`} /></div>
                <div className="mt-0.5 text-fg-2">{result.detail}</div>
              </div>
            </div>
          )}
        </Group>
      </Section>

      <Section title="Forward the port yourself" description="If automatic setup doesn’t work, this takes about five minutes in your router’s settings.">
        <ol className="flex flex-col gap-4 px-0.5">
          <Step n={1} title="Open your router’s settings">
            <span>
              Its address is usually <span className="font-mono text-fg-2"><HideIps text={net?.gateway ?? '192.168.1.1'} /></span>. The login is often printed on the router.
            </span>
            {/* The router is the host Mac's, so only it can open the page. */}
            {!access.remote && (
              <div className="mt-2">
                <Button size="sm" onClick={() => window.api.openRouterPage(id).catch((err) => toast.error(errorMessage(err)))}>
                  <Router />
                  Open router page
                </Button>
              </div>
            )}
          </Step>
          <Step n={2} title="Find port forwarding">
            Often under Advanced, NAT, Firewall or Virtual servers.
          </Step>
          <Step n={3} title="Add a rule">
            <dl className="mt-1 grid w-fit grid-cols-[auto_auto] gap-x-6 gap-y-1">
              <dt className="text-fg-3">Protocol</dt>
              <dd className="font-mono text-fg-2">TCP</dd>
              <dt className="text-fg-3">External and internal port</dt>
              <dd className="selectable font-mono text-fg-2">{port}</dd>
              <dt className="text-fg-3">Device or IP address</dt>
              <dd className="font-mono text-fg-2"><HideIps text={net?.lanAddress ?? 'This Mac'} /></dd>
            </dl>
          </Step>
          <Step n={4} title="Keep this Mac’s address the same">
            Look for “DHCP reservation” or “Static lease” and reserve <HideIps text={net?.lanAddress ?? 'this Mac’s address'} /> for this Mac, so the rule keeps pointing here.
          </Step>
          <Step n={5} title="Save, then check">
            Start the server and press Check above.
          </Step>
        </ol>
      </Section>

    </Page>
  )
}

function AddressRow({ label, value, note, good, bad }: { label: string; value: string | null; note: string; good?: boolean; bad?: boolean }) {
  return (
    <Row label={label} description={<span className={cn(good && 'text-success', bad && 'text-danger')}>{note}</span>}>
      <span className={cn('font-mono text-base', !value && 'text-fg-3')}>{value ? <HideIps text={value} /> : 'Unknown'}</span>
      {value ? <CopyButton value={value} label={`Copy ${label.toLowerCase()} address`} small /> : <span className="w-6" />}
    </Row>
  )
}

function Step({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-fill text-sm font-medium tabular-nums text-fg-2">{n}</span>
      <div className="min-w-0 pt-0.5 text-sm text-fg-3">
        <div className="mb-0.5 text-base font-medium text-fg">{title}</div>
        {children}
      </div>
    </li>
  )
}
