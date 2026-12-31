import type { ReactNode } from 'react'
import { FIELD } from '../ui/field.ts'
import type { NamedClass } from './words.ts'

/** One of the classes of an area, from the lowest to the highest. `none`: what stands above them, for nothing chosen, or for no class. */
export function ClassSelect({ id, label, more, choices, none, value, onChoose, isOff = false, problem = null }: { id: string; label: string; more?: ReactNode; choices: readonly NamedClass[]; none: string; value: string; onChoose(value: string): void; isOff?: boolean; problem?: string | null }) {
  const says = [more ? `${id}-more` : null, problem === null ? null : `${id}-problem`].filter((one) => one !== null).join(' ')
  return (
    <div className="max-w-md">
      <label htmlFor={id} className="mb-1 block text-label font-medium">{label}</label>
      <select id={id} value={value} disabled={isOff} aria-invalid={problem !== null || undefined} aria-describedby={says || undefined} onChange={(event) => onChoose(event.target.value)} className={FIELD}>
        <option value="">{none}</option>
        {choices.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}
      </select>
      {problem !== null && <p id={`${id}-problem`} role="alert" className="mt-1 text-label font-medium text-destructive">{problem}</p>}
      {more && <p id={`${id}-more`} className="mt-1 text-label text-secondary">{more}</p>}
    </div>
  )
}
