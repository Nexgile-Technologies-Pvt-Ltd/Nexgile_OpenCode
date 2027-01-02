import { dropHalfDate, saysHalfDate } from '@nexgile/ui/half-dates'
import { useFieldDraft } from '../hooks/useFieldDraft'

/** What leaving the field sends: the text, nothing (it is as it was), or null: it goes back to its text. */
export function textToSave(draft: string, value: string, required: boolean): string | undefined | null {
  const next = draft.trim()
  if (required && next === '') return null
  return next === value.trim() ? undefined : next
}

/**
 * A field that saves when it is left or with Enter, and goes back with Escape. For a date too: one typed on the keyboard
 * is a valid but wrong day after its first digits (`12/1` of `12/15/2026`), so it is whole only then. One that is left half is not
 * saved as "no date": the field stays, and says so.
 *
 * What the person is typing stays when somebody else changes the same field. `onSave` names the `version` that they
 * began from, so that the API refuses it and the page asks; `from` is the text that they began from. When it answers false, nothing was
 * stored, and Enter sends the same text again.
 */
export function TextSave({ id, type = 'text', className, value, disabled = false, required = false, version, onSave, onLeave, ...rest }: { id: string; type?: 'text' | 'date'; className: string; value: string; /** The version of what the page shows. */ version?: number; /** A field that can't be empty: emptied, it goes back to its text. */ required?: boolean; /** Nobody may change it. A save that is on its way is no reason: the person would lose the focus (`SaveTurns`). */ disabled?: boolean; onSave(next: string, version: number, from: string): void | Promise<boolean>; /** The person is done with it: with a key (Enter, Escape), or by going elsewhere. For a field that is there only while somebody writes in it. */ onLeave?: (how: 'key' | 'away') => void; autoFocus?: boolean; placeholder?: string; list?: string; 'aria-describedby'?: string | undefined; 'aria-label'?: string } & Record<`data-${string}`, string>) {
  const field = useFieldDraft(value, version)
  const commit = () => {
    const next = textToSave(field.draft, value, required)
    if (next === null || field.isAsBefore()) return field.back()
    if (next === undefined || field.isSent(next)) return
    field.send(next)
    void Promise.resolve(onSave(next, field.version, field.from)).then((isStored) => isStored === false && field.mayResend())
  }
  return (
    <input
      id={id}
      type={type}
      className={className}
      value={field.draft}
      disabled={disabled}
      data-is-stored={field.isStored ? '' : undefined}
      onChange={event => field.type(event.target.value)}
      onFocus={field.mayResend}
      onBlur={event => {
        if (saysHalfDate(event.currentTarget)) return
        commit()
        onLeave?.('away')
      }}
      enterKeyHint="done"
      onKeyDown={event => {
        if (event.key === 'Enter') {
          event.preventDefault()
          if (saysHalfDate(event.currentTarget)) return
          commit()
          onLeave?.('key')
        }
        if (event.key === 'Escape') {
          dropHalfDate(event.currentTarget)
          field.back()
          if (!onLeave) return
          // This key is for the field: the sheet around it stays
          event.stopPropagation()
          onLeave('key')
        }
      }}
      {...rest}
    />
  )
}
