import { useEffect, useRef, useState } from 'react'

/**
 * A field that saves when it is left or with Enter, and goes back with Escape. For a date too: one typed on the keyboard
 * is a valid but wrong day after its first digits (`12/1` of `12/15/2026`), so it is whole only then.
 */
export function TextSave({ id, type = 'text', className, value, disabled, onSave, ...rest }: { id: string; type?: 'text' | 'date'; className: string; value: string; disabled: boolean; onSave(next: string): void; 'aria-describedby'?: string | undefined } & Record<`data-${string}`, string>) {
  const [draft, setDraft] = useState(value)
  // the text last sent: Enter and the blur that follows it (the field is disabled while saving) send it once
  const sent = useRef<string | null>(null)
  useEffect(() => {
    setDraft(value)
    sent.current = null
  }, [value])
  const commit = () => {
    const next = draft.trim()
    if (next === value.trim() || next === sent.current) return
    sent.current = next
    onSave(next)
  }
  return (
    <input
      id={id}
      type={type}
      className={className}
      value={draft}
      disabled={disabled}
      onChange={event => setDraft(event.target.value)}
      // back in the field after a save that failed: the same text may be sent again
      onFocus={() => (sent.current = null)}
      onBlur={commit}
      onKeyDown={event => {
        if (event.key === 'Enter') {
          event.preventDefault()
          commit()
        }
        if (event.key === 'Escape') setDraft(value)
      }}
      {...rest}
    />
  )
}
