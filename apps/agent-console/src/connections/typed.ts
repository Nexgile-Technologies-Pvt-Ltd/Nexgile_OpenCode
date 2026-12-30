/**
 * What somebody types as a new secret. Nothing keeps it for later: whoever goes to another page, or to another connection, types it again. But a window that
 * gets room for the list beside the form, or loses it, draws the same form anew at another place, and there it is still what the person has just typed.
 */
import { createContext, useContext, useEffect, useState } from 'react'

export interface Typed {
  /** By the names of its parts. */
  given: Readonly<Record<string, string>>
  /** In the place of one that is kept. */
  isReplacing: boolean
  /** The day on which it ends, as a field for a date has it. */
  endsOn: string
  /** For so many days the one of before goes on. */
  goesOn: '0' | '1' | '7' | '30'
  /** The secret of the area that it uses in place of one of its own. Null: its own. */
  shared: string | null
}
const NOTHING: Typed = { given: {}, isReplacing: false, endsOn: '', goesOn: '1', shared: null }

/** By the form in which it was typed. The page has a new one of these for each connection that somebody opens. */
export type TypedNow = Map<string, Typed>
const Now = createContext<TypedNow | null>(null)
export const KeepsTyped = Now.Provider

export function useTyped(form: string) {
  const now = useContext(Now)
  const [typed, setTyped] = useState(() => now?.get(form) ?? NOTHING)
  useEffect(() => void now?.set(form, typed), [now, form, typed])
  return {
    ...typed,
    type: (next: Partial<Typed>): void => setTyped((before) => ({ ...before, ...next })),
    typePart: (part: string, value: string): void => setTyped((before) => ({ ...before, given: { ...before.given, [part]: value } })),
    forget: (): void => setTyped(NOTHING),
  }
}
