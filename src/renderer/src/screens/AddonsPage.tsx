import { useState, type ReactNode } from 'react'
import { Blocks, FolderOpen, Plus, Puzzle, X } from 'lucide-react'
import { ModrinthBrowser } from './ModrinthBrowser'
import { ModrinthLogo } from '@/components/icons'
import { contextMenu, confirmed } from '@/components/overlays'
import { Segmented } from '@/components/ui/segmented'
import { toast } from 'sonner'
import type { AddonInfo, ServerSummary } from '@shared/types'
import { DropOverlay, Empty, Page, Section } from '@/components/layout'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { useAction, useData, useFileDrop } from '@/lib/hooks'
import { ADDON_NOUN, isActive } from '@/lib/status'
import { errorMessage, formatBytes } from '@/lib/utils'

export function AddonsPage({ server, controls }: { server: ServerSummary; controls: ReactNode }) {
  const id = server.config.id
  const noun = ADDON_NOUN[server.config.kind]!
  const { data: addons } = useData(id, 'addons', () => window.api.listAddons(id))
  const { run } = useAction()
  const Icon = server.config.kind === 'paper' ? Puzzle : Blocks
  const running = isActive(server.state.status)
  const [tab, setTab] = useState<'installed' | 'browse'>('installed')

  const add = (paths?: string[]) =>
    run('add', async () => {
      const count = await window.api.addAddons(id, paths)
      if (count) toast(`Added ${count} ${count === 1 ? noun.one : noun.many}${running ? '. Restart to load them.' : ''}`)
    })

  const drop = useFileDrop((paths) => void add(paths))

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

  const links =
    server.config.kind === 'paper' ? (
      <>
        Find plugins on <ExternalLink href="https://modrinth.com/plugins">Modrinth</ExternalLink> or{' '}
        <ExternalLink href="https://hangar.papermc.io">Hangar</ExternalLink>.
      </>
    ) : (
      <>
        Find mods on <ExternalLink href="https://modrinth.com/mods">Modrinth</ExternalLink>. Most need Fabric API, and friends need the same mods in
        their game.
      </>
    )

  return (
    <Page
      title={noun.title}
      actions={
        <>
          <Button variant="ghost" size="icon" onClick={() => window.api.showAddonsFolder(id)} tip={`Show ${noun.many} folder`} aria-label={`Show ${noun.many} folder`}>
            <FolderOpen />
          </Button>
          <Button onClick={() => add()} tip={`Choose .jar files, or drop them on this page`}>
            <Plus />
            Add {noun.many}…
          </Button>
          {controls}
        </>
      }
    >
      <div className="sticky top-0 z-20 -mx-8 bg-canvas px-8 pb-3 pt-2">
        <Segmented
          label="Show"
          value={tab}
          onValueChange={setTab}
          options={[
            { value: 'installed', label: addons ? `Installed (${addons.length})` : 'Installed' },
            { value: 'browse', label: 'Browse Modrinth', icon: <ModrinthLogo size={14} /> }
          ]}
        />
      </div>
      {tab === 'browse' ? (
        <ModrinthBrowser server={server} noun={noun} />
      ) : (
      <div className="relative min-h-[60vh]" {...drop.handlers}>
        <DropOverlay show={drop.over} label={`Drop to add ${noun.many}`} />
        {addons && addons.length === 0 ? (
          <Empty icon={<Icon />} title={`No ${noun.many} yet`} className="pt-16">
            Browse Modrinth above, drop .jar files here, or choose Add {noun.many}. {links}
            <div className="mt-4">
              <Button variant="primary" onClick={() => setTab('browse')}>
                Browse {noun.many}
              </Button>
            </div>
          </Empty>
        ) : (
          <Section
            className="mt-3"
            description={
              <>
                {running ? 'Changes apply after a restart. ' : ''}
                {links}
              </>
            }
          >
            <ul className="-mx-1.5">
              {addons?.map((a) => (
                <li
                  key={a.file}
                  className="group flex min-h-14 items-center gap-3 rounded-md px-2 py-2 hover:bg-hover"
                  onContextMenu={(e) => {
                    e.preventDefault()
                    contextMenu(e, [
                      { label: a.enabled ? 'Turn off' : 'Turn on', run: () => void toggle(a, !a.enabled) },
                      { label: 'Show in Finder', run: () => void window.api.showAddonsFolder(id) },
                      'separator',
                      { label: 'Move to Trash…', danger: true, run: () => void remove(a) }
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
                    <div className="truncate text-sm text-fg-3">{a.description ?? a.authors ?? a.file}</div>
                  </div>
                  <span className="text-sm tabular-nums text-fg-3">{formatBytes(a.sizeBytes)}</span>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    tip="Move to Trash"
                    aria-label={`Remove ${a.name}`}
                    className="opacity-0 focus-visible:opacity-100 group-hover:opacity-100"
                    onClick={() => void remove(a)}
                  >
                    <X />
                  </Button>
                  <Switch checked={a.enabled} onCheckedChange={(v) => void toggle(a, v)} aria-label={`${a.name} on`} />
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
