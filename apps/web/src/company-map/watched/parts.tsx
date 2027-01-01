/** Small pieces of the form of a watched number (USE-6). */
import { useId, type ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import { FIELD, FOCUS } from '../../cloud/looks'

export const SELECT = `${FIELD} h-9 max-w-full max-sm:h-11`
export type PartName = 'over' | 'look' | 'then'

export function Tick({ name, checked, disabled, onChange, hint, children }: { name: string; checked: boolean; disabled: boolean; onChange(is: boolean): void; hint?: string; children: ReactNode }) {
  return (
    <label className="flex min-w-0 cursor-pointer items-start gap-2 text-label max-sm:min-h-11">
      <input type="checkbox" checked={checked} disabled={disabled} onChange={({ target }) => onChange(target.checked)} className={`mt-0.5 size-4 shrink-0 accent-[var(--accent)] ${FOCUS}`} data-watch-tick={name} />
      <span className="min-w-0 wrap-anywhere">{children}{hint && <span className="block text-label-sm text-secondary">{hint}</span>}</span>
    </label>
  )
}

/** One line of the form: it says what is chosen, and a press opens it. */
export function Part({ name, label, says, isOpen, onToggle, children }: { name: PartName; label: string; says: string; isOpen: boolean; onToggle(): void; children: ReactNode }) {
  const id = useId()
  return (
    <div className="flex min-w-0 flex-col gap-2" data-watch-part={name}>
      <div className="grid min-w-0 grid-cols-[4rem_minmax(0,1fr)] items-start gap-2">
        <span id={`${id}-label`} className="pt-2 text-label-sm text-secondary">{label}</span>
        <button
          type="button" aria-expanded={isOpen} aria-controls={`${id}-part`} aria-labelledby={`${id}-label ${id}-says`} onClick={onToggle}
          className={`${FIELD} flex min-h-9 w-full items-center justify-between gap-2 px-3 py-1.5 text-start hover:bg-fill-hover max-sm:min-h-11`}
        >
          <span id={`${id}-says`} dir="auto" className="min-w-0 wrap-anywhere" data-watch-says={name}>{says}</span>
          <ChevronDown aria-hidden="true" className={`size-4 shrink-0 text-secondary ${isOpen ? 'rotate-180' : ''}`} />
        </button>
      </div>
      <div id={`${id}-part`} hidden={!isOpen} className={isOpen ? 'flex min-w-0 flex-col gap-3 rounded-md border border-border p-3' : ''}>{isOpen && children}</div>
    </div>
  )
}
