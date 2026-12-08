import { useState, type ReactNode } from 'react'
import { cn } from '@/lib/utils'

// IP addresses are blurred until clicked, so a screenshot or a stream doesn't give
// away where a server or a player is. Clicking again hides it.

/** Something private, blurred until clicked. */
export function Sensitive({ children, className, label = 'address' }: { children: ReactNode; className?: string; label?: string }) {
  const [shown, setShown] = useState(false)
  return (
    <span
      role="button"
      tabIndex={0}
      aria-pressed={shown}
      title={shown ? `Hide ${label}` : `Click to show ${label}`}
      onClick={(e) => {
        e.stopPropagation()
        setShown((s) => !s)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          setShown((s) => !s)
        }
      }}
      className={cn(
        'sensitive inline cursor-pointer rounded-[4px] transition-[filter,background-color] duration-200',
        shown ? 'selectable' : 'select-none bg-tint/[0.06] blur-[5px] hover:blur-[3.5px]',
        className
      )}
    >
      {children}
    </span>
  )
}

/** IPv4 addresses, with a port if there is one. IPv6 in brackets too. */
export const IP_PATTERN = /\b(?:\d{1,3}\.){3}\d{1,3}(?::\d{1,5})?\b|\[[0-9a-fA-F:]{3,39}\](?::\d{1,5})?/g

export function isIp(text: string): boolean {
  return new RegExp(`^(?:${IP_PATTERN.source})$`).test(text.trim())
}

/** Text with every IP address in it blurred. */
export function HideIps({ text }: { text: string }) {
  const out: ReactNode[] = []
  let last = 0
  let i = 0
  for (const m of text.matchAll(IP_PATTERN)) {
    if (m.index > last) out.push(text.slice(last, m.index))
    out.push(<Sensitive key={i++}>{m[0]}</Sensitive>)
    last = m.index + m[0].length
  }
  if (!out.length) return <>{text}</>
  if (last < text.length) out.push(text.slice(last))
  return <>{out}</>
}
