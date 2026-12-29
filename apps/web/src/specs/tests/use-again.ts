/**
 * The lists of cases, runs, results and bugs while others work: read again when something changed, as long as they are.
 *
 * - Whoever pressed "Load more" gets the page, also when the list is read again at that moment (`rows` counts it).
 * - What changes while the list is read is read once after it. A run that a pipeline reports to writes several results a
 *   second: a long list that began anew each time would never come to its end.
 */
import { useCallback, useEffect, useRef } from 'react'

interface ListNow {
  status: 'loading' | 'ready' | 'error'
  items: readonly unknown[]
  /** "Load more" was pressed, and the page is not there yet. */
  more: boolean
}

/** The rows that the list is read up to: those that are there, and one more for the page that somebody waits for. */
export const rowsWanted = (list: ListNow): number => list.items.length + (list.more ? 1 : 0)

/** `load` reads the list from its start, up to as many rows as it is told. */
export function useAgain(list: ListNow, load: (rows: () => number) => void): () => void {
  const now = useRef({ list, load })
  now.current = { list, load }
  const isMissed = useRef(false)
  const again = useCallback(() => {
    if (now.current.list.status === 'loading') isMissed.current = true
    else now.current.load(() => rowsWanted(now.current.list))
  }, [])
  useEffect(() => {
    if (list.status === 'loading' || !isMissed.current) return
    isMissed.current = false
    again()
  }, [list.status, again])
  return again
}
