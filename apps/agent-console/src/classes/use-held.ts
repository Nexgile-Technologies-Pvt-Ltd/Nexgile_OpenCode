import { useState } from 'react'
import type { ClassChange } from './words.ts'

export interface HeldChange<Change extends ClassChange = ClassChange> {
  change: Change
  /** Nobody can decide about it any more, as far as the page knows. */
  isOver: boolean
  /** A window about it is open, or closed again. */
  hold(isOpen: boolean): void
}

/**
 * The questions that wait. While a person has the window of one open, it stays on the page as they opened it, also when somebody else decides in the meantime: they
 * would lose the window with what they have written, and never read why.
 */
export function useHeld<Change extends ClassChange>(open: readonly Change[]): Array<HeldChange<Change>> {
  const [held, setHeld] = useState<Change | null>(null)
  const shown = held === null ? open : open.some(({ id }) => id === held.id) ? open.map((one) => (one.id === held.id ? held : one)) : [held, ...open]
  return shown.map((change) => ({ change, isOver: !open.some(({ id, may }) => id === change.id && may.length > 0), hold: (isOpen) => setHeld(isOpen ? change : null) }))
}
