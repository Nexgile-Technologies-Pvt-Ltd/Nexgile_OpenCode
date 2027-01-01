/** A field of a form that the page makes itself, with its name, a hint, and what is wrong with it. For one that the page did not make, take FormField.tsx. */
import { useId, type ReactNode } from 'react'
import { FIELD } from './field.ts'

interface FieldProps {
  /** `data-field`: by it the form finds the field that gets the focus. */
  field: string
  label: string
  hint?: string
  /** Null: nothing is wrong. */
  error: ReactNode
}
interface SharedOfField {
  id: string
  'aria-describedby': string | undefined
  'aria-invalid': boolean
  className: string
}

export function Field({ field, label, hint, error, children }: FieldProps & { children(shared: SharedOfField): ReactNode }) {
  const id = useId()
  return (
    <div data-field={field}>
      <label id={nameOfField(id)} htmlFor={id} className="mb-1 block text-label font-medium wrap-anywhere">
        {label}
      </label>
      <Hint id={id} text={hint} />
      {children({ id, 'aria-describedby': saidOf(id, hint, error), 'aria-invalid': error !== null, className: FIELD })}
      <Wrong id={id} text={error} />
    </div>
  )
}

/** Several things to choose, below one name. */
export function Choices({ field, label, hint, error, children }: FieldProps & { children: ReactNode }) {
  const id = useId()
  return (
    <fieldset data-field={field} aria-describedby={saidOf(id, hint, error)} aria-invalid={error !== null}>
      <legend className="mb-1 text-label font-medium">{label}</legend>
      <Hint id={id} text={hint} />
      {children}
      <Wrong id={id} text={error} />
    </fieldset>
  )
}

/** What a button or an input beside the field is about, for its `aria-describedby`: the name of the field. */
export const nameOfField = (id: string): string => `${id}-label`

const saidOf = (id: string, hint: string | undefined, error: ReactNode): string | undefined => [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ') || undefined
const Hint = ({ id, text }: { id: string; text: string | undefined }) =>
  text ? (
    <p id={`${id}-hint`} className="mb-1 text-label text-secondary wrap-anywhere">
      {text}
    </p>
  ) : null
const Wrong = ({ id, text }: { id: string; text: ReactNode }) =>
  text ? (
    <p id={`${id}-error`} className="mt-1 text-label font-medium text-destructive">
      {text}
    </p>
  ) : null
