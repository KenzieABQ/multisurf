import type { FormEvent, ReactNode } from 'react'
import { Check, Loader2 } from 'lucide-react'
import { TitleBar } from '@/components/chrome'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

// The pieces both setup wizards (New server, New instance) are made of, so they look
// and behave the same: numbered steps on the left, one question per page, big choice
// cards, a scrolling list for versions, and Back / Continue at the bottom.

interface LayoutProps {
  title: string
  steps: { id: string; label: string }[]
  /** The step showing now. */
  index: number
  /** The furthest step reached: those up to it can be revisited. */
  reached: number
  onStep: (index: number) => void
  busy?: boolean
  error?: string | null
  /** Back (or Cancel on the first step). */
  onBack?: () => void
  backLabel?: string
  nextLabel: string
  onNext: (e?: FormEvent) => void
  nextDisabled?: boolean
  /** What's happening while busy, shown beside the button. */
  status?: ReactNode
  children: ReactNode
}

export function WizardLayout({ title, steps, index, reached, onStep, busy, error, onBack, backLabel, nextLabel, onNext, nextDisabled, status, children }: LayoutProps) {
  return (
    <div className="flex h-full flex-col">
      <TitleBar title={title} />
      <div className="flex min-h-0 flex-1">
        <ol className="hidden w-56 shrink-0 flex-col gap-1 px-6 pt-8 lg:flex" aria-label="Steps">
          {steps.map((s, i) => {
            const done = i < index
            const current = i === index
            return (
              <li key={s.id}>
                <button
                  type="button"
                  disabled={i > reached || busy}
                  onClick={() => onStep(i)}
                  aria-current={current ? 'step' : undefined}
                  className={cn(
                    'flex h-9 w-full items-center gap-3 rounded-lg px-2.5 text-left text-base transition-colors disabled:cursor-default',
                    current ? 'bg-selected text-fg' : i <= reached ? 'text-fg-2 hover:bg-hover hover:text-fg' : 'text-fg-3'
                  )}
                >
                  <span
                    className={cn(
                      'flex size-5 shrink-0 items-center justify-center rounded-full text-xs font-semibold tabular-nums transition-colors',
                      done ? 'bg-accent text-on-accent' : current ? 'bg-tint/20 text-fg' : 'bg-fill text-fg-3'
                    )}
                  >
                    {done ? <Check className="size-3" strokeWidth={3.5} /> : i + 1}
                  </span>
                  {s.label}
                </button>
              </li>
            )
          })}
        </ol>

        <form onSubmit={onNext} className="flex min-h-0 flex-1 flex-col overflow-y-auto" noValidate>
          <div className="mx-auto flex w-full max-w-[600px] flex-1 flex-col px-10 pb-10 pt-8">
            <div className="text-sm text-fg-3 lg:hidden">
              Step {index + 1} of {steps.length}
            </div>
            {children}
            {error && (
              <p role="alert" className="mt-4 animate-fade-in text-base text-danger">
                {error}
              </p>
            )}
            <div className="mt-auto flex items-center justify-between gap-3 pt-10">
              {onBack ? (
                <Button variant="ghost" size="lg" onClick={onBack} disabled={busy}>
                  {backLabel ?? 'Back'}
                </Button>
              ) : (
                <span />
              )}
              <div className="flex min-w-0 items-center gap-3">
                {status && <span className="min-w-0 animate-fade-in truncate text-sm text-fg-2">{status}</span>}
                <Button type="submit" variant="primary" size="lg" disabled={busy || nextDisabled}>
                  {busy && <Loader2 className="animate-spin" />}
                  {nextLabel}
                </Button>
              </div>
            </div>
          </div>
        </form>
      </div>
    </div>
  )
}

/** One step's page: a big title, a line saying what to decide, then the choices. */
export function WizardStep({ title, description, children }: { title: string; description: ReactNode; children: ReactNode }) {
  return (
    <section className="mt-1.5 flex animate-page-in flex-col gap-6">
      <div className="flex flex-col gap-1.5">
        <h1 className="text-2xl font-semibold tracking-[-0.015em]">{title}</h1>
        <p className="text-base text-fg-2">{description}</p>
      </div>
      {children}
    </section>
  )
}

/** A large radio card: an icon, a name with its technology beside it, and what it's for. */
export function ChoiceCard({
  icon,
  title,
  tech,
  text,
  selected,
  onSelect,
  onConfirm
}: {
  icon: ReactNode
  title: string
  tech?: string
  text: string
  selected: boolean
  onSelect: () => void
  /** Double-click: choose it and go on. */
  onConfirm?: () => void
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onSelect}
      onDoubleClick={onConfirm}
      className={cn(
        'flex items-center gap-4 rounded-xl p-4 text-left transition-[background-color,box-shadow] duration-150',
        selected ? 'bg-selected shadow-[inset_0_0_0_1.5px_var(--color-accent)]' : 'card hover:bg-hover'
      )}
    >
      {icon}
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-2">
          <span className="text-lg font-semibold">{title}</span>
          {tech && <span className="text-sm text-fg-3">{tech}</span>}
        </span>
        <span className="mt-0.5 block text-sm text-fg-2">{text}</span>
      </span>
      <span className={cn('flex size-5 shrink-0 items-center justify-center rounded-full transition-colors', selected ? 'bg-accent text-on-accent' : 'bg-fill-strong')}>
        {selected && <Check className="size-3" strokeWidth={3.5} />}
      </span>
    </button>
  )
}

/** A small radio card for a sub-choice, in a two-column grid. */
export function MiniChoice({ icon, title, text, selected, onSelect }: { icon: ReactNode; title: string; text: string; selected: boolean; onSelect: () => void }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onSelect}
      className={cn(
        'flex flex-col items-start gap-2 rounded-xl p-3 text-left transition-[background-color,box-shadow] duration-150',
        selected ? 'bg-selected shadow-[inset_0_0_0_1.5px_var(--color-accent)]' : 'card hover:bg-hover'
      )}
    >
      <span className="flex items-center gap-2">
        {icon}
        <span className="text-base font-semibold">{title}</span>
      </span>
      <span className="text-sm text-fg-3">{text}</span>
    </button>
  )
}

export interface ListRow {
  id: string
  title: string
  /** Quiet text on the right, such as a date. */
  note?: string
  /** Small labels after the name. */
  tags?: { label: string; tone?: 'good' | 'warn' | 'plain' }[]
}

/** A scrolling radio list of versions. Double-click (or Return) chooses and goes on. */
export function ChoiceList({ label, rows, value, onChange, onConfirm, empty }: { label: string; rows: ListRow[]; value: string | null; onChange: (id: string) => void; onConfirm?: () => void; empty?: string }) {
  if (rows.length === 0) return <p className="card rounded-xl px-4 py-6 text-center text-sm text-fg-3">{empty ?? 'Nothing to choose from.'}</p>
  return (
    <div
      className="card max-h-80 overflow-y-auto rounded-xl p-1"
      role="radiogroup"
      aria-label={label}
      onKeyDown={(e) => {
        const i = rows.findIndex((r) => r.id === value)
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault()
          const n = rows[Math.max(0, Math.min(rows.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))]
          if (n) {
            onChange(n.id)
            document.getElementById(`choice-${n.id}`)?.scrollIntoView({ block: 'nearest' })
          }
        }
      }}
    >
      {rows.map((r) => (
        <button
          type="button"
          id={`choice-${r.id}`}
          key={r.id}
          role="radio"
          aria-checked={value === r.id}
          onClick={() => onChange(r.id)}
          onDoubleClick={onConfirm}
          className={cn('flex h-9 w-full items-center justify-between gap-3 rounded-lg px-3 text-left text-base tabular-nums transition-colors', value === r.id ? 'bg-selected' : 'hover:bg-hover')}
        >
          <span className="flex min-w-0 items-center gap-2">
            <span className="truncate">{r.title}</span>
            {r.tags?.map((t) => (
              <span
                key={t.label}
                className={cn(
                  'shrink-0 rounded-[5px] px-1.5 py-px text-xs',
                  t.tone === 'good' ? 'bg-success/15 text-success' : t.tone === 'warn' ? 'bg-warning/15 text-warning' : 'bg-fill-strong text-fg-2'
                )}
              >
                {t.label}
              </span>
            ))}
          </span>
          <span className="flex shrink-0 items-center gap-2">
            {r.note && <span className="text-sm text-fg-3">{r.note}</span>}
            <Check className={cn('size-4 transition-opacity', value === r.id ? 'opacity-100' : 'opacity-0')} aria-hidden="true" />
          </span>
        </button>
      ))}
    </div>
  )
}
