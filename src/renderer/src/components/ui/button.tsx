import * as React from 'react'
import { Slot } from '@radix-ui/react-slot'
import { cva, type VariantProps } from 'class-variance-authority'
import { cn } from '@/lib/utils'
import { Tip } from './tooltip'

const buttonVariants = cva(
  'inline-flex shrink-0 select-none items-center justify-center gap-1.5 whitespace-nowrap rounded-[var(--radius-control)] font-medium transition-[background-color,color,opacity,transform] duration-100 active:scale-[0.98] disabled:pointer-events-none disabled:opacity-40 [&_svg]:pointer-events-none [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        primary: 'btn-primary active:brightness-95',
        secondary: 'btn-secondary text-fg active:brightness-95',
        ghost: 'text-fg-2 hover:bg-hover hover:text-fg active:bg-selected',
        danger: 'btn-danger active:brightness-95',
        link: 'h-auto px-0 text-fg-2 hover:text-fg active:scale-100'
      },
      size: {
        sm: 'h-7 px-2.5 text-sm [&_svg]:size-3.5',
        md: 'h-8 px-3 text-base [&_svg]:size-4',
        lg: 'h-10 px-5 text-base [&_svg]:size-4',
        icon: 'size-8 [&_svg]:size-[18px]',
        'icon-sm': 'size-7 [&_svg]:size-4'
      }
    },
    defaultVariants: { variant: 'secondary', size: 'md' }
  }
)

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {
  asChild?: boolean
  /** Shown as a tooltip. Icon-only buttons need one. */
  tip?: React.ReactNode
  /** Keyboard shortcut shown in the tooltip, such as "⌘R". */
  shortcut?: string
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, tip, shortcut, type = 'button', ...props }, ref) => {
    const Comp = asChild ? Slot : 'button'
    const button = <Comp ref={ref} type={type} className={cn(buttonVariants({ variant, size, className }))} {...props} />
    if (!tip) return button
    return (
      <Tip content={tip} shortcut={shortcut}>
        {button}
      </Tip>
    )
  }
)
Button.displayName = 'Button'
