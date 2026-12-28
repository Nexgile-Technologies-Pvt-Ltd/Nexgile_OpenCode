/** One of a few ways, one beside the other in one bar, as many in a line as there is room for. Below it stands what belongs to the way that is chosen. */
import { useId } from 'react'

const SEGMENT = 'relative -ms-px -mt-px inline-flex min-h-9 max-w-full items-center border px-2.5 text-label first:rounded-s-lg last:rounded-e-lg has-[:checked]:bg-accent-tint has-[:checked]:font-semibold has-[:checked]:text-accent has-[:focus-visible]:outline-2 has-[:focus-visible]:-outline-offset-2 has-[:focus-visible]:outline-focus pointer-coarse:min-h-11 cursor-pointer hover:bg-fill-hover'

export interface SegmentsProps<T extends string> {
  /** What is chosen here, for whoever does not see what stands around it. */
  label: string
  /** By it the form finds the field that gets the focus. */
  field: string
  options: readonly { id: T; name: string }[]
  /** Null: none of them yet. */
  chosen: T | null
  onChoose(id: T): void
  isWrong?: boolean
  /** What stands below it. */
  describedBy?: string
}

export function Segments<T extends string>({ label, field, options, chosen, onChoose, isWrong = false, describedBy }: SegmentsProps<T>) {
  const name = useId()
  return (
    <fieldset data-field={field} aria-describedby={describedBy} className="min-w-0">
      <legend className="sr-only">{label}</legend>
      <div className="flex max-w-full flex-wrap ps-px pt-px">
        {options.map((one) => (
          <label key={one.id} className={SEGMENT}>
            <input type="radio" name={name} checked={chosen === one.id} aria-invalid={(isWrong && chosen === one.id) || undefined} onChange={() => onChoose(one.id)} className="absolute inset-0 cursor-pointer opacity-0" />
            <span className="min-w-0 break-words">{one.name}</span>
          </label>
        ))}
      </div>
    </fieldset>
  )
}
