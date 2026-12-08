import { useState, type ReactNode } from 'react'
import { Download, FolderOpen, Loader2, RefreshCcw, Upload } from 'lucide-react'
import { toast } from 'sonner'
import type { ServerSummary } from '@shared/types'
import { confirmed } from '@/components/overlays'
import { Stat } from '@/components/bits'
import { DropOverlay, Group, Page, Row, Section } from '@/components/layout'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { useAction, useData, useFileDrop } from '@/lib/hooks'
import { isActive } from '@/lib/status'
import { formatAgo, formatBytes } from '@/lib/utils'
import { Locked } from '@/components/Locked'
import { useAccess } from '@/lib/remote'

const LEVEL_TYPES = [
  { value: 'minecraft:normal', label: 'Normal', description: 'Hills, oceans and caves as usual' },
  { value: 'minecraft:flat', label: 'Superflat', description: 'Completely flat, good for building' },
  { value: 'minecraft:large_biomes', label: 'Large biomes', description: 'Each biome is 16 times bigger' },
  { value: 'minecraft:amplified', label: 'Amplified', description: 'Towering mountains, needs a fast Mac' }
]

export function WorldPage({ server, controls }: { server: ServerSummary; controls: ReactNode }) {
  const id = server.config.id
  const { data: world } = useData(id, 'world', () => window.api.getWorld(id), [server.state.status])
  const { busy, run } = useAction()
  const [seed, setSeed] = useState('')
  const [levelType, setLevelType] = useState('minecraft:normal')
  const stopped = !isActive(server.state.status) && server.state.status !== 'installing'
  const stopFirst = stopped ? undefined : 'Stop the server first'
  const access = useAccess()
  const admin = access.can('admin')


  async function importFrom(path?: string) {
    if (!stopped) return toast('Stop the server before importing a world.')
    if (world?.exists) {
      const ok = await confirmed({
        title: 'Replace this world?',
        detail: 'Your current world is backed up first, so you can restore it from Backups.',
        confirmLabel: 'Replace World'
      })
      if (!ok) return
    }
    let done = false
    await run('import', async () => {
      done = await window.api.importWorld(id, path)
    })
    if (done) toast('World imported. The old one is in Backups.')
  }

  const drop = useFileDrop((paths) => void importFrom(paths[0]), admin)

  async function generate() {
    if (!stopped) return toast('Stop the server before making a new world.')
    const ok = await confirmed({
      title: 'Make a new world?',
      detail: 'Your current world is backed up first. The new one is generated the next time the server starts.',
      confirmLabel: 'Make New World'
    })
    if (!ok) return
    await run('reset', () => window.api.resetWorld(id, { seed, levelType }), 'Done. Start the server to generate the new world.')
  }

  return (
    <Page title="World" actions={controls}>
      <div className="relative" {...drop.handlers}>
        <DropOverlay show={drop.over} label="Drop to import this world" />

        <dl className="mt-3 grid grid-cols-3 gap-6">
          <Stat label="Folder" value={world?.levelName ?? '…'} />
          <Stat label="Size" value={world ? (world.exists ? formatBytes(world.sizeBytes) : 'Not created yet') : '…'} />
          <Stat label="Last saved" value={world?.lastSaved ? formatAgo(world.lastSaved) : '—'} />
        </dl>
        {world && !world.exists && (
          <p className="mt-3 text-sm text-fg-3">The world is created the first time the server starts. You can also import one you already have.</p>
        )}

        <Section title="Copy" className="mt-10">
          <Group>
            <Row
              label="Export world"
              description={access.remote ? 'Download a copy to this Mac as a .zip file. Works while the server runs.' : 'Save a copy as a .zip file to keep or share. Works while the server runs.'}
            >
              <Button onClick={() => run('export', () => window.api.exportWorld(id))} disabled={!world?.exists || busy !== null || !admin}>
                {busy === 'export' ? <Loader2 className="animate-spin" /> : <Download />}
                Export…
              </Button>
            </Row>
            <Row label="Import a world" description="Replace this world with one from a folder or .zip file. You can also drop it on this page.">
              <Button onClick={() => importFrom()} disabled={busy !== null || !admin} tip={stopFirst}>
                {busy === 'import' ? <Loader2 className="animate-spin" /> : <Upload />}
                Import…
              </Button>
            </Row>
            {!access.remote && (
              <Row label="World folder" description="Open the world’s files in Finder.">
                <Button onClick={() => window.api.showFolder(id)}>
                  <FolderOpen />
                  Show in Finder
                </Button>
              </Row>
            )}
          </Group>
        </Section>

        <Section title="New world" description="Start over with a fresh world. Your current world is backed up first.">
          <Locked need="admin">
          <Group>
            <Row label="Seed" description="The same seed always makes the same world. Leave empty for a random one.">
              <Input value={seed} onChange={(e) => setSeed(e.target.value)} placeholder="Random" maxLength={64} className="w-56 font-mono" aria-label="Seed" />
            </Row>
            <Row label="World type" description={LEVEL_TYPES.find((t) => t.value === levelType)?.description}>
              <Select value={levelType} options={LEVEL_TYPES} onValueChange={setLevelType} className="w-40" aria-label="World type" />
            </Row>
            <Row
              label="Make a new world"
              description={`Players start over at a new spawn. The current world goes to Backups${world?.seed ? ` (it was made with seed ${world.seed})` : ''}.`}
            >
              <Button variant="danger" onClick={generate} disabled={busy !== null} tip={stopFirst}>
                {busy === 'reset' ? <Loader2 className="animate-spin" /> : <RefreshCcw />}
                Make new world…
              </Button>
            </Row>
          </Group>
          </Locked>
        </Section>
      </div>
    </Page>
  )
}
