import type { ReactNode } from 'react'
import { Archive, ArchiveRestore, Loader2, MoreHorizontal } from 'lucide-react'
import { toast } from 'sonner'
import type { BackupInfo, BackupReason, BackupSchedule, ServerSummary } from '@shared/types'
import { contextMenu, confirmed } from '@/components/overlays'
import { Locked } from '@/components/Locked'
import { useAccess } from '@/lib/remote'
import { Empty, Group, Page, Row, Section } from '@/components/layout'
import { Button } from '@/components/ui/button'
import { Select } from '@/components/ui/select'
import { useAction, useData } from '@/lib/hooks'
import { isActive } from '@/lib/status'
import { errorMessage, formatBytes, formatWhen } from '@/lib/utils'

const REASON: Record<BackupReason, string> = {
  manual: 'Backed up by you',
  scheduled: 'Automatic',
  'before-import': 'Before importing a world',
  'before-reset': 'Before making a new world',
  'before-restore': 'Before restoring a backup',
  'before-update': 'Before changing version',
  'before-delete': 'Saved when the server was deleted'
}

const EVERY = [
  { value: '0', label: 'Off' },
  { value: '1', label: 'Every hour' },
  { value: '6', label: 'Every 6 hours' },
  { value: '12', label: 'Every 12 hours' },
  { value: '24', label: 'Every day' }
]

const KEEP = ['3', '5', '10', '20', '50'].map((v) => ({ value: v, label: `Keep ${v}` }))

export function BackupsPage({ server, controls }: { server: ServerSummary; controls: ReactNode }) {
  const id = server.config.id
  const { data: backups } = useData(id, 'backups', () => window.api.listBackups(id))
  const { busy, run } = useAction()
  const schedule = server.config.backup
  const stopped = !isActive(server.state.status) && server.state.status !== 'installing'
  const access = useAccess()
  const admin = access.can('admin')

  const setSchedule = (patch: Partial<BackupSchedule>) =>
    window.api.setBackupSchedule(id, { ...schedule, ...patch }).catch((err) => toast.error(errorMessage(err)))

  async function restore(b: BackupInfo) {
    if (!stopped) return toast('Stop the server before restoring a backup.')
    const ok = await confirmed({
      title: `Restore the backup from ${formatWhen(b.createdAt).toLowerCase()}?`,
      detail: 'This replaces the current world. The current world is backed up first, so you can undo this.',
      confirmLabel: 'Restore'
    })
    if (ok) await run(`restore-${b.file}`, () => window.api.restoreBackup(id, b.file), 'Backup restored')
  }

  async function remove(b: BackupInfo) {
    const ok = await confirmed({
      title: 'Move this backup to the Trash?',
      detail: 'You can put it back from the Trash until you empty it.',
      confirmLabel: 'Move to Trash',
      destructive: true
    })
    if (ok) await run(`delete-${b.file}`, () => window.api.deleteBackup(id, b.file))
  }

  const menu = (e: React.MouseEvent, b: BackupInfo) =>
    contextMenu(e, [
      { label: 'Restore…', disabled: !admin, run: () => void restore(b) },
      // On another Mac, the backup is downloaded here instead.
      access.remote
        ? { label: 'Download…', disabled: !admin, run: () => void window.api.showBackup(id, b.file).catch((err) => toast.error(errorMessage(err))) }
        : { label: 'Show in Finder', run: () => void window.api.showBackup(id, b.file) },
      'separator',
      { label: 'Move to Trash…', danger: true, disabled: !admin, run: () => void remove(b) }
    ])

  return (
    <Page
      title="Backups"
      actions={
        <>
          <Button onClick={() => run('create', () => window.api.createBackup(id), 'Backup saved')} disabled={busy !== null || !access.can('moderator')} tip="Copy the world now. Players can keep playing.">
            {busy === 'create' ? <Loader2 className="animate-spin" /> : <Archive />}
            Back up now
          </Button>
          {controls}
        </>
      }
    >
      <Section className="mt-3">
        <Locked need="admin">
        <Group>
          <Row label="Automatic backups" description="Runs while the server is on. Players keep playing during a backup.">
            <Select
              value={String(schedule.everyHours)}
              options={EVERY}
              onValueChange={(v) => setSchedule({ everyHours: Number(v) as BackupSchedule['everyHours'] })}
              className="w-36"
              aria-label="How often"
            />
            <Select
              value={String(schedule.keep)}
              options={KEEP.some((k) => k.value === String(schedule.keep)) ? KEEP : [...KEEP, { value: String(schedule.keep), label: `Keep ${schedule.keep}` }]}
              onValueChange={(v) => setSchedule({ keep: Number(v) })}
              disabled={schedule.everyHours === 0}
              className="w-28"
              aria-label="How many automatic backups to keep"
            />
          </Row>
        </Group>
        </Locked>
      </Section>

      <Section
        title="Saved backups"
        description={
          backups?.length
            ? `${backups.length} ${backups.length === 1 ? 'backup' : 'backups'}, ${formatBytes(backups.reduce((n, b) => n + b.sizeBytes, 0))} in all. Restoring replaces the world${stopped ? '' : ' once the server is stopped'}, and backs up the current one first.`
            : undefined
        }
      >
        {backups && backups.length === 0 ? (
          <Empty icon={<Archive />} title="No backups yet">
            Back up now, or turn on automatic backups. The app also backs up by itself before replacing a world.
          </Empty>
        ) : (
          <ul className="ms-group divide-y divide-separator overflow-hidden rounded-[12px]">
            {backups?.map((b) => (
              <li
                key={b.file}
                className="group flex min-h-14 items-center gap-3 px-4 py-2 transition-colors hover:bg-hover"
                onContextMenu={(e) => menu(e, b)}
                onDoubleClick={() => admin && void restore(b)}
              >
                <ArchiveRestore className="size-4 shrink-0 text-fg-3" aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">{formatWhen(b.createdAt)}</div>
                  <div className="truncate text-sm text-fg-2">{REASON[b.reason]}</div>
                </div>
                <span className="text-sm tabular-nums text-fg-3">{formatBytes(b.sizeBytes)}</span>
                <div className="flex items-center gap-1">
                  <Button
                    size="sm"
                    className="opacity-0 transition-opacity focus-visible:opacity-100 group-hover:opacity-100"
                    onClick={() => restore(b)}
                    disabled={busy !== null || !admin}
                    tip={stopped ? 'Replace the world with this backup' : 'Stop the server first'}
                  >
                    {busy === `restore-${b.file}` && <Loader2 className="animate-spin" />}
                    Restore…
                  </Button>
                  <Button size="icon-sm" variant="ghost" tip="More" aria-label="More actions" onClick={(e) => menu(e, b)}>
                    <MoreHorizontal />
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </Page>
  )
}
