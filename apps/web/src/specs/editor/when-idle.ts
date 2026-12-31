/**
 * What is read out of a long text for the page around it waits until the text is open: it takes as long as the text, and nobody could press or
 * type in that time. A short text is read at once, so that nothing on the page changes after the first look.
 */

/** A text of more blocks than this opens first, and what is read out of it comes once the page has nothing else to do. */
export const LONG_BLOCKS = 1_000
/** It comes after this time also where the page is busy. */
const IDLE_MAX_MS = 2_000

/** Calls `steps` one after the other, each when the browser has time, soon where it cannot say so (Safari). Returns the way to call them off. */
export function whenIdle(steps: readonly (() => void)[]): () => void {
  let callOff = () => undefined as void
  const next = (i: number) => {
    const step = () => {
      if (i + 1 < steps.length) next(i + 1)
      steps[i]!()
    }
    if (typeof window.requestIdleCallback === 'function') {
      const idle = window.requestIdleCallback(step, { timeout: IDLE_MAX_MS })
      callOff = () => window.cancelIdleCallback(idle)
    } else {
      const timer = setTimeout(step, 200)
      callOff = () => clearTimeout(timer)
    }
  }
  next(0)
  return () => callOff()
}
