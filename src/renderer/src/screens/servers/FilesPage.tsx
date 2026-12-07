import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import {
  ArrowUp,
  Blocks,
  ChevronDown,
  ChevronUp,
  Cog,
  Coffee,
  Database,
  ExternalLink,
  File,
  FileArchive,
  FileCheck,
  FileCode,
  FileImage,
  FileText,
  Folder,
  FolderOpen,
  Globe2,
  Loader2,
  MoreHorizontal,
  Palette,
  Plus,
  RotateCcw,
  ScrollText,
  Search,
  Upload,
  X
} from 'lucide-react'
import { toast } from 'sonner'
import type { FileEntry, Section, ServerStatus, ServerSummary, TextFile } from '@shared/types'
import { useFind } from '@/components/chrome'
import { confirmed, contextMenu, type MenuEntry } from '@/components/overlays'
import { DropOverlay, Empty, Page } from '@/components/layout'
import { Button } from '@/components/ui/button'
import { highlight, langOf } from '@/lib/highlight'
import { useFileDrop } from '@/lib/hooks'
import { getTarget } from '@/lib/remote'
import { cn, errorMessage, formatBytes } from '@/lib/utils'

const fail = (err: unknown) => toast.error(errorMessage(err))
const parentOf = (path: string) => path.split('/').slice(0, -1).join('/')
const nameOf = (path: string) => path.split('/').pop() ?? path
const extOf = (name: string) => (name.includes('.') ? name.split('.').pop()!.toLowerCase() : '')
/** Running these from a file browser would launch a program, so they're shown in Finder instead. */
const RUNNABLE = new Set(['jar', 'app', 'command', 'sh', 'exe', 'bat', 'pkg', 'dmg'])

/**
 * The folder a Files page shows: a server's, or a game folder on the Play side
 * ("game:default", or "game:instance:<id>" for a Library instance).
 */
export interface FileScope {
  id: string
  kind: 'server' | 'game'
  /** "the server folder", "the game folder"… for messages. */
  rootLabel: string
  status?: ServerStatus
}

/** Browse, edit and move the files in a server's folder, without opening Finder. */
export function FilesPage({ server, controls, onNavigate }: { server: ServerSummary; controls: ReactNode; onNavigate: (s: Section) => void }) {
  const scope: FileScope = { id: server.config.id, kind: 'server', rootLabel: 'the server folder', status: server.state.status }
  return <FileManager scope={scope} controls={controls} onNavigate={onNavigate} />
}

/** The same file manager for any folder. */
export function FileManager({ scope, controls, onNavigate }: { scope: FileScope; controls?: ReactNode; onNavigate?: (s: Section) => void }) {
  const id = scope.id
  const remembered = `files-dir-${id}`
  const [dir, setDirState] = useState(() => sessionStorage.getItem(remembered) ?? '')
  const [editing, setEditing] = useState<string | null>(null)
  const setDir = useCallback(
    (next: string) => {
      sessionStorage.setItem(remembered, next)
      setDirState(next)
    },
    [remembered]
  )

  if (editing) return <FileEditor scope={scope} path={editing} onClose={() => setEditing(null)} onDir={setDir} onNavigate={onNavigate} />
  return <FileBrowser scope={scope} controls={controls} dir={dir} setDir={setDir} onEdit={setEditing} />
}

// ------------------------------------------------------------------ crumbs

function Crumbs({ path, onDir, last }: { path: string; onDir: (dir: string) => void; last?: ReactNode }) {
  const parts = path ? path.split('/') : []
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <button className={cn('no-drag shrink-0 transition-colors', parts.length || last ? 'text-fg-3 hover:text-fg' : 'text-fg')} onClick={() => onDir('')}>
        Files
      </button>
      {parts.map((part, i) => (
        <span key={i} className="flex min-w-0 items-center gap-1.5">
          <span className="text-fg-3">/</span>
          <button
            className={cn('no-drag truncate transition-colors', i === parts.length - 1 && !last ? 'text-fg' : 'text-fg-3 hover:text-fg')}
            onClick={() => onDir(parts.slice(0, i + 1).join('/'))}
          >
            {part}
          </button>
        </span>
      ))}
      {last && (
        <>
          <span className="text-fg-3">/</span>
          <span className="truncate text-fg">{last}</span>
        </>
      )}
    </span>
  )
}

// ------------------------------------------------------------------- icons

function EntryIcon({ entry, dir }: { entry: FileEntry; dir: string }) {
  const cls = 'size-[18px] shrink-0'
  if (entry.kind === 'folder') {
    const top = dir === ''
    const name = entry.name.toLowerCase()
    if (top && (/^world(_nether|_the_end)?$/.test(name) || name === 'saves')) return <Globe2 className={cn(cls, 'text-success')} />
    if (top && (name === 'resourcepacks' || name === 'shaderpacks')) return <Palette className={cn(cls, 'text-info')} />
    if (top && name === 'screenshots') return <FileImage className={cn(cls, 'text-info')} />
    if (top && (name === 'plugins' || name === 'mods')) return <Blocks className={cn(cls, 'text-accent')} />
    if (top && (name === 'logs' || name === 'crash-reports')) return <ScrollText className={cn(cls, 'text-fg-3')} />
    if (top && (name === 'config' || name === 'defaultconfigs')) return <Cog className={cn(cls, 'text-fg-3')} />
    return <Folder className={cn(cls, 'fill-accent/25 text-accent')} />
  }
  const ext = extOf(entry.name)
  if (entry.name === 'eula.txt') return <FileCheck className={cn(cls, 'text-fg-3')} />
  if (entry.name === 'server.properties') return <Cog className={cn(cls, 'text-fg-2')} />
  if (entry.image) return <FileImage className={cn(cls, 'text-info')} />
  if (ext === 'jar') return <Coffee className={cn(cls, 'text-warning')} />
  if (ext === 'zip' || ext === 'gz' || ext === 'tar') return <FileArchive className={cn(cls, 'text-fg-3')} />
  if (['dat', 'dat_old', 'mca', 'nbt', 'mcr'].includes(ext)) return <Database className={cn(cls, 'text-fg-3')} />
  if (ext === 'log' || ext === 'txt' || ext === 'md') return <FileText className={cn(cls, 'text-fg-3')} />
  if (entry.text) return <FileCode className={cn(cls, 'text-fg-3')} />
  return <File className={cn(cls, 'text-fg-3')} />
}

// ----------------------------------------------------------------- browser

type SortKey = 'name' | 'size' | 'modified'

/** Whether the files are on this Mac, so Finder and other apps can open them. Another Mac's are downloaded instead. */
const onThisMac = (scope: FileScope) => scope.kind !== 'server' || getTarget() === null
const HIDDEN = 'files-show-hidden'

function FileBrowser({ scope, controls, dir, setDir, onEdit }: { scope: FileScope; controls?: ReactNode; dir: string; setDir: (d: string) => void; onEdit: (p: string) => void }) {
  const id = scope.id
  const showRoot = () => void (scope.kind === 'server' ? window.api.showFolder(id) : window.api.openFile(id, '').catch(fail))
  const [entries, setEntries] = useState<FileEntry[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [showHidden, setShowHidden] = useState(() => localStorage.getItem(HIDDEN) === '1')
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'name', dir: 1 })
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [anchor, setAnchor] = useState<string | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [preview, setPreview] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const list = useRef<HTMLDivElement>(null)
  const search = useRef<HTMLInputElement>(null)
  useFind(search)

  const load = useCallback(
    (select?: string[]) => {
      window.api
        .listFiles(id, dir)
        .then((items) => {
          setEntries(items)
          setError(null)
          if (select) setSelected(new Set(select))
        })
        .catch((err) => {
          // A folder that disappeared: go back to the top.
          if (dir) setDir('')
          else setError(errorMessage(err))
        })
    },
    [id, dir, setDir]
  )

  useEffect(() => {
    setEntries(null)
    setSelected(new Set())
    setQuery('')
    load()
  }, [load])
  // Pick up changes made in Finder when the window comes back.
  useEffect(() => {
    const onFocus = () => load()
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [load])

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    const items = (entries ?? []).filter((e) => (showHidden || !e.hidden) && (!q || e.name.toLowerCase().includes(q)))
    return items.sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === 'folder' ? -1 : 1
      const by =
        sort.key === 'name'
          ? a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
          : sort.key === 'size'
            ? (a.kind === 'folder' ? (a.items ?? 0) - (b.items ?? 0) : a.size - b.size)
            : a.modified - b.modified
      return by * sort.dir
    })
  }, [entries, showHidden, query, sort])

  const chosen = visible.filter((e) => selected.has(e.path))
  const closePreview = useCallback(() => setPreview(null), [])
  const run = async (key: string, fn: () => Promise<unknown>, done?: string) => {
    setBusy(key)
    try {
      await fn()
      if (done) toast(done)
    } catch (err) {
      fail(err)
    } finally {
      setBusy(null)
    }
  }

  // ------------------------------------------------------------- actions

  const open = (e: FileEntry) => {
    if (e.kind === 'folder') return setDir(e.path)
    if (e.text) return onEdit(e.path)
    if (e.image) return setPreview(e.path)
    const ext = extOf(e.name)
    if (ext === 'zip') return void extract(e)
    if (!onThisMac(scope)) return void window.api.exportFiles(id, [e.path]).catch(fail)
    if (RUNNABLE.has(ext)) {
      toast(`${e.name} is a program, so it isn’t opened from here.`, { action: { label: 'Show in Finder', onClick: () => void window.api.revealFile(id, e.path) } })
      return
    }
    window.api.openFile(id, e.path).catch(fail)
  }

  const extract = async (e: FileEntry) => {
    if (!(await confirmed({ title: `Extract “${e.name}” here?`, detail: 'Its contents go into a new folder next to it.', confirmLabel: 'Extract' }))) return
    run('extract', async () => load([await window.api.extractZip(id, e.path)]), 'Extracted')
  }

  const trash = async (items: FileEntry[]) => {
    if (!items.length) return
    const what = items.length === 1 ? `“${items[0].name}”` : `${items.length} items`
    if (!(await confirmed({ title: `Move ${what} to the Trash?`, detail: 'You can put it back from the Trash in Finder.', confirmLabel: 'Move to Trash', destructive: true }))) return
    run('trash', async () => {
      await window.api.trashFiles(id, items.map((i) => i.path))
      load([])
    })
  }

  const freeName = (base: string, ext = '') => {
    const taken = new Set((entries ?? []).map((e) => e.name.toLowerCase()))
    for (let i = 1; ; i++) {
      const name = `${base}${i > 1 ? ` ${i}` : ''}${ext}`
      if (!taken.has(name.toLowerCase())) return name
    }
  }

  const create = (kind: 'file' | 'folder') =>
    run('create', async () => {
      const path = await window.api.createFile(id, dir, kind === 'folder' ? freeName('New folder') : freeName('untitled', '.txt'), kind)
      load([path])
      setRenaming(path)
    })

  const upload = (sources?: string[]) =>
    run('upload', async () => {
      const n = await window.api.uploadFiles(id, dir, sources)
      if (n) {
        toast(`Added ${n === 1 ? 'one item' : `${n} items`}`)
        load()
      }
    })

  const commitRename = (entry: FileEntry, name: string) => {
    setRenaming(null)
    if (!name.trim() || name === entry.name) return
    run('rename', async () => load([await window.api.renameFile(id, entry.path, name)]))
  }

  const drop = useFileDrop((paths) => upload(paths))

  // ---------------------------------------------------------- selection

  const click = (e: MouseEvent, entry: FileEntry) => {
    list.current?.focus()
    if (e.shiftKey && anchor) {
      const a = visible.findIndex((v) => v.path === anchor)
      const b = visible.findIndex((v) => v.path === entry.path)
      const [from, to] = a < b ? [a, b] : [b, a]
      setSelected(new Set(visible.slice(from, to + 1).map((v) => v.path)))
      return
    }
    if (e.metaKey) {
      const next = new Set(selected)
      if (next.has(entry.path)) next.delete(entry.path)
      else next.add(entry.path)
      setSelected(next)
    } else setSelected(new Set([entry.path]))
    setAnchor(entry.path)
  }

  const menuFor = (items: FileEntry[]): MenuEntry[] => {
    const one = items.length === 1 ? items[0] : null
    const runnable = one && RUNNABLE.has(extOf(one.name))
    return [
      ...(one ? [{ label: one.kind === 'folder' ? 'Open' : one.text ? 'Edit' : 'Open', run: () => open(one) }] : []),
      ...(one && one.kind === 'file' && !one.text && !runnable ? [{ label: 'Open as text', run: () => onEdit(one.path) }] : []),
      ...(one && one.kind === 'file' && !runnable && onThisMac(scope) ? [{ label: 'Open with default app', run: () => void window.api.openFile(id, one.path).catch(fail) }] : []),
      ...(one && onThisMac(scope) ? [{ label: 'Show in Finder', run: () => void window.api.revealFile(id, one.path) }] : []),
      'separator' as const,
      ...(one ? [{ label: 'Rename', run: () => setRenaming(one.path) }, { label: 'Duplicate', run: () => run('dup', async () => load([await window.api.duplicateFile(id, one.path)])) }] : []),
      {
        label: items.length === 1 ? 'Compress' : `Compress ${items.length} items`,
        run: () => run('zip', async () => load([await window.api.compressFiles(id, items.map((i) => i.path))]), 'Compressed')
      },
      ...(one && extOf(one.name) === 'zip' ? [{ label: 'Extract here', run: () => void extract(one) }] : []),
      {
        label: onThisMac(scope) ? 'Save a copy…' : 'Download…',
        run: () => run('export', async () => void (await window.api.exportFiles(id, items.map((i) => i.path))))
      },
      ...(one && onThisMac(scope) ? [{ label: 'Copy path', run: () => void window.api.filePath(id, one.path).then((p) => window.api.copyText(p)) }] : []),
      'separator' as const,
      { label: 'Move to Trash', danger: true, shortcut: '⌘⌫', run: () => void trash(items) }
    ]
  }

  const backgroundMenu = (e: MouseEvent) => {
    setSelected(new Set())
    contextMenu(e, [
      { label: 'New folder', run: () => create('folder') },
      { label: 'New text file', run: () => create('file') },
      { label: 'Add files…', run: () => upload() },
      'separator',
      { label: showHidden ? 'Hide hidden files' : 'Show hidden files', run: toggleHidden },
      ...(onThisMac(scope) ? [{ label: 'Show in Finder', run: () => (dir ? void window.api.revealFile(id, dir) : showRoot()) }] : [])
    ])
  }

  const toggleHidden = () => {
    localStorage.setItem(HIDDEN, showHidden ? '0' : '1')
    setShowHidden(!showHidden)
  }

  const onKey = (e: KeyboardEvent) => {
    if (renaming) return
    const index = visible.findIndex((v) => v.path === anchor)
    const move = (to: number) => {
      const target = visible[Math.max(0, Math.min(visible.length - 1, to))]
      if (!target) return
      setSelected(new Set([target.path]))
      setAnchor(target.path)
      list.current?.querySelector(`[data-path="${CSS.escape(target.path)}"]`)?.scrollIntoView({ block: 'nearest' })
    }
    if (e.key === 'ArrowDown' && !e.metaKey) return (e.preventDefault(), move(index + 1))
    if (e.key === 'ArrowUp' && !e.metaKey) return (e.preventDefault(), move(index < 0 ? 0 : index - 1))
    if ((e.key === 'Enter' || (e.key === 'ArrowDown' && e.metaKey)) && chosen.length === 1) return (e.preventDefault(), open(chosen[0]))
    if (e.key === 'ArrowUp' && e.metaKey && dir) return (e.preventDefault(), setDir(parentOf(dir)))
    if (e.key === 'Backspace' && e.metaKey && chosen.length) return (e.preventDefault(), void trash(chosen))
    if (e.key === 'a' && e.metaKey) return (e.preventDefault(), setSelected(new Set(visible.map((v) => v.path))))
    if (e.key === 'Escape') setSelected(new Set())
  }

  const header = (key: SortKey, label: string, className?: string) => (
    <button
      className={cn('flex items-center gap-1 text-left transition-colors hover:text-fg', sort.key === key && 'text-fg-2', className)}
      onClick={() => setSort((s) => ({ key, dir: s.key === key ? (s.dir === 1 ? -1 : 1) : key === 'name' ? 1 : -1 }))}
    >
      {label}
      {sort.key === key && (sort.dir === 1 ? <ChevronUp className="size-3" /> : <ChevronDown className="size-3" />)}
    </button>
  )

  const totalSize = chosen.reduce((sum, e) => sum + e.size, 0)

  return (
    <Page
      title={<Crumbs path={dir} onDir={setDir} />}
      fill
      actions={
        <>
          <label className="no-drag mr-1 flex h-8 w-48 items-center gap-2 rounded-[var(--radius-control)] bg-fill px-2.5 text-fg-3 focus-within:bg-fill-strong">
            <Search className="size-3.5 shrink-0" />
            <input
              ref={search}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter"
              aria-label="Filter files"
              className="min-w-0 flex-1 bg-transparent text-base text-fg outline-none placeholder:text-fg-3"
            />
            {query && (
              <button onClick={() => setQuery('')} aria-label="Clear filter" className="text-fg-3 hover:text-fg">
                <X className="size-3.5" />
              </button>
            )}
          </label>
          <Button variant="ghost" size="icon" disabled={!dir} onClick={() => setDir(parentOf(dir))} tip="Enclosing folder" shortcut="⌘↑" aria-label="Enclosing folder">
            <ArrowUp />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            tip="New"
            aria-label="New file or folder"
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect()
              contextMenu({ clientX: r.left, clientY: r.bottom + 4 }, [
                { label: 'New folder', run: () => create('folder') },
                { label: 'New text file', run: () => create('file') }
              ])
            }}
          >
            <Plus />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            tip="More"
            aria-label="More"
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect()
              contextMenu({ clientX: r.left - 150, clientY: r.bottom + 4 }, [
                { label: showHidden ? 'Hide hidden files' : 'Show hidden files', run: toggleHidden },
                { label: 'Refresh', run: () => load() },
                ...(onThisMac(scope) ? [{ label: 'Show in Finder', run: () => (dir ? void window.api.revealFile(id, dir) : showRoot()) }] : [])
              ])
            }}
          >
            <MoreHorizontal />
          </Button>
          <Button onClick={() => upload()} disabled={busy === 'upload'} tip="Copy files from your Mac into this folder">
            {busy === 'upload' ? <Loader2 className="animate-spin" /> : <Upload />}
            Add files
          </Button>
          {controls && (
            <>
              <span className="mx-1 h-5 w-px bg-separator" aria-hidden="true" />
              {controls}
            </>
          )}
        </>
      }
    >
      <div className="relative flex h-full flex-col" {...drop.handlers}>
        <div className="grid h-8 shrink-0 grid-cols-[minmax(0,1fr)_110px_170px] items-center gap-4 border-b border-separator px-8 text-sm text-fg-3">
          {header('name', 'Name')}
          {header('size', 'Size', 'justify-end')}
          {header('modified', 'Modified')}
        </div>
        <div
          ref={list}
          tabIndex={0}
          role="listbox"
          aria-multiselectable="true"
          aria-label="Files"
          onKeyDown={onKey}
          onClick={(e) => e.target === e.currentTarget && setSelected(new Set())}
          onContextMenu={(e) => e.target === e.currentTarget && backgroundMenu(e)}
          className="min-h-0 flex-1 overflow-y-auto px-4 py-1.5 outline-none"
        >
          {entries === null && !error && (
            <div className="flex justify-center py-16 text-fg-3">
              <Loader2 className="size-5 animate-spin" />
            </div>
          )}
          {error && <Empty icon={<FolderOpen />} title="This folder can’t be read">{error}</Empty>}
          {entries && visible.length === 0 && (
            <Empty icon={<FolderOpen />} title={query ? `Nothing matches “${query}”` : 'This folder is empty'}>
              {!query && 'Drag files here from Finder, or use Add files.'}
            </Empty>
          )}
          {visible.map((entry) => {
            const isSelected = selected.has(entry.path)
            return (
              <div
                key={entry.path}
                data-path={entry.path}
                role="option"
                aria-selected={isSelected}
                onClick={(e) => click(e, entry)}
                onDoubleClick={() => open(entry)}
                onContextMenu={(e) => {
                  const items = isSelected ? chosen : [entry]
                  if (!isSelected) {
                    setSelected(new Set([entry.path]))
                    setAnchor(entry.path)
                  }
                  contextMenu(e, menuFor(items))
                }}
                className={cn(
                  'grid h-9 cursor-default grid-cols-[minmax(0,1fr)_110px_170px] items-center gap-4 rounded-[8px] px-4 text-base',
                  isSelected ? 'bg-accent/15' : 'hover:bg-hover',
                  entry.hidden && 'opacity-60'
                )}
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <EntryIcon entry={entry} dir={dir} />
                  {renaming === entry.path ? (
                    <RenameField name={entry.name} onDone={(name) => commitRename(entry, name)} />
                  ) : (
                    <span className="truncate">{entry.name}</span>
                  )}
                </span>
                <span className="text-right text-sm tabular-nums text-fg-3">
                  {entry.kind === 'folder' ? (entry.items === 1 ? '1 item' : `${entry.items ?? 0} items`) : formatBytes(entry.size)}
                </span>
                <span className="truncate text-sm tabular-nums text-fg-3">{formatDate(entry.modified)}</span>
              </div>
            )
          })}
        </div>
        <footer className="flex h-8 shrink-0 items-center justify-between gap-4 border-t border-separator px-8 text-sm text-fg-3">
          <span>
            {visible.length === 1 ? '1 item' : `${visible.length} items`}
            {chosen.length > 0 && ` · ${chosen.length} selected${totalSize ? `, ${formatBytes(totalSize)}` : ''}`}
          </span>
          <span className="truncate">Double-click to open · drop files from Finder to add them</span>
        </footer>
        <DropOverlay show={drop.over} label={`Add to ${dir ? nameOf(dir) : scope.rootLabel}`} />
      </div>
      <ImagePreview scope={scope} path={preview} onClose={closePreview} />
    </Page>
  )
}

function RenameField({ name, onDone }: { name: string; onDone: (name: string) => void }) {
  const ref = useRef<HTMLInputElement>(null)
  const done = useRef(false)
  useEffect(() => {
    const input = ref.current
    if (!input) return
    input.focus()
    // Select the name without its extension, like Finder.
    const dot = name.lastIndexOf('.')
    input.setSelectionRange(0, dot > 0 ? dot : name.length)
  }, [name])
  const finish = (value: string) => {
    if (done.current) return
    done.current = true
    onDone(value)
  }
  return (
    <input
      ref={ref}
      defaultValue={name}
      aria-label="New name"
      spellCheck={false}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Enter') finish(e.currentTarget.value)
        if (e.key === 'Escape') finish(name)
      }}
      onBlur={(e) => finish(e.currentTarget.value)}
      className="selectable -my-1 h-7 min-w-0 flex-1 rounded-[6px] bg-canvas px-1.5 text-base text-fg outline-2 outline-accent/70"
    />
  )
}

function formatDate(ms: number): string {
  const d = new Date(ms)
  const today = new Date()
  const yesterday = new Date(Date.now() - 86_400_000)
  const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  if (d.toDateString() === today.toDateString()) return `Today, ${time}`
  if (d.toDateString() === yesterday.toDateString()) return `Yesterday, ${time}`
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric' }) + `, ${time}`
}

// ----------------------------------------------------------------- preview

function ImagePreview({ scope, path, onClose }: { scope: FileScope; path: string | null; onClose: () => void }) {
  const [src, setSrc] = useState<string | null>(null)
  const [size, setSize] = useState<{ w: number; h: number } | null>(null)
  useEffect(() => {
    setSrc(null)
    setSize(null)
    if (path) window.api.readImageFile(scope.id, path).then(setSrc).catch((err) => (fail(err), onClose()))
  }, [path, scope.id, onClose])
  const small = size && size.w <= 128

  return (
    <DialogPrimitive.Root open={!!path} onOpenChange={(v) => !v && onClose()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 animate-fade-in bg-[var(--scrim)]" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          className="fixed left-1/2 top-1/2 z-50 flex max-h-[calc(100vh-80px)] min-w-[320px] max-w-[calc(100vw-80px)] -translate-x-1/2 -translate-y-1/2 animate-pop-in flex-col overflow-hidden rounded-[16px] bg-menu shadow-[0_0_0_0.5px_rgb(var(--tint-rgb)/0.14),0_24px_60px_var(--drop-strong)]"
        >
          <header className="flex h-12 shrink-0 items-center gap-3 pl-5 pr-2.5">
            <DialogPrimitive.Title className="min-w-0 flex-1 truncate text-base font-medium">{path && nameOf(path)}</DialogPrimitive.Title>
            {size && <span className="text-sm tabular-nums text-fg-3">{size.w} × {size.h}</span>}
            {path && onThisMac(scope) && (
              <Button variant="ghost" size="icon-sm" tip="Open with default app" aria-label="Open with default app" onClick={() => window.api.openFile(scope.id, path).catch(fail)}>
                <ExternalLink />
              </Button>
            )}
            <DialogPrimitive.Close asChild>
              <Button variant="ghost" size="icon-sm" tip="Close" aria-label="Close">
                <X />
              </Button>
            </DialogPrimitive.Close>
          </header>
          <div className="flex min-h-[240px] flex-1 items-center justify-center overflow-auto bg-[repeating-conic-gradient(rgb(var(--tint-rgb)/0.05)_0_25%,transparent_0_50%)] bg-[length:16px_16px] p-6">
            {src ? (
              <img
                src={src}
                alt=""
                onLoad={(e) => setSize({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
                className="max-h-[calc(100vh-200px)] max-w-full object-contain"
                style={small ? { imageRendering: 'pixelated', width: Math.min(256, (size?.w ?? 64) * 4) } : undefined}
              />
            ) : (
              <Loader2 className="size-5 animate-spin text-fg-3" />
            )}
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}

// ------------------------------------------------------------------ editor

/** A text editor for config files, with line numbers, light colouring and ⌘S. */
function FileEditor({ scope, path, onClose, onDir, onNavigate }: { scope: FileScope; path: string; onClose: () => void; onDir: (d: string) => void; onNavigate?: (s: Section) => void }) {
  const id = scope.id
  const name = nameOf(path)
  const [file, setFile] = useState<TextFile | null>(null)
  const [text, setText] = useState('')
  const [saving, setSaving] = useState(false)
  const [cursor, setCursor] = useState({ line: 1, col: 1 })
  const area = useRef<HTMLTextAreaElement>(null)
  const dirty = !!file && text !== file.text
  const lang = langOf(name)
  // The page re-renders as the server's status changes; that must not reload the file.
  const closeRef = useRef(onClose)
  closeRef.current = onClose

  useEffect(() => {
    window.api
      .readTextFile(id, path)
      .then((f) => {
        setFile(f)
        setText(f.text)
      })
      .catch((err) => {
        fail(err)
        closeRef.current()
      })
  }, [id, path])

  const save = useCallback(async () => {
    if (!file || !dirty || saving) return
    setSaving(true)
    try {
      const modified = await window.api.writeTextFile(id, path, text, file.modified)
      setFile({ ...file, text, modified })
      toast('Saved')
    } catch (err) {
      fail(err)
    } finally {
      setSaving(false)
    }
  }, [file, dirty, saving, id, path, text])

  // ⌘S saves from anywhere on the page.
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 's' && e.metaKey) {
        e.preventDefault()
        void save()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [save])

  const leave = async (then: () => void) => {
    if (dirty && !(await confirmed({ title: `Discard changes to “${name}”?`, detail: 'Your edits haven’t been saved.', confirmLabel: 'Discard', destructive: true }))) return
    then()
  }

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // Tab indents with spaces: YAML doesn't allow tab characters.
    if (e.key === 'Tab' && !e.metaKey && !e.ctrlKey) {
      e.preventDefault()
      const el = e.currentTarget
      const { selectionStart: s, selectionEnd: end } = el
      const next = text.slice(0, s) + '  ' + text.slice(end)
      setText(next)
      requestAnimationFrame(() => el.setSelectionRange(s + 2, s + 2))
    }
    if (e.key === 'Escape') void leave(onClose)
  }

  const trackCursor = () => {
    const el = area.current
    if (!el) return
    const before = text.slice(0, el.selectionStart)
    const line = before.split('\n').length
    setCursor({ line, col: el.selectionStart - before.lastIndexOf('\n') })
  }

  const lines = useMemo(() => text.split('\n').length, [text])
  const painted = useMemo(() => highlight(text, lang), [text, lang])
  const running = scope.status === 'running'
  const managed = !!onNavigate && scope.kind === 'server' && (name === 'server.properties' || name === 'whitelist.json' || name === 'ops.json' || name === 'banned-players.json')

  return (
    <Page
      title={
        <Crumbs
          path={parentOf(path)}
          onDir={(d) => void leave(() => (onDir(d), onClose()))}
          last={
            <span className="flex items-center gap-2">
              {name}
              {dirty && <span className="size-2 rounded-full bg-fg-2" aria-label="Unsaved changes" />}
            </span>
          }
        />
      }
      fill
      actions={
        <>
          {onThisMac(scope) && (
            <Button variant="ghost" size="icon" tip="Open with default app" aria-label="Open with default app" onClick={() => window.api.openFile(id, path).catch(fail)}>
              <ExternalLink />
            </Button>
          )}
          <Button variant="ghost" size="icon" disabled={!dirty} tip="Revert to the saved file" aria-label="Revert" onClick={() => file && setText(file.text)}>
            <RotateCcw />
          </Button>
          <Button onClick={() => void leave(onClose)}>Close</Button>
          <Button variant="primary" disabled={!dirty || saving} onClick={() => void save()} tip="Save" shortcut="⌘S">
            {saving && <Loader2 className="animate-spin" />}
            Save
          </Button>
        </>
      }
    >
      <div className="flex h-full flex-col">
        {managed && (
          <div className="mx-6 mb-2 flex items-center gap-3 rounded-[10px] bg-info/10 px-4 py-2 text-sm text-fg-2">
            <span className="min-w-0 flex-1">
              {name === 'server.properties'
                ? `Settings has a friendlier editor for this file.${running ? ' Edits made here apply at the next restart.' : ''}`
                : `Players has a friendlier editor for this file.${running ? ' The server may overwrite edits made here while it runs.' : ''}`}
            </span>
            <Button size="sm" onClick={() => void leave(() => onNavigate?.(name === 'server.properties' ? 'settings' : 'players'))}>
              Open {name === 'server.properties' ? 'Settings' : 'Players'}
            </Button>
          </div>
        )}
        {file === null ? (
          <div className="flex flex-1 justify-center py-16 text-fg-3">
            <Loader2 className="size-5 animate-spin" />
          </div>
        ) : (
          <div className="min-h-0 flex-1 overflow-auto border-t border-separator font-mono" style={{ fontSize: 'var(--console-size)', lineHeight: '1.6' }}>
            <div className="flex min-h-full w-max min-w-full">
              <div aria-hidden="true" className="sticky left-0 z-10 shrink-0 select-none bg-canvas py-3 pl-6 pr-4 text-right tabular-nums text-fg-3/70">
                {Array.from({ length: lines }, (_, i) => (
                  <div key={i} className={cn(i + 1 === cursor.line && 'text-fg-2')}>
                    {i + 1}
                  </div>
                ))}
              </div>
              <div className="relative min-w-0 flex-1">
                <div aria-hidden="true" className="pointer-events-none whitespace-pre py-3 pl-2 pr-10" style={{ color: 'var(--log-fg)' }}>
                  {painted}
                </div>
                <textarea
                  ref={area}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  onKeyDown={onKey}
                  onKeyUp={trackCursor}
                  onClick={trackCursor}
                  onSelect={trackCursor}
                  spellCheck={false}
                  autoCapitalize="off"
                  autoCorrect="off"
                  wrap="off"
                  aria-label={`Contents of ${name}`}
                  className="selectable absolute inset-0 resize-none overflow-hidden whitespace-pre bg-transparent py-3 pl-2 pr-10 text-transparent caret-fg outline-none selection:bg-accent/30"
                  style={{ font: 'inherit', lineHeight: 'inherit' }}
                />
              </div>
            </div>
          </div>
        )}
        <footer className="flex h-8 shrink-0 items-center justify-between gap-4 border-t border-separator px-6 text-sm text-fg-3">
          <span className="tabular-nums">
            Line {cursor.line}, column {cursor.col}
          </span>
          <span className="tabular-nums">
            {lines} lines · {formatBytes(new Blob([text]).size)} · {dirty ? 'Edited' : 'Saved'}
          </span>
        </footer>
      </div>
    </Page>
  )
}
