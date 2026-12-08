import { useState } from 'react'
import { Check, Copy } from 'lucide-react'
import type { LogLine } from '@shared/types'
import { cn } from '@/lib/utils'
import { useAppearance } from '@/lib/appearance'
import { Button } from './ui/button'
import { HideIps, Sensitive } from './Sensitive'

export function CopyButton({ value, label = 'Copy', small }: { value: string; label?: string; small?: boolean }) {
  const [copied, setCopied] = useState(false)
  return (
    <Button
      variant="ghost"
      size={small ? 'icon-sm' : 'icon'}
      tip={copied ? 'Copied' : label}
      aria-label={label}
      onClick={async () => {
        await window.api.copyText(value)
        setCopied(true)
        setTimeout(() => setCopied(false), 1400)
      }}
    >
      {copied ? <Check className="text-success" /> : <Copy />}
    </Button>
  )
}

// Console colours: Atom's One Dark on the dark theme and One Light on the light one,
// palettes built for long reading. They live in the stylesheet so they follow the theme.
export const ONE_DARK = {
  fg: 'var(--log-fg)',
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
  INFO: ONE_DARK.cyan,
  WARN: ONE_DARK.yellow,
  WARNING: ONE_DARK.yellow,
  ERROR: ONE_DARK.red,
  FATAL: ONE_DARK.red,
  SEVERE: ONE_DARK.red,
  DEBUG: ONE_DARK.dim
}

// Vanilla: "[12:00:00] [Server thread/INFO]: msg"  Paper: "[12:00:00 INFO]: msg"
const PREFIX = /^(\[\d{2}:\d{2}:\d{2})(\]? ?\[?)([^\]]*?\/)?(INFO|WARN|WARNING|ERROR|FATAL|SEVERE|DEBUG)(\]:?\s?)/

// Within the message: chat names, players joining or leaving, quoted text, links,
// Java exceptions and numbers each get their own colour.
const TOKENS =
  /(?<ip>(?:\d{1,3}\.){3}\d{1,3}(?::\d{1,5})?\b)|(<[A-Za-z0-9_]{2,16}>)|(^[A-Za-z0-9_]{2,16}(?= (?:joined|left) the game))|("[^"]*")|(https?:\/\/\S+)|(\b(?:[a-z]+\.)+[A-Z]\w*(?:Exception|Error)\b)|(-?\b\d+(?:[.,]\d+)?(?:ms|s|%|MB|GB)?\b)/g

function paint(message: string, base: string): React.ReactNode[] {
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
    const color = m[1] ? ONE_DARK.purple : m[2] ? ONE_DARK.blue : m[3] ? ONE_DARK.green : m[4] ? ONE_DARK.blue : m[5] ? ONE_DARK.red : ONE_DARK.orange
    out.push(
      <span key={i++} style={{ color, textDecoration: m[4] ? 'underline' : undefined }}>
        {m[0]}
      </span>
    )
    last = m.index + m[0].length
  }
  if (last < message.length) out.push(message.slice(last))
  return out.length ? out : [<span key="all" style={{ color: base }}>{message}</span>]
}

/** One console line, coloured the way a good terminal theme would. */
export function LogRow({ line, truncate }: { line: LogLine; truncate?: boolean }) {
  const wrap = truncate ? 'truncate' : 'whitespace-pre-wrap break-words'
  // With colours off, warnings and errors keep theirs; everything else is plain.
  const colors = useAppearance().consoleColors
  if (line.level === 'app') {
    return <div className={cn('rounded-[3px] px-1.5 italic', wrap)} style={{ color: ONE_DARK.dim }}><HideIps text={line.text} /></div>
  }
  if (line.level === 'command') {
    return (
      <div className={cn('rounded-[3px] px-1.5 font-medium', wrap)} style={{ color: 'var(--log-strong)' }}>
        <span style={{ color: ONE_DARK.purple }}>{'> '}</span>
        <HideIps text={line.text.replace(/^> /, '')} />
      </div>
    )
  }
  const m = PREFIX.exec(line.text)
  const message = m ? line.text.slice(m[0].length) : line.text
  const base = line.level === 'warn' ? ONE_DARK.yellow : line.level === 'error' ? ONE_DARK.red : ONE_DARK.fg
  return (
    <div className={cn('rounded-[3px] px-1.5', wrap, line.level === 'error' && 'bg-[color-mix(in_srgb,var(--log-red)_8%,transparent)]', line.level === 'warn' && 'bg-[color-mix(in_srgb,var(--log-yellow)_6%,transparent)]')} style={{ color: base }}>
      {m && (
        <>
          <span style={{ color: ONE_DARK.dim }}>
            {m[1]}
            {m[2]}
            {m[3]}
          </span>
          <span style={{ color: LEVEL_COLOR[m[4]] }}>{m[4]}</span>
          <span style={{ color: ONE_DARK.dim }}>{m[5]}</span>
        </>
      )}
      {line.level === 'info' && colors ? paint(message, base) : <HideIps text={message} />}
    </div>
  )
}

/** A small label above a value, used in rows of figures. */
export function Stat({ label, value, tone }: { label: string; value: React.ReactNode; tone?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-sm text-fg-3">{label}</dt>
      <dd className={cn('mt-0.5 truncate text-xl font-medium tabular-nums tracking-tight', tone)}>{value}</dd>
    </div>
  )
}
