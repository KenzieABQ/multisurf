import { useEffect, useState, type KeyboardEvent } from 'react'
import { Minus, Plus } from 'lucide-react'
import { cn } from '@/lib/utils'

interface NumberFieldProps {
  value: number | string | undefined
  /** Called with whole numbers, clamped to min and max. */
  onChange: (value: number) => void
  min?: number
  max?: number
  step?: number
  unit?: string
  /** Wait for Enter or leaving the field before reporting typed values. */
  commitOnBlur?: boolean
  className?: string
  'aria-label'?: string
}

/** A number field with − and + buttons. Arrow keys step; Shift steps by ten. */
export function NumberField({ value, onChange, min = -Infinity, max = Infinity, step = 1, unit, commitOnBlur, className, 'aria-label': label }: NumberFieldProps) {
  const current = Number(value)
  const [text, setText] = useState(String(value ?? ''))
  useEffect(() => setText(String(value ?? '')), [value])

  const clamp = (n: number) => Math.min(max, Math.max(min, Math.round(n)))
  const commit = (raw: string) => {
    const n = Number(raw)
    if (raw.trim() === '' || !Number.isFinite(n)) return setText(String(value ?? ''))
    const next = clamp(n)
    setText(String(next))
    if (next !== current) onChange(next)
  }
  const nudge = (by: number) => {
    const next = clamp((Number.isFinite(current) ? current : 0) + by)
    setText(String(next))
    onChange(next)
  }
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault()
      nudge((e.key === 'ArrowUp' ? 1 : -1) * step * (e.shiftKey ? 10 : 1))
    } else if (e.key === 'Enter') {
      commit(text)
    }
  }

  return (
    <span className={cn('ms-field inline-flex h-8 items-center rounded-[var(--radius-control)] bg-fill transition-colors focus-within:bg-fill-strong hover:bg-fill-strong', className)}>
      <button
        type="button"
        tabIndex={-1}
        aria-label={`Decrease ${label ?? ''}`}
        disabled={current <= min}
        onClick={() => nudge(-step)}
        className="flex h-full w-7 items-center justify-center rounded-l-[var(--radius-control)] text-fg-2 hover:bg-tint/[0.06] hover:text-fg disabled:opacity-30"
      >
        <Minus className="size-3.5" />
      </button>
      <input
        inputMode="numeric"
        value={text}
        aria-label={label}
        onChange={(e) => {
          setText(e.target.value)
          if (!commitOnBlur && /^-?\d+$/.test(e.target.value)) {
            const n = clamp(Number(e.target.value))
            if (n === Number(e.target.value) && n !== current) onChange(n)
          }
        }}
        onBlur={() => commit(text)}
        onKeyDown={onKeyDown}
        className="h-full w-14 min-w-0 bg-transparent text-center text-base tabular-nums text-fg outline-none"
      />
      {unit && <span className="pr-1 text-sm text-fg-3">{unit}</span>}
      <button
        type="button"
        tabIndex={-1}
        aria-label={`Increase ${label ?? ''}`}
        disabled={current >= max}
        onClick={() => nudge(step)}
        className="flex h-full w-7 items-center justify-center rounded-r-[var(--radius-control)] text-fg-2 hover:bg-tint/[0.06] hover:text-fg disabled:opacity-30"
      >
        <Plus className="size-3.5" />
      </button>
    </span>
  )
}
