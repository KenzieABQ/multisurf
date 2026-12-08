import * as React from 'react'
import * as TooltipPrimitive from '@radix-ui/react-tooltip'

export const TooltipProvider = ({ children }: { children: React.ReactNode }) => (
  // macOS waits a beat before showing tooltips, then shows neighbours instantly.
  <TooltipPrimitive.Provider delayDuration={550} skipDelayDuration={300}>
    {children}
  </TooltipPrimitive.Provider>
)

interface TipProps {
  content: React.ReactNode
  shortcut?: string
  side?: 'top' | 'bottom' | 'left' | 'right'
  children: React.ReactElement
}

export function Tip({ content, shortcut, side = 'bottom', children }: TipProps) {
  return (
    <TooltipPrimitive.Root>
      <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Content
          side={side}
          sideOffset={6}
          collisionPadding={8}
          className="z-50 flex max-w-64 animate-fade-in items-baseline gap-2 rounded-md bg-menu px-2 py-1 text-sm text-fg shadow-[0_0_0_0.5px_rgb(var(--tint-rgb)/0.12),0_6px_20px_var(--drop-strong)]"
        >
          <span>{content}</span>
          {shortcut && <kbd className="font-sans text-sm text-fg-3">{shortcut}</kbd>}
        </TooltipPrimitive.Content>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  )
}
