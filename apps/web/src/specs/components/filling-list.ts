/**
 * A long list that a person reads, searches with the browser and prints: all of it is on the page, but not in the first moment. What fills
 * the window is drawn at once, and the rest follows in the next moments, each time as much as there is already, while the page answers. A
 * page with a thousand rows opens as fast as one with ten.
 *
 *   const drawn = useFilling(rows.length)
 *   rows.slice(0, drawn).map(…)
 *
 * A list whose rows are only looked through, or that has more than some thousand, draws the rows in view alone (`long-list.ts`).
 */
import { startTransition, useEffect, useState } from 'react'
import { usePrinting } from '../../printing'

/** More than a tall window shows. */
export const DRAWN_AT_ONCE = 60

/** How long the rest waits where the browser cannot say that it has time, and at most where it can. */
const LATER_MS = 150
const LATEST_MS = 1_000

export const nextDrawn = (drawn: number, count: number): number => Math.min(count, drawn * 2)

/** How many of `count` rows are drawn now. A list that grows later goes on from there, and on paper all of them stand. */
export function useFilling(count: number, atOnce = DRAWN_AT_ONCE): number {
  const isPrinting = usePrinting()
  const [drawn, setDrawn] = useState(atOnce)
  useEffect(() => {
    if (drawn >= count) return
    const goOn = () => startTransition(() => setDrawn((now) => Math.max(now, nextDrawn(drawn, count))))
    // not in the way of what the page still reads and draws; Safari does not say when it has time
    if (typeof window.requestIdleCallback !== 'function') {
      const timer = setTimeout(goOn, LATER_MS)
      return () => clearTimeout(timer)
    }
    const idle = window.requestIdleCallback(goOn, { timeout: LATEST_MS })
    return () => window.cancelIdleCallback(idle)
  }, [drawn, count])
  return isPrinting ? count : Math.min(drawn, count)
}
