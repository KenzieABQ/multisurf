import { useState } from 'react'
import { ArrowUpRight, CheckCircle2, Globe, Loader2, XCircle } from 'lucide-react'
import { toast } from 'sonner'
import type { ReachabilityResult, ServerSummary } from '@shared/types'
import { confirmed } from '@/components/overlays'
import { CopyButton } from '@/components/bits'
import { Group, Row, Section } from '@/components/layout'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { useData } from '@/lib/hooks'
import { cn, errorMessage } from '@/lib/utils'
import { useAccess } from '@/lib/remote'
import { HideIps } from '@/components/Sensitive'

/** The easiest way to let friends join from anywhere: a playit.gg address, no router changes. */

export function TunnelSection({ server }: { server: ServerSummary }) {
  const id = server.config.id
  const admin = useAccess().can('admin')
  const { data: t } = useData(id, 'network', () => window.api.getTunnel(id), [server.state.status, server.config.tunnel.address])
  const [checking, setChecking] = useState(false)
  const [result, setResult] = useState<ReachabilityResult | null>(null)
  const running = server.state.status === 'running'
  const fail = (err: unknown) => toast.error(errorMessage(err))

  async function check() {
    setChecking(true)
    setResult(null)
    try {
      setResult(await window.api.checkReachability(id, 'tunnel'))
    } catch (err) {
      fail(err)
    } finally {
      setChecking(false)
    }
  }

  const unlink = async () => {
    const ok = await confirmed({
      title: 'Unlink playit.gg from this Mac?',
      detail: 'Public addresses stop working here. The tunnels stay in your playit.gg account, where you can delete them.',
      confirmLabel: 'Unlink',
      destructive: true
    })
    if (ok) await window.api.unlinkTunnel().catch(fail)
  }

  return (
    <Section
      title={
        <span className="flex items-center gap-2.5">
          <PlayitLogo />
          <span className="sr-only">playit.gg</span>
          <span className="text-fg-2">public address</span>
          <span className="rounded-[5px] bg-success/15 px-1.5 py-px text-xs font-medium text-success">Easiest</span>
        </span>
      }
      description="An address like maple-river.joinmc.link that works from anywhere, with no router changes. Uses a free playit.gg account."
    >
      <Group>
        <Row
          label="Use a playit.gg address"
          description={
            t?.enabled && t.linked
              ? 'playit’s agent runs while this server runs, and stops with it.'
              : 'Downloads playit’s official open-source agent, then asks you to sign in to playit.gg and approve this Mac.'
          }
        >
          {t?.busy && (
            <span className="flex items-center gap-1.5 text-sm text-fg-2">
              <Loader2 className="size-3.5 animate-spin" />
              {t.busy}
            </span>
          )}
          <Switch checked={t?.enabled ?? false} disabled={!admin} onCheckedChange={(v) => window.api.setTunnelEnabled(id, v).catch(fail)} aria-label="Use a playit.gg address" />
        </Row>

        {t?.linkUrl && (
          <div className="flex items-center gap-3 px-3.5 py-3">
            <Loader2 className="size-4 shrink-0 animate-spin text-fg-2" aria-hidden="true" />
            <div className="min-w-0 flex-1 text-sm">
              <div className="text-base font-medium">Approve this Mac on playit.gg</div>
              <div className="text-fg-3">Sign in or create a free account in your browser, then approve the agent. This page updates by itself.</div>
            </div>
            <Button size="sm" onClick={() => window.api.linkTunnel().catch(fail)}>
              Open playit.gg
              <ArrowUpRight />
            </Button>
            <Button size="sm" variant="ghost" onClick={() => window.api.cancelTunnelLink()}>
              Cancel
            </Button>
          </div>
        )}

        {t?.enabled && t.address && (
          <Row
            label="Friends anywhere join with"
            description={
              <span className={cn(running && t.agentRunning ? 'text-success' : undefined)}>
                {running ? (t.agentRunning ? 'Online' : 'Connecting…') : 'Works while the server runs'}
              </span>
            }
          >
            <span className="selectable font-mono text-base">{t.address}</span>
            <CopyButton value={t.address} label="Copy public address" small />
          </Row>
        )}

        {t?.enabled && t.address && (
          <Row label="Check from the internet" description="Asks mcsrvstat.us to connect to the playit.gg address, the way a friend would.">
            <Button onClick={check} disabled={checking} tip={running ? undefined : 'Start the server first'}>
              {checking && <Loader2 className="animate-spin" />}
              Check
            </Button>
          </Row>
        )}
        {result && (
          <div className={cn('flex items-start gap-2.5 px-3.5 py-3 text-sm', result.reachable ? 'text-success' : 'text-danger')}>
            {result.reachable ? <CheckCircle2 className="mt-px size-4 shrink-0" /> : <XCircle className="mt-px size-4 shrink-0" />}
            <div>
              <div className="font-medium"><HideIps text={result.reachable ? `Friends can join at ${result.address}` : `Friends can’t reach ${result.address} yet`} /></div>
              <div className="mt-0.5 text-fg-2">{result.detail}</div>
            </div>
          </div>
        )}

        {t?.error && (
          <div role="alert" className="flex items-start gap-2.5 px-3.5 py-3 text-sm text-danger">
            <XCircle className="mt-px size-4 shrink-0" />
            <div className="flex-1">{t.error}</div>
            {t.enabled && (
              <Button size="sm" disabled={!admin} onClick={() => window.api.setTunnelEnabled(id, true).catch(fail)}>
                Try again
              </Button>
            )}
          </div>
        )}
      </Group>

      {t?.linked && (
        <div className="mt-2 flex items-center gap-2 px-0.5 text-sm text-fg-3">
          <Globe className="size-3.5" aria-hidden="true" />
          This Mac is linked to playit.gg.
          <button className="text-fg-2 underline decoration-fg-3 underline-offset-2 hover:text-fg" onClick={() => window.api.openExternal('https://playit.gg/account/tunnels')}>
            Manage tunnels
          </button>
          <span>·</span>
          <button className="text-fg-2 underline decoration-fg-3 underline-offset-2 hover:text-fg" onClick={unlink}>
            Unlink
          </button>
        </div>
      )}
    </Section>
  )
}

/** playit's own wordmark for dark backgrounds, fetched from its official repository. */
/** playit.gg's white wordmark, darkened on the light theme. */
export function PlayitLogo() {
  const [failed, setFailed] = useState(false)
  if (failed) return <span className="font-semibold">playit.gg</span>
  return (
    <img
      src={window.api.brandIconUrl('playit')}
      alt=""
      height={20}
      onError={() => setFailed(true)}
      className="invert-on-light h-5 w-auto"
      style={{ imageRendering: 'pixelated' }}
      draggable={false}
    />
  )
}
