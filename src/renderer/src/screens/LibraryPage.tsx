import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { open } from '@tauri-apps/plugin-dialog'
import { ArrowLeft, Boxes, Compass, Download, Upload, FolderOpen, Globe2, Image, Loader2, MoreHorizontal, Package, Play, Plus, Search, Sparkles, Trash2, Wand2 } from 'lucide-react'
import { toast } from 'sonner'
import {
  api,
  contentImageUrl,
  isTauri,
  LOADER_LABEL,
  type ContentItem,
  type ContentKind,
  type ProjectType,
  type Target
} from '@/lib/api'
import { useFileDrop } from '@/lib/hooks'
import type { Launcher } from '@/lib/useLauncher'
import { cn, errorMessage, formatBytes, formatWhen } from '@/lib/utils'
import { DropOverlay, Empty, Group, List, Page, Panel } from '@/components/layout'
import { ExportDialog, useImport } from '@/components/BundleDialogs'
import { gameStatus } from '@/components/LaunchControls'
import { confirmed, contextMenu } from '@/components/overlays'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Progress } from '@/components/ui/progress'
import { Segmented } from '@/components/ui/segmented'
import { Switch } from '@/components/ui/switch'
import { InstanceAvatar, VersionAvatar } from '@/components/version-icons'
import { useNewLook } from '@/lib/appearance'
import { NewInstanceWizard } from './NewInstanceWizard'

interface Props {
  launcher: Launcher
  actions: ReactNode
  /** The instance being looked at ("default" for the plain game folder), or null for the list. */
  instanceId: string | null
  onOpen: (id: string | null) => void
  onDiscover: (type: ProjectType, target: string | null) => void
  /** Opens Files on this instance's folder. */
  onFiles?: (scope: string) => void
}

export function LibraryPage(props: Props) {
  if (props.instanceId) return <InstanceView {...props} instanceId={props.instanceId} />
  return <LibraryList {...props} />
}

// ------------------------------------------------------------------ list

// Set by other pages (Play's “New instance” tile) to open the wizard when the Library shows.
let createOnOpen = false
export function openNewInstanceWizard(): void {
  createOnOpen = true
}

function LibraryList({ launcher, actions, onOpen, onDiscover }: Props) {
  const { instances, libraryJobs } = launcher
  const [creating, setCreating] = useState(() => {
    const open = createOnOpen
    createOnOpen = false
    return open
  })
  const [exporting, setExporting] = useState(false)
  const importer = useImport(launcher)
  // A new instance's progress shows in its wizard, not here.
  const jobs = Object.values(libraryJobs).filter((j) => j.key !== 'new-instance')

  if (creating)
    return (
      <NewInstanceWizard
        launcher={launcher}
        onCancel={() => setCreating(false)}
        onCreated={(i) => {
          setCreating(false)
          void launcher.refreshInstances()
          onOpen(i.id)
        }}
      />
    )

  return (
    <Page
      title="Library"
      actions={
        <>
          <Button variant="ghost" onClick={() => void importer.run()} disabled={importer.busy} tip="Add versions and instances from a .multisurf file">
            {importer.busy ? <Loader2 className="animate-spin" /> : <Download />}
            Import…
          </Button>
          <Button variant="ghost" onClick={() => setExporting(true)} tip="Pack versions and instances to play on another Mac without internet">
            <Upload />
            Export…
          </Button>
          <Button variant="ghost" onClick={() => onDiscover('modpack', null)}>
            <Compass />
            Discover
          </Button>
          <Button onClick={() => setCreating(true)} tip="Pick a loader and any Minecraft version">
            <Plus />
            New instance
          </Button>
          {actions}
        </>
      }
      className="max-w-[1100px]"
    >
      <p className="mt-1 text-base text-fg-3">
        Each instance is one Minecraft version, plain or with a mod loader (Fabric, Quilt, Forge or NeoForge), with its own mods, resource packs, worlds and settings. Click one to manage it.
      </p>

      {importer.busy && (
        <Panel title="Importing" className="mt-6">
          <Progress value={importer.progress?.total ? (importer.progress.done / importer.progress.total) * 100 : undefined} />
          <p className="mt-2 text-sm tabular-nums text-fg-3">
            {importer.progress ? `${formatBytes(importer.progress.done)} of ${formatBytes(importer.progress.total)}` : 'Opening the file'}
          </p>
        </Panel>
      )}

      {jobs.length > 0 && (
        <Panel title="Installing" className="mt-6">
          <div className="flex flex-col gap-4">
            {jobs.map((j) => (
              <div key={j.key}>
                <div className="flex items-baseline justify-between gap-4 text-base">
                  <span>{j.label}</span>
                  <span className="text-sm tabular-nums text-fg-3">{j.progress ? `${j.progress.done} of ${j.progress.total}` : ''}</span>
                </div>
                <Progress value={j.progress && j.progress.total ? (j.progress.done / j.progress.total) * 100 : undefined} className="mt-2" />
              </div>
            ))}
          </div>
        </Panel>
      )}

      <div className="mt-6 grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-3">
        <InstanceCard
          title="Minecraft"
          detail={`Vanilla ${launcher.selectedVersion ?? ''}`}
          sub="Your main game folder"
          avatar={<VersionAvatar kind="release" size={48} />}
          selected={!launcher.selectedInstance}
          onOpen={() => onOpen('default')}
          onPlay={() => {
            if (launcher.selectedVersion) launcher.select({ version: launcher.selectedVersion })
            if (launcher.selectedVersion) void launcher.launch(launcher.selectedVersion)
          }}
          canPlay={gameStatus(launcher) === 'ready' && !!launcher.activeProfile && !!launcher.selectedVersion}
        />
        {(instances ?? []).map((i) => (
          <InstanceCard
            key={i.id}
            title={i.name}
            detail={`${LOADER_LABEL[i.loader]} ${i.minecraft}`}
            tags={[...(i.modpack ? [`Modpack ${i.modpack.versionNumber}`] : []), ...(i.loaderVersion ? [`${LOADER_LABEL[i.loader]} ${i.loaderVersion}`] : [])]}
            sub={i.lastPlayed ? `Played ${formatWhen(i.lastPlayed * 1000)}` : 'Not played yet'}
            avatar={<InstanceAvatar instance={i} size={48} />}
            selected={launcher.selectedInstance?.id === i.id}
            onOpen={() => onOpen(i.id)}
            onPlay={() => {
              launcher.select({ instance: i.id })
              void launcher.launch(i.versionId, undefined, i.id)
            }}
            canPlay={gameStatus(launcher) === 'ready' && !!launcher.activeProfile}
          />
        ))}
        <button
          onClick={() => setCreating(true)}
          className="flex min-h-[148px] flex-col items-center justify-center gap-2 rounded-[16px] text-fg-2 transition-colors [box-shadow:inset_0_0_0_1px_var(--color-line-strong)] [border:1px_dashed_transparent] hover:bg-hover hover:text-fg"
        >
          <Plus className="size-5" />
          <span className="text-base font-medium text-fg">New instance</span>
          <span className="text-sm">Pick a loader and any version</span>
        </button>
      </div>

      {instances && instances.length === 0 && jobs.length === 0 && (
        <Panel className="mt-4">
          <div className="flex flex-wrap items-center gap-4">
            <Sparkles className="size-5 text-accent" />
            <div className="min-w-0 flex-1">
              <div className="text-base font-medium">Play more than vanilla</div>
              <div className="text-sm text-fg-3">Install a modpack like Fabulously Optimized in one click, or make an instance and add your own mods.</div>
            </div>
            <Button variant="primary" onClick={() => onDiscover('modpack', null)}>
              <Compass />
              Browse modpacks
            </Button>
          </div>
        </Panel>
      )}

      <ExportDialog launcher={launcher} open={exporting} onClose={() => setExporting(false)} />
    </Page>
  )
}

function InstanceCard({
  title,
  detail,
  tags = [],
  sub,
  avatar,
  selected,
  onOpen,
  onPlay,
  canPlay
}: {
  title: string
  detail: string
  tags?: string[]
  sub?: string
  avatar: ReactNode
  selected?: boolean
  onOpen: () => void
  onPlay: () => void
  canPlay: boolean
}) {
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e) => e.key === 'Enter' && onOpen()}
      className={cn(
        'card group relative flex min-h-[148px] flex-col overflow-hidden rounded-[16px] text-left transition-[background-color,box-shadow,transform] duration-150 hover:bg-surface-2 active:scale-[0.99]',
        selected && 'shadow-[inset_0_0_0_1.5px_var(--color-accent)]'
      )}
    >
      <div className="relative flex items-center gap-3 p-3.5 pb-2">
        {avatar}
        <div className="min-w-0 flex-1 leading-tight">
          <div className="truncate text-base font-semibold">{title}</div>
          <div className="mt-0.5 truncate text-sm text-fg-2">{detail}</div>
        </div>
      </div>
      {tags.length > 0 && <div className="relative truncate px-3.5 text-sm text-fg-3">{tags.join(' · ')}</div>}
      <div className="relative mt-auto flex items-center gap-2 px-3.5 pb-3 pt-3">
        <span className="min-w-0 flex-1 truncate text-xs text-fg-3">{sub}</span>
        <Button
          size="sm"
          variant={selected ? 'primary' : 'secondary'}
          tip={canPlay ? `Play ${title}` : undefined}
          aria-label={`Play ${title}`}
          disabled={!canPlay}
          onClick={(e) => {
            e.stopPropagation()
            onPlay()
          }}
        >
          <Play className="fill-current" />
          Play
        </Button>
      </div>
    </div>
  )
}

// ------------------------------------------------------------------ one instance

const TABS: { value: ContentKind; label: string; icon: ReactNode; noun: string }[] = [
  { value: 'mods', label: 'Mods', icon: <Package />, noun: 'mods' },
  { value: 'resourcepacks', label: 'Resource packs', icon: <Wand2 />, noun: 'resource packs' },
  { value: 'shaderpacks', label: 'Shaders', icon: <Sparkles />, noun: 'shader packs' },
  { value: 'worlds', label: 'Worlds', icon: <Globe2 />, noun: 'worlds' },
  { value: 'screenshots', label: 'Screenshots', icon: <Image />, noun: 'screenshots' }
]

const DISCOVER_TYPE: Partial<Record<ContentKind, ProjectType>> = { mods: 'mod', resourcepacks: 'resourcepack', shaderpacks: 'shader' }
const EXTENSIONS: Partial<Record<ContentKind, string[]>> = { mods: ['jar'], resourcepacks: ['zip'], shaderpacks: ['zip'] }

function InstanceView({ launcher, actions, instanceId, onOpen, onDiscover, onFiles }: Props & { instanceId: string }) {
  const newLook = useNewLook()
  const isDefault = instanceId === 'default'
  const instance = isDefault ? null : (launcher.instances?.find((i) => i.id === instanceId) ?? null)
  const target: Target = instanceId
  const tabs = TABS.filter((t) => t.value !== 'mods' || (instance && instance.loader !== 'vanilla'))
  const [tab, setTab] = useState<ContentKind>(tabs[0].value)
  const [items, setItems] = useState<ContentItem[] | null>(null)
  const [query, setQuery] = useState('')
  const [renaming, setRenaming] = useState(false)
  const search = useRef<HTMLInputElement>(null)

  const load = useCallback(() => {
    api
      .listContent(target, tab)
      .then(setItems)
      .catch((e) => toast.error(errorMessage(e)))
  }, [target, tab])
  useEffect(() => {
    setItems(null)
    load()
  }, [load])

  const drop = useFileDrop(
    (paths) =>
      void api
        .addContent(target, tab, paths)
        .then((n) => {
          toast(`Added ${n} ${n === 1 ? 'item' : 'items'}`)
          load()
        })
        .catch((e) => toast.error(errorMessage(e))),
    tab !== 'screenshots'
  )

  if (!isDefault && !instance) {
    return (
      <Page title="Library" actions={actions}>
        <Empty icon={<Boxes />} title="This instance is gone">
          <Button className="mt-3" onClick={() => onOpen(null)}>
            Back to the Library
          </Button>
        </Empty>
      </Page>
    )
  }

  const name = instance?.name ?? 'Minecraft'
  const meta = TABS.find((t) => t.value === tab)!
  const shown = (items ?? []).filter((i) => !query || `${i.name} ${i.description ?? ''}`.toLowerCase().includes(query.toLowerCase()))
  const canPlay = gameStatus(launcher) === 'ready' && !!launcher.activeProfile

  const play = () => {
    if (instance) {
      launcher.select({ instance: instance.id })
      void launcher.launch(instance.versionId, undefined, instance.id)
    } else if (launcher.selectedVersion) {
      launcher.select({ version: launcher.selectedVersion })
      void launcher.launch(launcher.selectedVersion)
    }
  }

  const addFiles = async () => {
    if (!isTauri) return
    const picked = await open({ multiple: true, directory: false, title: `Add ${meta.noun}`, filters: EXTENSIONS[tab] ? [{ name: meta.label, extensions: EXTENSIONS[tab]! }] : undefined })
    const paths = Array.isArray(picked) ? picked : picked ? [picked] : []
    if (!paths.length) return
    try {
      const n = await api.addContent(target, tab, paths)
      toast(`Added ${n} ${n === 1 ? 'item' : 'items'}`)
      load()
    } catch (e) {
      toast.error(errorMessage(e))
    }
  }

  const more = (e: React.MouseEvent) =>
    contextMenu(e, [
      ...(instance
        ? [
            { label: 'Rename', run: () => setRenaming(true) }
          ]
        : []),
      ...(onFiles ? [{ label: 'Browse files', icon: FolderOpen, run: () => onFiles(isDefault ? 'game:default' : `game:instance:${instanceId}`) }] : []),
      { label: 'Show in Finder', run: () => void api.openContentFolder(target) },
      ...(instance
        ? [
            'separator' as const,
            {
              label: 'Delete instance…',
              danger: true,
              run: async () => {
                const ok = await confirmed({
                  title: `Delete ${instance.name}?`,
                  detail: 'Its mods, settings and worlds move to the Trash, so you can still get them back.',
                  confirmLabel: 'Delete',
                  destructive: true
                })
                if (!ok) return
                await api.deleteInstance(instance.id).catch((err) => toast.error(errorMessage(err)))
                await launcher.refreshInstances()
                onOpen(null)
              }
            }
          ]
        : [])
    ])

  return (
    // The header has its own Play; the new look leaves the title bar's copy out until the game runs.
    <Page title={name} actions={newLook && gameStatus(launcher) === 'ready' ? undefined : actions} className="max-w-[1100px]">
      <div {...drop.handlers} className="relative">
        <DropOverlay show={drop.over} label={`Drop to add ${meta.noun}`} />
        <button onClick={() => onOpen(null)} className="mt-1 flex items-center gap-1.5 text-sm text-fg-3 transition-colors hover:text-fg">
          <ArrowLeft className="size-3.5" />
          Library
        </button>
        <header className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-4">
          <div className="flex min-w-0 flex-1 items-center gap-4">
            {instance ? <InstanceAvatar instance={instance} size={56} /> : <VersionAvatar kind="release" size={56} />}
            <div className="min-w-0">
              {renaming && instance ? (
                <Input
                  autoFocus
                  defaultValue={instance.name}
                  maxLength={60}
                  aria-label="Instance name"
                  className="h-9 w-[320px] text-xl font-semibold"
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') e.currentTarget.blur()
                    if (e.key === 'Escape') setRenaming(false)
                  }}
                  onBlur={(e) => {
                    const next = e.currentTarget.value.trim()
                    setRenaming(false)
                    if (next && next !== instance.name)
                      void api
                        .renameInstance(instance.id, next)
                        .then(launcher.refreshInstances)
                        .catch((err) => toast.error(errorMessage(err)))
                  }}
                />
              ) : (
                <h1 className="truncate text-2xl font-semibold tracking-[-0.015em]" onDoubleClick={() => instance && setRenaming(true)}>
                  {name}
                </h1>
              )}
              <div className="mt-0.5 flex flex-wrap gap-x-1.5 text-base text-fg-2">
                {instance ? (
                  <>
                    <span>
                      {LOADER_LABEL[instance.loader]} {instance.minecraft}
                      {instance.loaderVersion ? ` (loader ${instance.loaderVersion})` : ''}
                    </span>
                    {instance.modpack && <span>· {instance.modpack.title} {instance.modpack.versionNumber}</span>}
                  </>
                ) : (
                  <span>Your main game folder, used when you play a version without an instance</span>
                )}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="icon" tip="More" aria-label="More" onClick={more}>
              <MoreHorizontal />
            </Button>
            <Button className="h-9 px-4" onClick={() => void api.openContentFolder(target)}>
              <FolderOpen />
              Folder
            </Button>
            <Button variant="primary" className="h-9 px-4" disabled={!canPlay} onClick={play} tip={canPlay ? `Play ${name}` : 'Minecraft is already open'}>
              <Play className="fill-current" />
              Play
            </Button>
          </div>
        </header>

        <div className="mt-7 flex flex-wrap items-center gap-2">
          <Segmented label="Content" value={tab} onValueChange={setTab} options={tabs.map((t) => ({ value: t.value, label: t.label }))} />
          <div className="relative w-52">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-fg-3" aria-hidden="true" />
            <Input ref={search} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Filter" aria-label={`Filter ${meta.noun}`} className="pl-8" />
          </div>
          <span className="ml-auto text-sm tabular-nums text-fg-3">{items ? `${shown.length} ${meta.noun}` : ''}</span>
          {DISCOVER_TYPE[tab] && (
            <Button onClick={() => onDiscover(DISCOVER_TYPE[tab]!, instanceId)}>
              <Compass />
              Get more
            </Button>
          )}
          {tab !== 'screenshots' && tab !== 'worlds' && (
            <Button onClick={addFiles} disabled={!isTauri}>
              <Plus />
              Add files…
            </Button>
          )}
        </div>

        <div className="mt-3">
          {items === null ? (
            <Loader2 className="mx-auto mt-10 size-5 animate-spin text-fg-3" />
          ) : shown.length === 0 ? (
            <Group>
              <Empty icon={meta.icon} title={query ? 'Nothing matches' : `No ${meta.noun} yet`}>
                {tab === 'worlds'
                  ? 'Worlds appear here once you’ve played.'
                  : tab === 'screenshots'
                    ? 'Press F2 in the game to take one.'
                    : DISCOVER_TYPE[tab]
                      ? 'Get some from Discover, or drop files here.'
                      : undefined}
              </Empty>
            </Group>
          ) : tab === 'screenshots' ? (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-3">
              {shown.map((s) => (
                <figure key={s.file} className="overflow-hidden rounded-[10px] card">
                  <img src={contentImageUrl(target, tab, s.file)} alt={s.name} loading="lazy" className="aspect-video w-full object-cover" />
                  <figcaption className="truncate px-2.5 py-1.5 text-xs text-fg-3">{formatWhen(s.modified * 1000)}</figcaption>
                </figure>
              ))}
            </div>
          ) : (
            <List>
              {shown.map((item) => (
                <ContentRow key={item.file} item={item} kind={tab} target={target} onChanged={load} />
              ))}
            </List>
          )}
        </div>
      </div>
    </Page>
  )
}

function ContentRow({ item, kind, target, onChanged }: { item: ContentItem; kind: ContentKind; target: Target; onChanged: () => void }) {
  const toggleable = kind === 'mods' || kind === 'resourcepacks' || kind === 'shaderpacks'
  const remove = async () => {
    const ok = await confirmed({
      title: `Move ${item.name} to the Trash?`,
      detail: kind === 'worlds' ? 'You can put it back from the Trash in Finder.' : undefined,
      confirmLabel: 'Move to Trash',
      destructive: true
    })
    if (!ok) return
    await api.removeContent(target, kind, item.file).catch((e) => toast.error(errorMessage(e)))
    onChanged()
  }
  return (
    <div className={cn('group flex min-h-14 items-center gap-3 rounded-[10px] px-2 py-2 transition-colors hover:bg-hover', !item.enabled && 'opacity-55')}>
      {item.icon ? (
        <img src={item.icon} alt="" className="size-9 shrink-0 rounded-[7px] object-cover" style={{ imageRendering: 'pixelated' }} />
      ) : (
        <span className="flex size-9 shrink-0 items-center justify-center rounded-[7px] bg-fill text-fg-3 [&_svg]:size-4">{TABS.find((t) => t.value === kind)?.icon}</span>
      )}
      <div className="min-w-0 flex-1 leading-tight">
        <div className="flex items-baseline gap-2">
          <span className="truncate text-base font-medium">{item.name}</span>
          {item.version && <span className="shrink-0 truncate text-sm text-fg-3">{item.version}</span>}
        </div>
        <div className="mt-0.5 truncate text-sm text-fg-3">
          {item.description ?? (kind === 'worlds' ? `Played ${formatWhen(item.modified * 1000)}` : item.isDir ? 'Folder' : formatBytes(item.size))}
        </div>
      </div>
      <Button
        variant="ghost"
        size="icon-sm"
        tip="Move to Trash"
        aria-label={`Move ${item.name} to the Trash`}
        className="opacity-0 transition-opacity focus-visible:opacity-100 group-hover:opacity-100"
        onClick={remove}
      >
        <Trash2 />
      </Button>
      {toggleable && (
        <Switch
          checked={item.enabled}
          aria-label={item.enabled ? `Turn off ${item.name}` : `Turn on ${item.name}`}
          onCheckedChange={(v) =>
            void api
              .setContentEnabled(target, kind, item.file, v)
              .then(onChanged)
              .catch((e) => toast.error(errorMessage(e)))
          }
        />
      )}
    </div>
  )
}
