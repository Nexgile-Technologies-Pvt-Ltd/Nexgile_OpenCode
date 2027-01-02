/** The field for a reason or a question to an agent, which has to be filled in. */
import { useId, useState, type FormEvent, type ReactNode } from 'react'
import { FIELD } from '../../ui/field.ts'

/** A field for some sentences, which has to be filled in. */
export function Sentences({ label, hint, name, error }: { label: string; hint?: ReactNode; name: string; error: string | null }) {
  const id = useId()
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-label font-medium">
        {label}
      </label>
      {hint && (
        <p id={`${id}-hint`} className="mb-1 text-label text-secondary">
          {hint}
        </p>
      )}
      <textarea id={id} name={name} rows={3} aria-invalid={error !== null} aria-describedby={`${hint ? `${id}-hint` : ''} ${error ? `${id}-error` : ''}`.trim() || undefined} className={`${FIELD} py-1`} />
      {error && (
        <p id={`${id}-error`} className="mt-1 text-label font-medium text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}

/** The text of a field of the form that was sent. Without one, the field gets the focus and its error. */
export function useNeeded(name: string): { error: boolean; read(event: FormEvent<HTMLFormElement>): string | null } {
  const [error, setError] = useState(false)
  return {
    error,
    read(event) {
      event.preventDefault()
      const field = event.currentTarget.elements.namedItem(name) as HTMLTextAreaElement
      const text = field.value.trim()
      setError(text === '')
      if (text !== '') return text
      field.focus()
      return null
    },
  }
}
