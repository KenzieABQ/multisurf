import * as React from 'react'
import { cn } from '@/lib/utils'

export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(({ className, ...props }, ref) => (
  <input
    ref={ref}
    spellCheck={false}
    autoComplete="off"
    className={cn(
      'ms-field h-8 w-full rounded-[var(--radius-control)] bg-fill px-3 text-base text-fg outline-none transition-colors placeholder:text-fg-3',
      'hover:bg-fill-strong focus:bg-fill-strong focus-visible:outline-2 focus-visible:outline-accent/50 focus-visible:outline-offset-0',
      'aria-[invalid=true]:outline aria-[invalid=true]:outline-danger/60 disabled:opacity-40',
      className
    )}
    {...props}
  />
))
Input.displayName = 'Input'
