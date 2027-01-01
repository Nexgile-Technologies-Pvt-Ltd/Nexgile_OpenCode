/** The form above a list in which people look for something. What it asks for stands in the address, so that "back" and a link come to the same list. */
import { useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useTexts } from '../state/console.tsx'
import { Button } from './Button.tsx'
import { useHeard } from './Voice.tsx'

/** What the list shows now, for a person who hears the page: the focus stays on the form, and nothing else says to them that the list below is another one. */
export interface Found {
  count: number
  hasMore: boolean
  /** What stands there when the list is empty. */
  nothing: string
}

export interface ListFormProps {
  /** What the address asks for, by the names of the fields. */
  values: Readonly<Record<string, string>>
  /** Where in the list the page begins, as the address has it. Empty: with the first one. */
  from: string
  /** Null as long as the answer is not there. */
  found: Found | null
  /** On the button. */
  send: string
  onSend(values: Record<string, string>): void
  /** Where a page has two of them: the id of the heading of the list. */
  of?: string
  className?: string
  children: ReactNode
}

export function ListForm({ values, from, found, send, onSend, of, className = '', children }: ListFormProps) {
  const { t } = useTexts()
  const form = useRef<HTMLFormElement>(null)
  // the same once more is an answer too
  const [sent, setSent] = useState(0)
  useHeard(() => found && (found.count === 0 ? found.nothing : t(`shell.list.${from === '' ? 'shows' : 'goesOn'}${found.hasMore ? '.more' : ''}`, { count: found.count })), { when: JSON.stringify([values, from, sent]) })
  // a new address, such as with "back", fills the fields anew. They are the same fields, so the focus stays with whoever has just sent them
  useLayoutEffect(() => {
    for (const [name, value] of Object.entries(values)) {
      const field = form.current?.elements.namedItem(name)
      // a box that is ticked sends its own value, and one that is not sends nothing
      if (field instanceof HTMLInputElement && field.type === 'checkbox') field.checked = value !== ''
      else if (field instanceof HTMLInputElement || field instanceof HTMLSelectElement) field.value = value
    }
  }, [JSON.stringify(values)])
  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault()
    const written = new FormData(event.currentTarget)
    setSent(sent + 1)
    onSend(Object.fromEntries(Object.keys(values).map((name) => [name, String(written.get(name) ?? '').trim()])))
  }
  return (
    <form ref={form} role="search" aria-labelledby={of} onSubmit={submit} className={`mb-4 flex flex-wrap items-end gap-3 ${className}`}>
      {children}
      <Button type="submit" aria-describedby={of}>{send}</Button>
    </form>
  )
}

/** A field with its name above it. */
export const ListField = ({ label, className = '', children }: { label: string; className?: string; children: ReactNode }) => (
  <label className={`text-label ${className}`}>
    <span className="mb-1 block text-secondary">{label}</span>
    {children}
  </label>
)

/** Whether a list is so long that people look for something in it. It stays so while the page is open: a form does not go away under the hands of a person. */
export function useIsLong(isLong: boolean): boolean {
  const was = useRef(isLong)
  was.current ||= isLong
  return was.current
}
