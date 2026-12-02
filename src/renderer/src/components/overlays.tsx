import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import * as Menu from '@radix-ui/react-dropdown-menu'
import {
  AlertTriangle,
  Archive,
  ArchiveRestore,
  Ban,
  Circle,
  ClipboardCopy,
  Copy,
  Download,
  Eye,
  EyeOff,
  FileText,
  FolderOpen,
  FolderPlus,
  FilePlus,
  FileArchive,
  Pencil,
  Power,
  PowerOff,
  RefreshCw,
  ShieldCheck,
  ShieldOff,
  SquareArrowOutUpRight,
  Trash2,
  Upload,
  UserCheck,
  UserMinus,
  UserX,
  type LucideIcon
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from './ui/button'
import { Checkbox } from './ui/checkbox'
import { Input } from './ui/input'

// App-drawn right-click menus and confirmation dialogs, opened from anywhere with
// contextMenu() and confirmDialog(), so nothing falls back to the system's look.

type Listener = () => void
function store<T>(initial: T) {
  let value = initial
  const listeners = new Set<Listener>()
  return {
    get: () => value,
    set: (next: T) => {
      value = next
      listeners.forEach((l) => l())
    },
    subscribe: (l: Listener) => {
      listeners.add(l)
      return () => listeners.delete(l)
    }
  }
}

// ---------------------------------------------------------------- context menu

export type MenuEntry =
  | { label: string; run: () => void; danger?: boolean; disabled?: boolean; shortcut?: string; icon?: LucideIcon }
  | 'separator'

/** Icons for common menu items, matched by label so every menu gets them without extra wiring. */
const MENU_ICONS: [RegExp, LucideIcon][] = [
  [/^show in finder|^open folder/i, FolderOpen],
  [/^open with/i, SquareArrowOutUpRight],
  [/^open as text|^edit/i, FileText],
  [/^open/i, SquareArrowOutUpRight],
  [/^new folder/i, FolderPlus],
  [/^new .*file/i, FilePlus],
  [/^add files|^import|^upload/i, Upload],
  [/^save a copy|^export|^download/i, Download],
  [/^rename/i, Pencil],
  [/^duplicate/i, Copy],
  [/^copy/i, ClipboardCopy],
  [/^compress/i, FileArchive],
  [/^extract/i, Archive],
  [/^restore/i, ArchiveRestore],
  [/^refresh|^reload/i, RefreshCw],
  [/^show hidden/i, Eye],
  [/^hide hidden/i, EyeOff],
  [/^make operator/i, ShieldCheck],
  [/^remove operator/i, ShieldOff],
  [/^add to allowed/i, UserCheck],
  [/^remove from allowed/i, UserMinus],
  [/^kick/i, UserX],
  [/^unban/i, UserCheck],
  [/^ban/i, Ban],
  [/^turn on/i, Power],
  [/^turn off/i, PowerOff],
  [/trash|^delete|^remove/i, Trash2]
]

function iconFor(label: string): LucideIcon {
  return MENU_ICONS.find(([pattern]) => pattern.test(label))?.[1] ?? Circle
}

const menuStore = store<{ x: number; y: number; items: MenuEntry[] } | null>(null)

/** Opens a menu at the pointer. Pass the mouse event from onContextMenu or onClick. */
export function contextMenu(e: { clientX: number; clientY: number; preventDefault?: () => void }, items: MenuEntry[]): void {
  e.preventDefault?.()
  menuStore.set({ x: e.clientX, y: e.clientY, items })
}

function ContextMenuHost() {
  const menu = useSyncExternalStore(menuStore.subscribe, menuStore.get)
  if (!menu) return null
  return (
    <Menu.Root open onOpenChange={(open) => !open && menuStore.set(null)} modal={false}>
      <Menu.Trigger asChild>
        <span aria-hidden="true" style={{ position: 'fixed', left: menu.x, top: menu.y, width: 1, height: 1 }} />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content
          align="start"
          side="bottom"
          sideOffset={2}
          collisionPadding={8}
          className="z-50 min-w-[200px] animate-pop-in rounded-[var(--radius-menu)] bg-menu p-1 shadow-[0_0_0_0.5px_rgb(var(--tint-rgb)/0.14),0_16px_40px_var(--drop-strong)]"
          onCloseAutoFocus={(e) => e.preventDefault()}
        >
          {menu.items.map((item, i) =>
            item === 'separator' ? (
              <Menu.Separator key={i} className="mx-2 my-1 h-px bg-separator" />
            ) : (
              <Menu.Item
                key={i}
                disabled={item.disabled}
                onSelect={() => {
                  menuStore.set(null)
                  item.run()
                }}
                className={cn(
                  'flex h-8 items-center gap-2.5 rounded-[7px] px-2.5 text-base outline-none data-[disabled]:opacity-40 data-[highlighted]:bg-tint/[0.09]',
                  item.danger ? 'text-danger' : 'text-fg'
                )}
              >
                <MenuIcon icon={item.icon ?? iconFor(item.label)} danger={item.danger} />
                <span className="flex-1">{item.label}</span>
                {item.shortcut && <kbd className="ml-4 font-sans text-sm text-fg-3">{item.shortcut}</kbd>}
              </Menu.Item>
            )
          )}
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  )
}

function MenuIcon({ icon: Icon, danger }: { icon: LucideIcon; danger?: boolean }) {
  // Unmatched labels get an empty slot, so labels still line up.
  if (Icon === Circle) return <span aria-hidden="true" className="size-4 shrink-0" />
  return <Icon aria-hidden="true" className={cn('size-4 shrink-0', danger ? 'text-danger' : 'text-fg-2')} strokeWidth={1.75} />
}

// ---------------------------------------------------------------- dialogs

export interface ConfirmRequest {
  title: string
  detail?: ReactNode
  confirmLabel: string
  destructive?: boolean
  /** The user must type this exactly before confirming, for things that are hard to undo. */
  typeToConfirm?: string
  /** An optional checkbox, such as "Keep a backup first". */
  checkbox?: { label: string; defaultChecked: boolean }
}

interface Pending extends ConfirmRequest {
  resolve: (result: { confirmed: boolean; checked: boolean }) => void
}

const dialogStore = store<Pending | null>(null)

export function confirmDialog(request: ConfirmRequest): Promise<{ confirmed: boolean; checked: boolean }> {
  return new Promise((resolve) => dialogStore.set({ ...request, resolve }))
}

/** Shorthand when there's no checkbox. */
export async function confirmed(request: ConfirmRequest): Promise<boolean> {
  return (await confirmDialog(request)).confirmed
}

function DialogHost() {
  const pending = useSyncExternalStore(dialogStore.subscribe, dialogStore.get)
  const [typed, setTyped] = useState('')
  const [checked, setChecked] = useState(false)
  const confirmRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    setTyped('')
    setChecked(pending?.checkbox?.defaultChecked ?? false)
  }, [pending])

  const close = (confirmedValue: boolean) => {
    pending?.resolve({ confirmed: confirmedValue, checked })
    dialogStore.set(null)
  }
  const blocked = !!pending?.typeToConfirm && typed !== pending.typeToConfirm

  return (
    <DialogPrimitive.Root open={!!pending} onOpenChange={(open) => !open && close(false)}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 animate-fade-in bg-[var(--scrim)]" />
        <DialogPrimitive.Content
          onOpenAutoFocus={(e) => {
            // Destructive dialogs focus Cancel, so a stray Return doesn't delete anything.
            if (pending?.destructive || pending?.typeToConfirm) return
            e.preventDefault()
            confirmRef.current?.focus()
          }}
          className="fixed left-1/2 top-1/2 z-50 w-[420px] -translate-x-1/2 -translate-y-1/2 animate-pop-in rounded-[16px] bg-menu p-6 shadow-[0_0_0_0.5px_rgb(var(--tint-rgb)/0.14),0_24px_60px_var(--drop-strong)]"
        >
          {pending && (
            <form
              onSubmit={(e) => {
                e.preventDefault()
                if (!blocked) close(true)
              }}
            >
              <div className="flex gap-3.5">
                {pending.destructive && (
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-danger/15 text-danger">
                    <AlertTriangle className="size-[18px]" />
                  </span>
                )}
                <div className="min-w-0">
                  <DialogPrimitive.Title className="text-lg font-semibold">{pending.title}</DialogPrimitive.Title>
                  {pending.detail && <DialogPrimitive.Description className="mt-1.5 whitespace-pre-line text-base text-fg-2">{pending.detail}</DialogPrimitive.Description>}
                </div>
              </div>
              {pending.typeToConfirm && (
                <label className="mt-5 block text-sm text-fg-2">
                  Type <span className="selectable font-semibold text-fg">{pending.typeToConfirm}</span> to confirm
                  <Input autoFocus value={typed} onChange={(e) => setTyped(e.target.value)} className="mt-2" aria-label="Confirmation" />
                </label>
              )}
              {pending.checkbox && (
                <label className="mt-4 flex items-center gap-2.5 text-base">
                  <Checkbox checked={checked} onCheckedChange={(v) => setChecked(v === true)} />
                  {pending.checkbox.label}
                </label>
              )}
              <div className="mt-6 flex justify-end gap-2">
                <Button onClick={() => close(false)}>Cancel</Button>
                <Button ref={confirmRef} type="submit" variant={pending.destructive ? 'danger' : 'primary'} disabled={blocked}>
                  {pending.confirmLabel}
                </Button>
              </div>
            </form>
          )}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}

export function OverlayHosts() {
  return (
    <>
      <ContextMenuHost />
      <DialogHost />
    </>
  )
}
