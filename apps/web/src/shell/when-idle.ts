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
