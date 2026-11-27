import { useRef, useState, type CSSProperties, type ReactNode } from 'react'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import { Paintbrush } from 'lucide-react'
import type { ServerKind } from '@shared/types'
import { cn } from '@/lib/utils'
import { ServerAvatar } from './icons'
import { Button } from './ui/button'
import { Input } from './ui/input'
import { Tip } from './ui/tooltip'

// Minecraft formats server-list text with § codes: a colour (0–f) or a style
// (l bold, o italic, n underline, m strikethrough, k scrambled, r reset).

export const COLORS: { code: string; name: string; hex: string }[] = [
  { code: '0', name: 'Black', hex: '#000000' },
  { code: '1', name: 'Dark blue', hex: '#0000AA' },
  { code: '2', name: 'Dark green', hex: '#00AA00' },
  { code: '3', name: 'Dark aqua', hex: '#00AAAA' },
  { code: '4', name: 'Dark red', hex: '#AA0000' },
  { code: '5', name: 'Dark purple', hex: '#AA00AA' },
  { code: '6', name: 'Gold', hex: '#FFAA00' },
  { code: '7', name: 'Grey', hex: '#AAAAAA' },
  { code: '8', name: 'Dark grey', hex: '#555555' },
  { code: '9', name: 'Blue', hex: '#5555FF' },
  { code: 'a', name: 'Green', hex: '#55FF55' },
  { code: 'b', name: 'Aqua', hex: '#55FFFF' },
  { code: 'c', name: 'Red', hex: '#FF5555' },
  { code: 'd', name: 'Light purple', hex: '#FF55FF' },
  { code: 'e', name: 'Yellow', hex: '#FFFF55' },
  { code: 'f', name: 'White', hex: '#FFFFFF' }
]

const STYLES: { code: string; label: ReactNode; name: string }[] = [
  { code: 'l', label: <b>B</b>, name: 'Bold' },
  { code: 'o', label: <i>I</i>, name: 'Italic' },
  { code: 'n', label: <u>U</u>, name: 'Underline' },
  { code: 'm', label: <s>S</s>, name: 'Strikethrough' },
  { code: 'k', label: '?!', name: 'Scrambled' },
  { code: 'r', label: '⌫', name: 'Reset formatting' }
]

/** Renders §-formatted text the way the Minecraft server list does. */
export function MotdText({ text, className }: { text: string; className?: string }) {
  const lines = text.split('\n').slice(0, 2)
  return (
    <span className={className}>
      {lines.map((line, i) => (
        <span key={i} className="block min-h-[1.25em] whitespace-pre">
          {segments(line).map((seg, j) => (
            <span key={j} style={seg.style}>
              {seg.style.textShadow === 'scramble' ? seg.text.replace(/\S/g, '▒') : seg.text}
            </span>
          ))}
        </span>
      ))}
    </span>
  )
}

function segments(line: string): { text: string; style: CSSProperties }[] {
  const out: { text: string; style: CSSProperties }[] = []
  let style: CSSProperties = { color: '#AAAAAA' }
  let buffer = ''
  const flush = () => {
    if (buffer) out.push({ text: buffer, style: { ...style } })
    buffer = ''
  }
  for (let i = 0; i < line.length; i++) {
    const code = line[i] === '§' ? line[i + 1]?.toLowerCase() : undefined
    if (code === undefined) {
      buffer += line[i]
      continue
    }
    flush()
    i++
    const color = COLORS.find((c) => c.code === code)
    // As in the game, a colour code also clears the styles before it.
    if (color) style = { color: color.hex }
    else if (code === 'l') style = { ...style, fontWeight: 700 }
    else if (code === 'o') style = { ...style, fontStyle: 'italic' }
    else if (code === 'n') style = { ...style, textDecoration: `${style.textDecoration ?? ''} underline`.trim() }
    else if (code === 'm') style = { ...style, textDecoration: `${style.textDecoration ?? ''} line-through`.trim() }
    else if (code === 'k') style = { ...style, textShadow: 'scramble' }
    else if (code === 'r') style = { color: '#AAAAAA' }
  }
  flush()
  return out
}

interface EditorProps {
  value: string
  onChange: (value: string) => void
  serverName: string
  serverId: string
  kind: ServerKind
  iconVersion: number | null
  players: { online: number; max: number }
}

/**
 * The settings row: plain text for quick edits, with a preview and a button that
 * opens the full editor for colours and styles.
 */
export function MotdField(props: EditorProps & { badge?: ReactNode }) {
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState(props.value)
  const formatted = props.value.includes('§') || props.value.includes('\n')

  return (
    <div className="flex min-h-13 items-center justify-between gap-8 px-4 py-3">
      <div className="min-w-0">
        <div className="flex items-center gap-1.5 text-base">Message of the day {props.badge}</div>
        <div className="mt-0.5 text-sm text-fg-3">Shown under the server in friends’ server list.</div>
        {formatted && <MotdText text={props.value} className="mt-1.5 block max-w-[360px] truncate font-mono text-sm" />}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {!formatted && (
          <Input value={props.value} onChange={(e) => props.onChange(e.target.value)} maxLength={59} placeholder="A Minecraft Server" className="w-56" aria-label="Message of the day" />
        )}
        <DialogPrimitive.Root
          open={open}
          onOpenChange={(next) => {
            if (next) setDraft(props.value)
            setOpen(next)
          }}
        >
          <DialogPrimitive.Trigger asChild>
            <Button tip="Colours, styles and a second line">
              <Paintbrush />
              Customize…
            </Button>
          </DialogPrimitive.Trigger>
          <DialogPrimitive.Portal>
            <DialogPrimitive.Overlay className="fixed inset-0 z-50 animate-fade-in bg-[var(--scrim)]" />
            <DialogPrimitive.Content className="fixed left-1/2 top-1/2 z-50 w-[560px] -translate-x-1/2 -translate-y-1/2 animate-pop-in rounded-[16px] bg-menu pb-5 pt-2 shadow-[0_0_0_0.5px_rgb(var(--tint-rgb)/0.14),0_24px_60px_var(--drop-strong)]">
              <DialogPrimitive.Title className="px-5 pt-3 text-lg font-semibold">Message of the day</DialogPrimitive.Title>
              <DialogPrimitive.Description className="sr-only">Edit the message with Minecraft colours and styles.</DialogPrimitive.Description>
              <MotdEditor {...props} value={draft} onChange={setDraft} />
              <div className="flex justify-end gap-2 px-5 pt-1">
                <DialogPrimitive.Close asChild>
                  <Button>Cancel</Button>
                </DialogPrimitive.Close>
                <Button
                  variant="primary"
                  onClick={() => {
                    props.onChange(draft)
                    setOpen(false)
                  }}
                >
                  Done
                </Button>
              </div>
            </DialogPrimitive.Content>
          </DialogPrimitive.Portal>
        </DialogPrimitive.Root>
      </div>
    </div>
  )
}

/** A two-line message of the day with colour and style buttons, previewed as players see it. */
export function MotdEditor({ value, onChange, serverName, serverId, kind, iconVersion, players }: EditorProps) {
  const field = useRef<HTMLTextAreaElement>(null)

  /** Inserts a code at the cursor. With text selected, formats just that text. */
  const insert = (code: string) => {
    const el = field.current
    const start = el?.selectionStart ?? value.length
    const end = el?.selectionEnd ?? value.length
    const selected = value.slice(start, end)
    const insertion = selected ? `§${code}${selected}§r` : `§${code}`
    const next = value.slice(0, start) + insertion + value.slice(end)
    onChange(next)
    requestAnimationFrame(() => {
      el?.focus()
      const caret = start + insertion.length
      el?.setSelectionRange(caret, caret)
    })
  }

  return (
    <div className="flex flex-col gap-3 px-5 py-3.5">
      <div className="text-sm text-fg-3">Two lines. Select some text, then pick a colour or style; with nothing selected, it applies from the cursor on.</div>

      <div className="flex flex-col gap-2">
        <div className="flex items-center gap-1">
          <span className="w-12 text-sm text-fg-3">Colour</span>
          {COLORS.map((c) => (
            <Tip key={c.code} content={`${c.name} (§${c.code})`}>
              <button
                type="button"
                onClick={() => insert(c.code)}
                aria-label={c.name}
                className="size-6 rounded-[5px] shadow-[inset_0_0_0_1px_rgb(var(--tint-rgb)/0.15)] transition-transform hover:scale-110"
                style={{ background: c.hex }}
              />
            </Tip>
          ))}
        </div>
        <div className="flex items-center gap-1">
          <span className="w-12 text-sm text-fg-3">Style</span>
          {STYLES.map((st) => (
            <Tip key={st.code} content={`${st.name} (§${st.code})`}>
              <button
                type="button"
                onClick={() => insert(st.code)}
                aria-label={st.name}
                className="flex h-7 min-w-8 items-center justify-center rounded-[6px] bg-fill px-2 text-sm text-fg-2 hover:bg-fill-strong hover:text-fg"
              >
                {st.label}
              </button>
            </Tip>
          ))}
        </div>
      </div>

      <textarea
        ref={field}
        value={value}
        rows={2}
        spellCheck={false}
        onChange={(e) => onChange(e.target.value.split('\n').slice(0, 2).join('\n'))}
        placeholder="A Minecraft Server"
        aria-label="Message of the day"
        className="selectable w-full resize-none rounded-[var(--radius-control)] bg-fill px-3 py-2 font-mono text-sm leading-5 text-fg outline-none placeholder:text-fg-3 hover:bg-fill-strong focus:bg-fill-strong"
      />

      <div className="flex items-center gap-3 rounded-[10px] bg-[#0b0b0d] p-2.5 shadow-[inset_0_0_0_1px_rgb(var(--tint-rgb)/0.08)]" aria-label="Preview">
        <ServerAvatar id={serverId} kind={kind} iconVersion={iconVersion} size={48} />
        <div className="min-w-0 flex-1 font-mono text-[13px] leading-[18px]">
          <div className="flex justify-between gap-3">
            <span className="truncate text-white">{serverName}</span>
            <span className="flex shrink-0 items-center gap-1.5 text-[#AAAAAA]">
              {players.online}/{players.max}
              <SignalBars />
            </span>
          </div>
          <MotdText text={value || 'A Minecraft Server'} className={cn('block', !value && 'opacity-60')} />
        </div>
      </div>
    </div>
  )
}

function SignalBars() {
  return (
    <span className="flex items-end gap-px" aria-hidden="true">
      {[3, 5, 7, 9, 11].map((h) => (
        <span key={h} className="w-[2px] bg-[#55FF55]" style={{ height: h }} />
      ))}
    </span>
  )
}
