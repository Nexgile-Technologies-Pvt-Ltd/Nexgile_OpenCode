/** Days of the week, each one on or off: of an order by the clock (WIS-5), and of the hours in which only people may ask (ACR-9). */
import { dayName } from './kept'

const DAYS = [1, 2, 3, 4, 5, 6, 7] as const

export function DaysChoice({ days, label, disabled, onChange }: { days: readonly number[]; label: string; disabled?: boolean; onChange(days: number[]): void }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-1.5" data-days="">
      {DAYS.map((day) => (
        <label key={day} className={`inline-flex min-h-9 cursor-pointer items-center rounded-md border px-2.5 text-label max-sm:min-h-11 has-focus-visible:ring-2 has-focus-visible:ring-accent ${days.includes(day) ? 'border-accent bg-accent-tint font-medium text-accent' : 'border-[color:var(--border-control)] text-foreground hover:bg-fill-hover'}`}>
          <input type="checkbox" className="sr-only" aria-label={dayName(day)} disabled={disabled} checked={days.includes(day)} onChange={({ target }) => onChange(target.checked ? [...days, day].sort() : days.filter((one) => one !== day))} data-day={day} />
          <span aria-hidden="true">{dayName(day, 'short')}</span>
        </label>
      ))}
    </div>
  )
}
