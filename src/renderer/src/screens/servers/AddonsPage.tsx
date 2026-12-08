import type { ReactNode } from 'react'
import { Blocks, FolderOpen, Plus, Puzzle, X } from 'lucide-react'
import { AddonBrowser } from './AddonBrowser'
import { Locked } from '@/components/Locked'
import { useAccess } from '@/lib/remote'
import { contextMenu, confirmed } from '@/components/overlays'
import { toast } from 'sonner'
import { isPluginKind, type AddonInfo, type ServerSummary } from '@shared/types'
import { DropOverlay, Empty, Page, Section } from '@/components/layout'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { useAction, useData, useFileDrop } from '@/lib/hooks'
import { ADDON_NOUN, isActive } from '@/lib/status'
import { useSubTab } from '@/lib/subtabs'
import { errorMessage, formatBytes } from '@/lib/utils'

export function AddonsPage({ server, controls }: { server: ServerSummary; controls: ReactNode }) {
  const id = server.config.id
  const noun = ADDON_NOUN[server.config.kind]!
  const { data: addons } = useData(id, 'addons', () => window.api.listAddons(id))
  const { run } = useAction()
  const plugins = isPluginKind(server.config.kind)
  const Icon = plugins ? Puzzle : Blocks
  const running = isActive(server.state.status)
  const [tab, setTab] = useSubTab<'installed' | 'browse'>('server:addons')
  const access = useAccess()
  const admin = access.can('admin')

  const add = (paths?: string[]) =>
    run('add', async () => {
      const count = await window.api.addAddons(id, paths)
      if (count) toast(`Added ${count} ${count === 1 ? noun.one : noun.many}${running ? '. Restart to load them.' : ''}`)
    })

  const drop = useFileDrop((paths) => void add(paths), admin)

  const toggle = (a: AddonInfo, enabled: boolean) =>
    window.api.setAddonEnabled(id, a.file, enabled).catch((err) => toast.error(errorMessage(err)))

  async function remove(a: AddonInfo) {
    const ok = await confirmed({
      title: `Remove ${a.name}?`,
      detail: `The file moves to the Trash. ${running ? 'It stays loaded until the server restarts.' : ''}`.trim(),
      confirmLabel: 'Move to Trash',
      destructive: true
    })
    if (ok) await run(`remove-${a.file}`, () => window.api.removeAddon(id, a.file))
  }

  const links = plugins ? (
    <>
      Find plugins on <ExternalLink href="https://modrinth.com/plugins">Modrinth</ExternalLink>,{' '}
      <ExternalLink href="https://hangar.papermc.io">Hangar</ExternalLink>,{' '}
      <ExternalLink href="https://www.spigotmc.org/resources/">SpigotMC</ExternalLink> or{' '}
      <ExternalLink href="https://www.curseforge.com/minecraft/bukkit-plugins">CurseForge</ExternalLink>.
    </>
  ) : (
    <>
      Find mods on <ExternalLink href="https://modrinth.com/mods">Modrinth</ExternalLink> or{' '}
      <ExternalLink href="https://www.curseforge.com/minecraft/mc-mods">CurseForge</ExternalLink>. Friends need the same mods in their game.
    </>
  )

  return (
    <Page
      title={noun.title}
      tabs="server:addons"
      tabBadges={{ installed: addons?.length || undefined }}
      actions={
        <>
          {!access.remote && (
            <Button variant="ghost" size="icon" onClick={() => window.api.showAddonsFolder(id)} tip={`Show ${noun.many} folder`} aria-label={`Show ${noun.many} folder`}>
              <FolderOpen />
            </Button>
          )}
          <Button onClick={() => add()} disabled={!admin} tip={`Choose .jar files, or drop them on this page`}>
            <Plus />
            Add {noun.many}…
          </Button>
          {controls}
        </>
      }
    >
      {tab === 'browse' ? (
        <Locked need="admin">
          <AddonBrowser server={server} noun={noun} />
        </Locked>
      ) : (
      <div className="relative min-h-[60vh]" {...drop.handlers}>
        <DropOverlay show={drop.over} label={`Drop to add ${noun.many}`} />
        {addons && addons.length === 0 ? (
          <Empty icon={<Icon />} title={`No ${noun.many} yet`} className="pt-16">
            Browse the catalogs, drop .jar files here, or choose Add {noun.many}. {links}
            <div className="mt-4">
              <Button variant="primary" onClick={() => setTab('browse')}>
                Browse {noun.many}
              </Button>
            </div>
          </Empty>
        ) : (
          <Section
            className="mt-3"
            title={addons ? `${addons.filter((a) => a.enabled).length} of ${addons.length} turned on` : undefined}
            description={
              <>
                {running ? 'Changes apply after a restart. ' : ''}
                {links}
              </>
            }
          >
            <ul className="ms-group divide-y divide-separator overflow-hidden rounded-[12px]">
              {addons?.map((a) => (
                <li
                  key={a.file}
                  className="group flex min-h-14 items-center gap-3 px-4 py-2.5 transition-colors hover:bg-hover"
                  onContextMenu={(e) => {
                    e.preventDefault()
                    contextMenu(e, [
                      { label: a.enabled ? 'Turn off' : 'Turn on', disabled: !admin, run: () => void toggle(a, !a.enabled) },
                      ...(access.remote ? [] : [{ label: 'Show in Finder', run: () => void window.api.showAddonsFolder(id) }]),
                      'separator',
                      { label: 'Move to Trash…', danger: true, disabled: !admin, run: () => void remove(a) }
                    ])
                  }}
                >
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-fill text-fg-2 [&_svg]:size-4">
                    <Icon />
                  </span>
                  <div className={`min-w-0 flex-1 ${a.enabled ? '' : 'opacity-50'}`}>
                    <div className="flex items-baseline gap-2">
                      <span className="truncate font-medium">{a.name}</span>
                      {a.version && <span className="shrink-0 text-sm text-fg-3">{a.version}</span>}
                    </div>
                    <div className="truncate text-sm text-fg-2">{a.description ?? a.authors ?? a.file}</div>
                  </div>
                  <span className="text-sm tabular-nums text-fg-3">{formatBytes(a.sizeBytes)}</span>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    tip="Move to Trash"
                    aria-label={`Remove ${a.name}`}
                    className="opacity-0 focus-visible:opacity-100 group-hover:opacity-100"
                    disabled={!admin}
                    onClick={() => void remove(a)}
                  >
                    <X />
                  </Button>
                  <Switch checked={a.enabled} disabled={!admin} onCheckedChange={(v) => void toggle(a, v)} aria-label={`${a.name} on`} />
                </li>
              ))}
            </ul>
          </Section>
        )}
      </div>
      )}
    </Page>
  )
}

function ExternalLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <button className="text-fg-2 underline decoration-fg-3 underline-offset-2 hover:text-fg" onClick={() => window.api.openExternal(href)}>
      {children}
    </button>
  )
}
