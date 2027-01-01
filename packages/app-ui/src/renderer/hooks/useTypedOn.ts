import { useCallback, useLayoutEffect, useRef } from 'react'

/**
 * A save is on its way, and the person types on or opens something else. What its answer then closes or
 * empties must be what was sent, and not what they write by then (#2490).
 */

/** For a field that is empty again once its words are saved: words that were typed since stay. */
export function unlessTypedOn<T>(sent: T, empty: T): (now: T) => T {
  return now => (Object.is(now, sent) ? empty : now)
}

/**
 * For an editor that closes once its words are saved. Called at the press; what it gives says after the
 * answer whether the text is still the one of the press. If not, the editor stays open with the newer words.
 */
export function useUnchangedSince<T>(text: T): () => () => boolean {
  const latest = useRef(text)
  useLayoutEffect(() => { latest.current = text }, [text])
  return useCallback(() => {
    const sent = latest.current
    return () => Object.is(latest.current, sent)
  }, [])
}

/**
 * For a dialog that closes once its thing is made. Called at the press; what it gives says after the answer
 * whether the dialog of the press is still there. A person can close it meanwhile and open it for the next one.
 * `open` is what a new opening changes: whether it is open, or what it is open for.
 */
export function useSameOpening(open: unknown = true): () => () => boolean {
  const opening = useRef(0)
  useLayoutEffect(() => () => { opening.current += 1 }, [open])
  return useCallback(() => {
    const press = opening.current
    return () => opening.current === press
  }, [])
}
