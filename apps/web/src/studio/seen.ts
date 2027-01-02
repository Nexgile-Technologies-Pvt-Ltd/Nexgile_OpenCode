import { useCallback, useEffect, useRef, useState } from 'react'
import { reasonOf } from '../shell/errors'

/** What the service says when somebody was faster. */
const NEWER: ReadonlySet<string | undefined> = new Set(['changed', 'changed_meanwhile', 'field_changed', 'head_moved', 'newer_judge', 'newer_severity', 'newer_table', 'newer_version'])
export const isNewer = (error: unknown): boolean => NEWER.has(reasonOf(error))

/**
 * What a person saw when they began to change something. Pages of Studio read themselves again, by the clock and when somebody comes back to the
 * window. A form that then sends the number that was read last, as if the person had read it, writes over somebody else's change, and nobody is
 * told. So a form sends the number of `seen`, and the service notices that somebody was faster. Once the person was told that, it goes on with
 * what is read next: `orTold` goes around the call.
 *
 * `keyOf`: what the form is about. As long as that is the same, a newer one counts as seen. `isHeld`: false while nobody has typed or chosen
 * anything yet, for a form that always stands on its page. `undefined` is what a page has before its first answer: nobody has
 * seen that. Null is something: a project that belongs to no unit.
 */
export function useSeen<T>(now: T, keyOf: (one: T) => unknown, isHeld = true): [seen: T, orTold: <R>(answer: Promise<R>) => Promise<R>] {
  const [held, setHeld] = useState(now)
  /** What was read last when the service said no. */
  const [told, setTold] = useState<{ with: T } | null>(null)
  const isOther = keyOf(now) !== keyOf(held)
  const isTold = told !== null && (isOther || now !== told.with)
  const isKept = isHeld && !isTold && held !== undefined
  if (isTold) setTold(null)
  if (isOther && !isKept) setHeld(now)
  const orTold = async <R>(answer: Promise<R>): Promise<R> => {
    try {
      return await answer
    } catch (caught) {
      if (isNewer(caught)) setTold({ with: now })
      throw caught
    }
  }
  return [isOther && isKept ? held : now, orTold]
}

/** On a slow line nobody waits longer than that for what the page shows after a form was saved. */
const KNOWS_MS = 3_000

/**
 * For a form that stays open after it was saved and then shows what the page knows: asks the page to read it again (`again`), and ends when `now`, which the page has read,
 * is another one. Until then the form stays locked and shows what was sent. Without it the fields would show for a moment what was there before, and whoever goes on at once
 * would write into that.
 */
export function useHolds(now: unknown): (again: () => void) => Promise<void> {
  const waits = useRef<(() => void) | null>(null)
  useEffect(() => {
    waits.current?.()
    waits.current = null
  }, [now])
  // a form that goes away has nothing to wait for
  useEffect(() => () => waits.current?.(), [])
  return useCallback((again) => new Promise((done) => {
    waits.current = done
    setTimeout(done, KNOWS_MS)
    again()
  }), [])
}
