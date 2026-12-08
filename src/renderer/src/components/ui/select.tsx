import * as SelectPrimitive from '@radix-ui/react-select'
import { Check, ChevronDown, ChevronsUpDown, ChevronUp } from 'lucide-react'
import { cn } from '@/lib/utils'

interface SelectProps {
  /** A description shows under an option's name in the open menu, to say what choosing it does. */
  options: { value: string; label: string; description?: string }[]
  value: string | undefined
  onValueChange: (value: string) => void
  className?: string
  disabled?: boolean
  'aria-label'?: string
}

/** A dropdown drawn by the app, so it matches everything else instead of the system menu. */
export function Select({ options, value, onValueChange, className, disabled, 'aria-label': label }: SelectProps) {
  return (
    <SelectPrimitive.Root value={value} onValueChange={onValueChange} disabled={disabled}>
      <SelectPrimitive.Trigger
        aria-label={label}
        className={cn(
          'inline-flex h-8 items-center justify-between gap-2 rounded-[var(--radius-control)] bg-[var(--btn-bg)] pl-3 pr-2 text-left text-base text-fg shadow-[inset_0_1px_0_var(--btn-highlight),inset_0_0_0_1px_var(--btn-edge)] outline-none transition-colors hover:bg-[var(--btn-bg-hover)] focus-visible:outline-2 focus-visible:outline-accent/70 disabled:opacity-40 data-[state=open]:bg-[var(--btn-bg-hover)]',
          className
        )}
      >
        <span className="truncate">
          <SelectPrimitive.Value />
        </span>
        <SelectPrimitive.Icon>
          <ChevronsUpDown className="size-3.5 shrink-0 text-fg-2" />
        </SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>
      <SelectPrimitive.Portal>
        <SelectPrimitive.Content
          position="popper"
          sideOffset={4}
          className="z-50 max-h-[min(420px,var(--radix-select-content-available-height))] min-w-[var(--radix-select-trigger-width)] max-w-[420px] overflow-hidden rounded-[var(--radius-menu)] bg-menu p-1 shadow-[0_0_0_1px_var(--color-line-strong),0_16px_40px_var(--drop-strong)]"
        >
          <SelectPrimitive.ScrollUpButton className="flex h-6 items-center justify-center text-fg-2">
            <ChevronUp className="size-3.5" />
          </SelectPrimitive.ScrollUpButton>
          <SelectPrimitive.Viewport>
            {options.map((o) => (
              <SelectPrimitive.Item
                key={o.value}
                value={o.value}
                className={cn(
                  'relative flex flex-col justify-center rounded-[7px] pl-8 pr-3 text-base text-fg outline-none transition-colors data-[highlighted]:bg-tint/[0.09]',
                  o.description ? 'min-h-8 py-1.5' : 'min-h-8 py-1'
                )}
              >
                <SelectPrimitive.ItemIndicator className="absolute left-2.5 top-1/2 -translate-y-1/2">
                  <Check className="size-3.5" />
                </SelectPrimitive.ItemIndicator>
                <span className="truncate whitespace-nowrap" title={o.label}>
                  <SelectPrimitive.ItemText>{o.label}</SelectPrimitive.ItemText>
                </span>
                {o.description && <span className="mt-0.5 text-sm leading-snug text-fg-3">{o.description}</span>}
              </SelectPrimitive.Item>
            ))}
          </SelectPrimitive.Viewport>
          <SelectPrimitive.ScrollDownButton className="flex h-6 items-center justify-center text-fg-2">
            <ChevronDown className="size-3.5" />
          </SelectPrimitive.ScrollDownButton>
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  )
}
