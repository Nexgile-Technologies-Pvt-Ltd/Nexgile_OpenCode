/** A field for an amount of US dollars. */
import { Labelled, saidOf } from './Labelled'
import { FIELD } from './looks'

export function MoneyField({ id, label, hint, value, disabled = false, problem, onChange }: { id: string; label: string; hint: string; value: string; disabled?: boolean; problem: string | null; onChange(value: string): void }) {
  return (
    <Labelled id={id} label={label} hint={hint} problem={problem}>
      <span className="relative flex">
        <span aria-hidden="true" className="pointer-events-none absolute start-2.5 top-1/2 -translate-y-1/2 text-label text-secondary">$</span>
        <input {...saidOf(id, true, problem)} type="text" inputMode="decimal" autoComplete="off" value={value} disabled={disabled} maxLength={12} onChange={({ target }) => onChange(target.value)} className={`${FIELD} h-9 w-full ps-6`} data-money="" />
      </span>
    </Labelled>
  )
}
