/** One of a few things as cards beside each other, a radio group: each with its name and one line of what follows from it. */
import { useId, type ReactNode } from 'react'

export interface Choice<T extends string> {
  value: T
  name: ReactNode
  hint: ReactNode
}

export function ChoiceCards<T extends string>({ labelledBy, value, choices, disabled = false, name, onPick }: {
  /** The id of the heading that asks. */
  labelledBy: string
  value: T
  choices: ReadonlyArray<Choice<T>>
  disabled?: boolean
  /** `data-choice` of each is `<name>:<value>`, for the tests. */
  name: string
  onPick(value: T): void
}) {
  const id = useId()
  return (
    <div role="radiogroup" aria-labelledby={labelledBy} className="grid min-w-0 gap-3 @2xl:grid-cols-3">
      {choices.map((one) => (
        <label
          key={one.value}
          className="grid min-w-0 cursor-pointer grid-cols-[auto_minmax(0,1fr)] content-start gap-x-2.5 gap-y-1 rounded-lg border border-control bg-raised p-4 text-label-sm has-[:checked]:border-accent has-[:checked]:ring-1 has-[:checked]:ring-accent has-[:disabled]:cursor-not-allowed has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent has-[:focus-visible]:ring-offset-2 forced-colors:has-[:checked]:outline-2"
        >
          <input
            type="radio"
            name={id}
            value={one.value}
            checked={one.value === value}
            disabled={disabled}
            onChange={() => onPick(one.value)}
            aria-labelledby={`${id}-${one.value}`}
            aria-describedby={`${id}-${one.value}-hint`}
            className="mt-1 size-3.5 accent-accent-solid outline-none"
            data-choice={`${name}:${one.value}`}
          />
          <span id={`${id}-${one.value}`} className="text-label font-semibold text-foreground">{one.name}</span>
          <span id={`${id}-${one.value}-hint`} className="col-start-2 text-secondary">{one.hint}</span>
        </label>
      ))}
    </div>
  )
}
