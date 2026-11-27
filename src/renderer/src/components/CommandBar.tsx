import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import * as Menu from '@radix-ui/react-dropdown-menu'
import { ArrowUp, Check, ChevronDown, History, MessageSquare, ShieldCheck } from 'lucide-react'
import { toast } from 'sonner'
import type { ServerSummary } from '@shared/types'
import { chatCommand, complete, type Suggestion } from '@/lib/commands'
import { cn, errorMessage } from '@/lib/utils'
import { PlayerAvatar } from './icons'
import { Button } from './ui/button'
import { Tip } from './ui/tooltip'

type Mode = 'command' | 'chat'

// Survive switching pages and servers; not app restarts.
const histories = new Map<string, string[]>()

interface Props {
  server: ServerSummary
  /** Players known from the allowed list and operators, offered after the online ones. */
  knownPlayers?: string[]
  gamerules?: string[]
  autoFocus?: boolean
  className?: string
}

/**
 * Where you talk to the server: run a console command with full rights, or send a
 * chat message under a name. Commands get suggestions like the game's, and player
 * arguments list the people online first.
 */
export function CommandBar({ server, knownPlayers = [], gamerules = [], autoFocus, className }: Props) {
  const id = server.config.id
  const [mode, setMode] = useState<Mode>(() => (localStorage.getItem('composer-mode') === 'chat' ? 'chat' : 'command'))
  const [name, setName] = useState(() => localStorage.getItem('composer-name') || 'Server')
  const [text, setText] = useState('')
  const [open, setOpen] = useState(false)
  const [selected, setSelected] = useState(0)
  const [historyIndex, setHistoryIndex] = useState(-1)
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)

  const running = (server.state.status === 'running' || server.state.status === 'starting') && !server.state.detached
  const online = server.players.online

  const completion = useMemo(
    () => (mode === 'command' ? complete(text, { online, known: knownPlayers, gamerules }) : { suggestions: [], start: 0 }),
    [mode, text, online, knownPlayers, gamerules]
  )
  const suggestions: Suggestion[] = completion.suggestions.slice(0, 40)
  const showList = open && running && suggestions.length > 0

  useEffect(() => setSelected(0), [text, mode])
  useEffect(() => {
    list.current?.querySelector('[data-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [selected])
  useEffect(() => {
    if (autoFocus && running) input.current?.focus()
  }, [autoFocus, running])

  const chooseMode = (next: Mode) => {
    setMode(next)
    localStorage.setItem('composer-mode', next)
    input.current?.focus()
  }

  function apply(s: Suggestion) {
    setText(text.slice(0, completion.start) + s.value + ' ')
    setOpen(true)
    input.current?.focus()
  }

  async function send(e?: FormEvent) {
    e?.preventDefault()
    const value = text.trim()
    if (!value || !running) return
    const speaker = name.trim()
    if (mode === 'chat' && (!speaker || speaker.length > 16)) return toast('Choose a name of up to 16 characters to chat as.')
    const history = histories.get(id) ?? []
    if (history.at(-1) !== value) history.push(value)
    histories.set(id, history.slice(-50))
    setText('')
    setOpen(false)
    setHistoryIndex(-1)
    try {
      await window.api.sendCommand(id, mode === 'chat' ? chatCommand(speaker, value) : value)
    } catch (err) {
      toast.error(errorMessage(err))
    }
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    const history = histories.get(id) ?? []
    if (showList && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault()
      setSelected((i) => (i + (e.key === 'ArrowDown' ? 1 : -1) + suggestions.length) % suggestions.length)
      return
    }
    if (showList && e.key === 'Tab') {
      e.preventDefault()
      return apply(suggestions[selected])
    }
    if (showList && e.key === 'Enter') {
      e.preventDefault()
      return apply(suggestions[selected])
    }
    if (e.key === 'Escape') return setOpen(false)
    if (e.key === 'ArrowUp' && history.length) {
      e.preventDefault()
      const next = historyIndex === -1 ? history.length - 1 : Math.max(0, historyIndex - 1)
      setHistoryIndex(next)
      setText(history[next])
      setOpen(false)
    } else if (e.key === 'ArrowDown' && historyIndex !== -1) {
      e.preventDefault()
      const next = historyIndex + 1
      setHistoryIndex(next >= history.length ? -1 : next)
      setText(next >= history.length ? '' : history[next])
      setOpen(false)
    }
  }

  const history = histories.get(id) ?? []
  const placeholder = server.state.detached
    ? 'Restart the server to use the console here'
    : !running
      ? 'Start the server to send commands'
      : mode === 'chat'
        ? `Message everyone as ${name || '…'}`
        : 'Type a command, such as gamemode creative'

  return (
    <div className={cn('relative', className)}>
      {showList && (
        <div
          ref={list}
          role="listbox"
          aria-label="Suggestions"
          className="absolute inset-x-0 bottom-full z-30 mb-2 max-h-72 animate-pop-in overflow-y-auto rounded-[12px] bg-menu p-1 shadow-[0_0_0_0.5px_rgb(var(--tint-rgb)/0.14),0_16px_40px_var(--drop-strong)]"
        >
          {completion.expecting && <div className="px-2.5 pb-1 pt-1.5 font-mono text-xs text-fg-3">{completion.expecting}</div>}
          {suggestions.map((s, i) => (
            <button
              key={s.value}
              type="button"
              role="option"
              aria-selected={i === selected}
              data-selected={i === selected}
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => setSelected(i)}
              onClick={() => apply(s)}
              className={cn('flex h-8 w-full items-center gap-2.5 rounded-[8px] px-2.5 text-left', i === selected && 'bg-tint/[0.09]')}
            >
              {s.player && <PlayerAvatar name={s.player} size={18} />}
              <span className="font-mono text-[13px] text-fg">{s.value}</span>
              {s.tag && <span className="rounded-[4px] bg-success/15 px-1.5 text-xs text-success">{s.tag}</span>}
              {s.hint && <span className="ml-auto truncate pl-4 text-sm text-fg-3">{s.hint}</span>}
            </button>
          ))}
        </div>
      )}

      <form
        onSubmit={send}
        className={cn(
          'rounded-[14px] bg-raised px-3 pb-2 pt-2.5 shadow-[inset_0_0_0_1px_rgb(var(--tint-rgb)/0.09)] transition-shadow focus-within:shadow-[inset_0_0_0_1px_rgb(var(--tint-rgb)/0.2)]',
          !running && 'opacity-60'
        )}
      >
        <div className="flex items-center gap-2">
          {mode === 'command' && <span className="font-mono text-base text-fg-3">/</span>}
          <input
            ref={input}
            value={text}
            onChange={(e) => {
              setText(e.target.value)
              setHistoryIndex(-1)
              setOpen(true)
            }}
            onKeyDown={onKeyDown}
            onBlur={() => setOpen(false)}
            onFocus={() => setOpen(true)}
            disabled={!running}
            placeholder={placeholder}
            aria-label={mode === 'chat' ? 'Chat message' : 'Server command'}
            spellCheck={false}
            autoComplete="off"
            className={cn('h-7 min-w-0 flex-1 bg-transparent text-[14px] text-fg outline-none placeholder:text-fg-3 disabled:cursor-not-allowed', mode === 'command' && 'font-mono text-[13.5px]')}
          />
          {completion.expecting && !showList && running && text && <span className="shrink-0 font-mono text-xs text-fg-3">{completion.expecting}</span>}
        </div>

        <div className="mt-1.5 flex items-center gap-1">
          <Menu.Root>
            <Menu.Trigger asChild>
              <button
                type="button"
                className="flex h-7 items-center gap-1.5 rounded-full px-2 text-sm font-medium text-fg-2 transition-colors hover:bg-hover hover:text-fg data-[state=open]:bg-selected"
              >
                {mode === 'command' ? <ShieldCheck className="size-4" /> : <MessageSquare className="size-4" />}
                {mode === 'command' ? 'Console' : 'Chat'}
                <ChevronDown className="size-3.5 text-fg-3" />
              </button>
            </Menu.Trigger>
            <Menu.Portal>
              <Menu.Content
                side="top"
                align="start"
                sideOffset={6}
                className="z-50 w-72 animate-pop-in rounded-[12px] bg-menu p-1 shadow-[0_0_0_0.5px_rgb(var(--tint-rgb)/0.14),0_16px_40px_var(--drop-strong)]"
              >
                <ModeItem
                  icon={<ShieldCheck />}
                  title="Console command"
                  text="Runs as the server, with every permission."
                  selected={mode === 'command'}
                  onSelect={() => chooseMode('command')}
                />
                <ModeItem
                  icon={<MessageSquare />}
                  title="Chat message"
                  text="Appears in chat under a name you choose. Text only, no commands."
                  selected={mode === 'chat'}
                  onSelect={() => chooseMode('chat')}
                />
              </Menu.Content>
            </Menu.Portal>
          </Menu.Root>

          {mode === 'chat' && (
            <label className="flex items-center gap-1.5 text-sm text-fg-3">
              as
              <input
                value={name}
                onChange={(e) => {
                  setName(e.target.value.replace(/[\r\n]/g, ''))
                  localStorage.setItem('composer-name', e.target.value)
                }}
                maxLength={16}
                aria-label="Name to chat as"
                className="h-7 w-28 rounded-full bg-fill px-2.5 text-sm text-fg outline-none hover:bg-fill-strong focus:bg-fill-strong"
              />
            </label>
          )}

          <Menu.Root>
            <Tip content="Recent commands" shortcut="↑">
              <Menu.Trigger asChild>
                <button
                  type="button"
                  disabled={!history.length}
                  aria-label="Recent commands"
                  className="flex size-7 items-center justify-center rounded-full text-fg-2 transition-colors hover:bg-hover hover:text-fg disabled:opacity-35"
                >
                  <History className="size-4" />
                </button>
              </Menu.Trigger>
            </Tip>
            <Menu.Portal>
              <Menu.Content
                side="top"
                align="start"
                sideOffset={6}
                className="z-50 max-h-72 w-80 animate-pop-in overflow-y-auto rounded-[12px] bg-menu p-1 shadow-[0_0_0_0.5px_rgb(var(--tint-rgb)/0.14),0_16px_40px_var(--drop-strong)]"
              >
                {[...history].reverse().map((h, i) => (
                  <Menu.Item
                    key={`${i}-${h}`}
                    onSelect={() => {
                      setText(h)
                      requestAnimationFrame(() => input.current?.focus())
                    }}
                    className="flex h-8 items-center truncate rounded-[8px] px-2.5 font-mono text-[13px] outline-none data-[highlighted]:bg-tint/[0.09]"
                  >
                    {h}
                  </Menu.Item>
                ))}
              </Menu.Content>
            </Menu.Portal>
          </Menu.Root>

          <Tip content={mode === 'chat' ? 'Send message' : 'Run command'} shortcut="↩">
            <Button
              type="submit"
              variant="primary"
              size="icon"
              disabled={!running || !text.trim()}
              aria-label="Send"
              className="ml-auto size-8 rounded-full"
            >
              <ArrowUp className="size-4" strokeWidth={2.5} />
            </Button>
          </Tip>
        </div>
      </form>
    </div>
  )
}

function ModeItem({ icon, title, text, selected, onSelect }: { icon: React.ReactNode; title: string; text: string; selected: boolean; onSelect: () => void }) {
  return (
    <Menu.Item onSelect={onSelect} className="flex items-start gap-3 rounded-[8px] px-2.5 py-2 outline-none data-[highlighted]:bg-tint/[0.09]">
      <span className="mt-0.5 text-fg-2 [&_svg]:size-4">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-base">{title}</span>
        <span className="block text-sm text-fg-3">{text}</span>
      </span>
      {selected && <Check className="mt-1 size-4 shrink-0" />}
    </Menu.Item>
  )
}
