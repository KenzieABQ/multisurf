import type { LogLine } from '@/lib/useLauncher'
import { useAppearance } from '@/lib/appearance'
import { cn } from '@/lib/utils'
import { HideIps, Sensitive } from './Sensitive'

// Console colours: One Dark / One Light, from the stylesheet, so they follow the theme.
const C = {
  fg: 'var(--log-fg)',
  strong: 'var(--log-strong)',
  dim: 'var(--log-dim)',
  red: 'var(--log-red)',
  orange: 'var(--log-orange)',
  yellow: 'var(--log-yellow)',
  green: 'var(--log-green)',
  cyan: 'var(--log-cyan)',
  blue: 'var(--log-blue)',
  purple: 'var(--log-purple)'
}

const LEVEL_COLOR: Record<string, string> = {
  INFO: C.cyan,
  WARN: C.yellow,
  WARNING: C.yellow,
  ERROR: C.red,
  FATAL: C.red,
  SEVERE: C.red,
  DEBUG: C.dim
}

// Client log: "[12:00:00] [Render thread/INFO]: msg"
const PREFIX = /^(\[\d{2}:\d{2}:\d{2})(\]? ?\[?)([^\]]*?\/)?(INFO|WARN|WARNING|ERROR|FATAL|SEVERE|DEBUG)(\]:?\s?)/

// Within the message: quoted text, links, Java exceptions and numbers.
const TOKENS = /(?<ip>(?:\d{1,3}\.){3}\d{1,3}(?::\d{1,5})?\b)|("[^"]*")|(https?:\/\/\S+)|(\b(?:[a-z]+\.)+[A-Z]\w*(?:Exception|Error)\b)|(-?\b\d+(?:[.,]\d+)?(?:ms|s|%|MB|GB)?\b)/g

function paint(message: string): React.ReactNode[] {
  const out: React.ReactNode[] = []
  let last = 0
  let i = 0
  for (const m of message.matchAll(TOKENS)) {
    if (m.index > last) out.push(message.slice(last, m.index))
    if (m.groups?.ip) {
      out.push(<Sensitive key={i++}>{m[0]}</Sensitive>)
      last = m.index + m[0].length
      continue
    }
    const color = m[1] ? C.green : m[2] ? C.blue : m[3] ? C.red : C.orange
    out.push(
      <span key={i++} style={{ color, textDecoration: m[2] ? 'underline' : undefined }}>
        {m[0]}
      </span>
    )
    last = m.index + m[0].length
  }
  if (last < message.length) out.push(message.slice(last))
  return out
}

export type LogLevel = 'info' | 'warn' | 'error' | 'app'

/** How serious a line is: from its log prefix, else from the stream it came on. */
export function levelOf(line: LogLine): LogLevel {
  if (line.stream === 'launcher') return line.text.startsWith('✖') || line.text.startsWith('⚠') ? 'warn' : 'app'
  const m = PREFIX.exec(line.text)
  if (m) return m[4].startsWith('WARN') ? 'warn' : ['ERROR', 'FATAL', 'SEVERE'].includes(m[4]) ? 'error' : 'info'
  if (/^\s+at |Exception|Error:/.test(line.text)) return 'error'
  return line.stream === 'stderr' ? 'warn' : 'info'
}

/** One line of the game's or launcher's output, coloured with the same rules as the server console. */
export function GameLogRow({ line, truncate }: { line: LogLine; truncate?: boolean }) {
  const wrap = truncate ? 'truncate' : 'whitespace-pre-wrap break-words'
  const colors = useAppearance().consoleColors
  const level = levelOf(line)
  if (level === 'app') {
    return (
      <div className={cn('rounded-[3px] px-1.5 italic', wrap)} style={{ color: C.dim }}>
        <HideIps text={line.text} />
      </div>
    )
  }
  const m = PREFIX.exec(line.text)
  const message = m ? line.text.slice(m[0].length) : line.text
  const base = level === 'warn' ? C.yellow : level === 'error' ? C.red : C.fg
  return (
    <div
      className={cn(
        'rounded-[3px] px-1.5',
        wrap,
        level === 'error' && 'bg-[color-mix(in_srgb,var(--log-red)_8%,transparent)]',
        level === 'warn' && 'bg-[color-mix(in_srgb,var(--log-yellow)_6%,transparent)]'
      )}
      style={{ color: base }}
    >
      {m && (
        <>
          <span style={{ color: C.dim }}>
            {m[1]}
            {m[2]}
            {m[3]}
          </span>
          <span style={{ color: LEVEL_COLOR[m[4]] }}>{m[4]}</span>
          <span style={{ color: C.dim }}>{m[5]}</span>
        </>
      )}
      {level === 'info' && colors ? paint(message) : <HideIps text={message} />}
    </div>
  )
}

/** A label above a value, used in the Details panel. */
export function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex min-h-9 items-center justify-between gap-4 text-base">
      <dt className="shrink-0 text-fg-3">{label}</dt>
      <dd className="min-w-0 truncate text-right">{children}</dd>
    </div>
  )
}
