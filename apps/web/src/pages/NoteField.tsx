import { useEffect, useRef } from 'react'

/** A few words to somebody: to the administrators who are asked to let a person in, or to whoever handed them a step of a setup. `takesFocus`: a press opened it. */
export function NoteField({ id, label, example, maxLength, value, onChange, readOnly = false, takesFocus = false }: { id: string; label: string; example: string; maxLength: number; value: string; onChange(value: string): void; readOnly?: boolean; takesFocus?: boolean }) {
  const field = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    if (takesFocus) field.current?.focus()
  }, [takesFocus])
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-label-sm font-medium text-foreground">{label}</label>
      <textarea
        ref={field}
        id={id}
        name="note"
        rows={2}
        maxLength={maxLength}
        value={value}
        readOnly={readOnly}
        placeholder={example}
        onChange={event => onChange(event.target.value)}
        className="min-h-16 resize-y rounded-md border border-[color:var(--border-control)] bg-background px-3 py-2 text-label-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-accent"
      />
    </div>
  )
}
