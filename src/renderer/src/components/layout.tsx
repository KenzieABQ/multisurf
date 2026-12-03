import { useState, type ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { TitleBar } from './chrome'

interface PageProps {
  title: ReactNode
  /** Toolbar buttons on the right of the title bar. */
  actions?: ReactNode
  /** Lets the page manage its own height, like the console. */
  fill?: boolean
  children: ReactNode
  className?: string
}

/** A page under the shared title bar. A hairline appears only once content scrolls under it. */
export function Page({ title, actions, fill, children, className }: PageProps) {
  const [scrolled, setScrolled] = useState(false)
  return (
    <div className="flex h-full min-h-0 flex-col">
      <TitleBar title={title} actions={actions} bordered={scrolled} />
      {fill ? (
        <div className={cn('min-h-0 flex-1', className)}>{children}</div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto" onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 2)}>
          <div className={cn('mx-auto w-full max-w-[880px] px-10 pb-16 pt-2', className)}>{children}</div>
        </div>
      )}
    </div>
  )
}

interface SectionProps {
  title?: ReactNode
  description?: ReactNode
  action?: ReactNode
  children: ReactNode
  className?: string
}

export function Section({ title, description, action, children, className }: SectionProps) {
  return (
    <section className={cn('mt-9 first:mt-3', className)}>
      {(title || description || action) && (
        <div className="mb-2.5 flex items-end justify-between gap-4 px-0.5">
          <div className="min-w-0">
            {title && <h2 className="ms-heading text-base font-semibold">{title}</h2>}
            {description && <p className="mt-0.5 text-sm text-fg-3">{description}</p>}
          </div>
          {action && <div className="flex shrink-0 items-center gap-1.5">{action}</div>}
        </div>
      )}
      {children}
    </section>
  )
}

/** Grouped rows, like System Settings: a faint fill and hairlines between rows, no outline. */
export function Group({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn('ms-group divide-y divide-separator rounded-[10px] bg-tint/[0.035]', className)}>{children}</div>
}

interface PanelProps {
  title?: ReactNode
  /** Quiet text beside the title, such as a count. */
  meta?: ReactNode
  action?: ReactNode
  /** Leaves out the body padding, for lists that run edge to edge. */
  flush?: boolean
  children: ReactNode
  className?: string
}

/** A dashboard card: a faint fill, no outline, an optional title row. */
export function Panel({ title, meta, action, flush, children, className }: PanelProps) {
  const header = title || action
  return (
    <section className={cn('ms-panel rounded-[14px] bg-tint/[0.035]', className)}>
      {header && (
        <header className="flex min-h-11 items-center justify-between gap-3 pl-4 pr-2.5 pt-0.5">
          <h2 className="ms-heading flex min-w-0 items-baseline gap-2 text-base font-semibold">
            {title}
            {meta && <span className="truncate text-sm font-normal text-fg-3">{meta}</span>}
          </h2>
          {action && <div className="flex shrink-0 items-center gap-1">{action}</div>}
        </header>
      )}
      <div className={cn(!flush && 'px-4 pb-4', !header && !flush && 'pt-4')}>{children}</div>
    </section>
  )
}

interface RowProps {
  label: ReactNode
  description?: ReactNode
  children?: ReactNode
  className?: string
}

export function Row({ label, description, children, className }: RowProps) {
  return (
    <div className={cn('flex min-h-13 items-center justify-between gap-8 px-4 py-3', className)}>
      <div className="min-w-0">
        <div className="text-base">{label}</div>
        {description && <div className="mt-0.5 text-sm text-fg-3">{description}</div>}
      </div>
      {children && <div className="flex shrink-0 items-center gap-2">{children}</div>}
    </div>
  )
}

interface EmptyProps {
  icon: ReactNode
  title: string
  children?: ReactNode
  className?: string
}

export function Empty({ icon, title, children, className }: EmptyProps) {
  return (
    <div className={cn('flex flex-col items-center px-6 py-12 text-center', className)}>
      <div className="mb-3 text-fg-3 [&_svg]:size-7">{icon}</div>
      <div className="text-base font-medium">{title}</div>
      {children && <div className="mt-1 max-w-sm text-sm text-fg-3">{children}</div>}
    </div>
  )
}

/** Full-area highlight while files are dragged over a drop target. */
export function DropOverlay({ show, label }: { show: boolean; label: string }) {
  if (!show) return null
  return (
    <div className="pointer-events-none absolute inset-2 z-40 flex animate-fade-in items-center justify-center rounded-xl bg-canvas/80 outline-2 outline-dashed outline-tint/30">
      <span className="rounded-lg bg-menu px-3 py-1.5 text-base font-medium">{label}</span>
    </div>
  )
}
