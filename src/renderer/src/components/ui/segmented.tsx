import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

interface SegmentedProps<T extends string> {
  value: T
  options: { value: T; label: ReactNode; icon?: ReactNode }[]
  onValueChange: (value: T) => void
  label: string
  className?: string
}

/** A macOS segmented control. */
export function Segmented<T extends string>({ value, options, onValueChange, label, className }: SegmentedProps<T>) {
  return (
    <div role="radiogroup" aria-label={label} className={cn('inline-flex h-8 rounded-[var(--radius-control)] bg-fill p-0.5', className)}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onValueChange(o.value)}
          className={cn(
            'flex items-center gap-1.5 rounded-[6px] px-3 text-sm font-medium transition-colors',
            value === o.value ? 'bg-[var(--seg-on)] text-fg shadow-[0_1px_2px_rgb(0_0_0/0.25),0_0_0_0.5px_rgb(var(--tint-rgb)/0.08)]' : 'text-fg-2 hover:text-fg'
          )}
        >
          {o.icon}
          {o.label}
        </button>
      ))}
    </div>
  )
}
