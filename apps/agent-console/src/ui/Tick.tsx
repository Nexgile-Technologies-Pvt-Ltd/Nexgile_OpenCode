import { type ReactNode, useId } from 'react'

export interface TickProps {
  /** `data-field`: by it the form finds the field that gets the focus. */
  field: string
  label: string
  hint?: string | undefined
  /** Null: nothing is wrong. */
  error: ReactNode
  isOn: boolean
  set(isOn: boolean): void
}

/** A box to tick, with its words behind it. */
export function Tick({ field, label, hint, error, isOn, set }: TickProps) {
  const id = useId()
  return (
    <div data-field={field}>
      <label className="flex min-h-8 items-start gap-2 text-label font-medium pointer-coarse:min-h-11 pointer-coarse:items-center">
        <input type="checkbox" className="mt-0.5 size-4 shrink-0" checked={isOn} aria-invalid={error !== null} aria-describedby={[hint && `${id}-hint`, error !== null && `${id}-error`].filter(Boolean).join(' ') || undefined} onChange={(event) => set(event.target.checked)} />
        <span className="min-w-0 break-words">{label}</span>
      </label>
      {hint && (
        <p id={`${id}-hint`} className="ps-6 text-label text-secondary">
          {hint}
        </p>
      )}
      {error !== null && (
        <p id={`${id}-error`} className="mt-1 text-label font-medium text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}
