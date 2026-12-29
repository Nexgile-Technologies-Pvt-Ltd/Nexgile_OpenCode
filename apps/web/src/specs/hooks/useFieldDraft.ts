import { useRef, useState } from 'react'
import { useTextVersion } from './useTextVersion'

/**
 * Whether what stands in a field is something the person has begun and not sent: it is not the text that they began
 * from, and not what this field sent last (its answer may be written a little differently: `a,b` becomes `a, b`).
 */
export const isBegun = (draft: string, from: string, sent: string | null): boolean => draft !== from && draft.trim() !== sent?.trim()

export interface FieldDraft {
  /** What stands in the field. */
  draft: string
  type(next: string): void
  /** The field shows what is stored now (Escape). */
  back(): void
  /** What stands in the field is what is stored: with `data-is-stored` on the field nothing of it is kept when the sign-in ends (`shell/kept-typing.ts`). */
  isStored: boolean
  /** The stored text that they began from: `was` of a save, where a row has no version. */
  from: string
  /** What the person typed is what they began from: nothing is meant, also when something else is stored by now. */
  isAsBefore(): boolean
  /** This text is sent now, so it is no longer something begun. */
  send(next: string): void
  /** It was sent already: Enter, and the leaving that follows it, send a text once. */
  isSent(next: string): boolean
  /** The person is back in the field, perhaps after a save that failed: the same text may be sent again. */
  mayResend(): void
  /**
   * The version that a save of this field names (`useTextVersion`): once somebody else changed the same field, the one
   * from before, so that the API answers `version_conflict` and the page asks.
   */
  version: number
}

/**
 * The text of a field that saves when it is left, on a page that reads itself again while somebody else works on the
 * same thing. The field follows what is stored, except while the person writes in it: their words are never replaced
 * under their hands.
 */
export function useFieldDraft(value: string, version = 0): FieldDraft {
  const [draft, setDraft] = useState(value)
  /** The stored text that the person began from, and the one that this field knows of. */
  const [from, setFrom] = useState(value)
  const [known, setKnown] = useState(value)
  const sent = useRef<string | null>(null)
  const again = useRef(false)
  const follow = () => {
    sent.current = null
    setFrom(value)
    setDraft(value)
  }
  // in the drawing itself: an effect comes later on a busy computer, and would replace the letters typed until then
  if (value !== known) {
    setKnown(value)
    if (!isBegun(draft, from, sent.current) || draft.trim() === value.trim()) follow()
  }
  const held = useTextVersion(value, version, isBegun(draft, from, sent.current))
  return {
    draft,
    type: setDraft,
    back: follow,
    isStored: draft.trim() === value.trim(),
    from,
    isAsBefore: () => draft.trim() === from.trim(),
    send(next) {
      sent.current = next
      again.current = false
    },
    isSent: (next) => next === sent.current && !again.current,
    mayResend() {
      again.current = true
    },
    version: held,
  }
}
