/** One of a few things as cards, a radio group: where tickets or documents are, where and what a project publishes. */
import { useId, type ReactNode } from 'react'
import './where.css'

export interface CardOption<T extends string> {
  value: T
  name: ReactNode
  hint?: string
}

export interface CardChoiceProps<T extends string> {
  /** The question: its words, or the id of the heading that asks it. */
  label: { text: string } | { by: string }
  value: T
  options: ReadonlyArray<CardOption<T>>
  /** `data-choice` of each option is `<name>:<value>`, for the tests. */
  name?: string
  busy?: boolean
  onPick(value: T): void
}

export function CardChoice<T extends string>({ label, value, options, name, busy = false, onPick }: CardChoiceProps<T>) {
  const id = useId()
  return (
    <div role="radiogroup" {...('by' in label ? { 'aria-labelledby': label.by } : { 'aria-label': label.text })} className="where-choices">
      {options.map((one) => (
        <label key={one.value} data-where={one.value}>
          <input
            type="radio"
            name={id}
            value={one.value}
            checked={one.value === value}
            disabled={busy}
            aria-labelledby={`${id}-${one.value}-name`}
            aria-describedby={one.hint ? `${id}-${one.value}` : undefined}
            onChange={() => onPick(one.value)}
            {...(name ? { 'data-choice': `${name}:${one.value}` } : {})}
          />
          <b id={`${id}-${one.value}-name`}>{one.name}</b>
          {one.hint && <small id={`${id}-${one.value}`}>{one.hint}</small>}
        </label>
      ))}
    </div>
  )
}
