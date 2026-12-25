/** The form above a list in which people look for something. What it asks for stands in the address, so that "back" and a link come to the same list. */
import { useLayoutEffect, useRef, type FormEvent, type ReactNode } from 'react'
import { Button } from './Button.tsx'

export interface ListFormProps {
  /** What the address asks for, by the names of the fields. */
  values: Readonly<Record<string, string>>
  /** On the button. */
  send: string
  onSend(values: Record<string, string>): void
  className?: string
  children: ReactNode
}

export function ListForm({ values, send, onSend, className = '', children }: ListFormProps) {
  const form = useRef<HTMLFormElement>(null)
  // a new address, such as with "back", fills the fields anew. They are the same fields, so the focus stays with whoever has just sent them
  useLayoutEffect(() => {
    for (const [name, value] of Object.entries(values)) {
      const field = form.current?.elements.namedItem(name)
      if (field instanceof HTMLInputElement || field instanceof HTMLSelectElement) field.value = value
    }
  }, [JSON.stringify(values)])
  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault()
    const sent = new FormData(event.currentTarget)
    onSend(Object.fromEntries(Object.keys(values).map((name) => [name, String(sent.get(name) ?? '').trim()])))
  }
  return (
    <form ref={form} role="search" onSubmit={submit} className={`mb-4 flex flex-wrap items-end gap-3 ${className}`}>
      {children}
      <Button type="submit">{send}</Button>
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
