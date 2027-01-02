/** What stood in the fields of a form when somebody opened it, so that the words of somebody else are not overwritten in silence (#2215, #2523). */
import { useState } from 'react'
import { dropSecondClick } from '../settings/components/second-click'
import { detailsOf, reasonOf } from './errors'

/** What somebody else has written meanwhile, as the service says it with its refusal. */
export const writtenMeanwhile = (error: unknown): Record<string, unknown> | null => (reasonOf(error) === 'changed_meanwhile' ? ((detailsOf(error) as { now?: Record<string, unknown> } | undefined)?.now ?? {}) : null)

export interface Opened<Fields extends object> {
  /** What the person saw, for `was`. Once they have heard of something else, it is that: when they send again, they know what they replace. */
  opened: Fields
  /** What the last refusal said that stands there now, for a form that shows it. */
  theirs: Partial<Fields> | null
  /** Whether the refusal was about such words: then the page behind the form is old too. */
  heard(error: unknown): boolean
  /** The page shows something else now, and the form with it. */
  saw(fields: Partial<Fields>): void
  /** Sends what the person saw along, and hears what the answer says. */
  send<Answer>(call: (was: Fields) => Promise<Answer>): Promise<Answer>
}

export function useOpened<Fields extends object>(first: Fields | (() => Fields)): Opened<Fields> {
  const [{ opened, theirs }, set] = useState(() => ({ opened: typeof first === 'function' ? (first as () => Fields)() : first, theirs: null as Partial<Fields> | null }))
  const heard = (error: unknown) => {
    const now = writtenMeanwhile(error) as Partial<Fields> | null
    if (now === null) return false
    // the second half of a double click is no answer to what the form says now
    if (typeof window !== 'undefined') dropSecondClick(window)
    set((before) => ({ opened: { ...before.opened, ...now }, theirs: now }))
    return true
  }
  return {
    opened,
    theirs,
    heard,
    saw: (fields) => set((before) => ({ opened: { ...before.opened, ...fields }, theirs: null })),
    async send(call) {
      try {
        return await call(opened)
      } catch (error) {
        heard(error)
        throw error
      }
    },
  }
}
