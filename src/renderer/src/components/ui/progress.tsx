import { cn } from '@/lib/utils'

/** Pass `value` as 0–100, or leave it out while the total isn't known yet. */
export function Progress({ value, className }: { value?: number; className?: string }) {
  const known = typeof value === 'number' && Number.isFinite(value)
  return (
    <div
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={known ? Math.round(value) : undefined}
      className={cn('relative h-1 w-full overflow-hidden rounded-full bg-fill-strong', className)}
    >
      <div
        className={cn('h-full rounded-full bg-accent transition-[width] duration-200', !known && 'w-1/3 animate-pulse')}
        style={known ? { width: `${Math.min(100, Math.max(0, value))}%` } : undefined}
      />
    </div>
  )
}
