import * as React from 'react'
import * as SwitchPrimitive from '@radix-ui/react-switch'
import { cn } from '@/lib/utils'

export const Switch = React.forwardRef<
  React.ElementRef<typeof SwitchPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof SwitchPrimitive.Root>
>(({ className, ...props }, ref) => (
  <SwitchPrimitive.Root
    ref={ref}
    className={cn(
      'inline-flex h-[22px] w-[38px] shrink-0 items-center rounded-full bg-fill-strong p-[2px] transition-colors duration-150 data-[state=checked]:bg-accent disabled:opacity-40',
      className
    )}
    {...props}
  >
    <SwitchPrimitive.Thumb className="block size-[18px] rounded-full bg-white shadow-[0_1px_3px_rgb(0_0_0/0.35)] transition-transform duration-150 data-[state=checked]:translate-x-[16px]" />
  </SwitchPrimitive.Root>
))
Switch.displayName = 'Switch'
