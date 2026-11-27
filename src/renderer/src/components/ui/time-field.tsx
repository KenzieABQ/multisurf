import { Select } from './select'

const HOURS = Array.from({ length: 24 }, (_, h) => ({ value: String(h).padStart(2, '0'), label: String(h).padStart(2, '0') }))
const MINUTES = ['00', '15', '30', '45'].map((m) => ({ value: m, label: m }))

/** A 24-hour time as "HH:MM", picked from two dropdowns. */
export function TimeField({ value, onChange, label }: { value: string; onChange: (value: string) => void; label: string }) {
  const [h, m] = value.split(':')
  const minutes = MINUTES.some((o) => o.value === m) ? MINUTES : [...MINUTES, { value: m, label: m }]
  return (
    <span className="inline-flex items-center gap-1" role="group" aria-label={label}>
      <Select value={h} options={HOURS} onValueChange={(v) => onChange(`${v}:${m}`)} className="w-[72px]" aria-label={`${label} hour`} />
      <span className="text-fg-3">:</span>
      <Select value={m} options={minutes} onValueChange={(v) => onChange(`${h}:${v}`)} className="w-[72px]" aria-label={`${label} minutes`} />
    </span>
  )
}
