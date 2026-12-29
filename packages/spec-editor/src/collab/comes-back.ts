/**
 * When a page has its network again, or its computer wakes up: a stream that was open before may be dead without a word
 * (nothing tells a browser that the other end is gone), and a read that a last event asked for may have failed. Whoever
 * holds a stream opens it again then, and whoever listens to it reads again. A module of its own, as `backoff.ts` is.
 */

/** The browser's window; tests pass a fake. */
export interface ComesBackWindow {
  addEventListener(type: string, listener: () => void): void
  removeEventListener(type: string, listener: () => void): void
}

export interface ComesBackOptions {
  /** Default: `globalThis.window`; without one nothing is ever told. */
  window?: ComesBackWindow | null
  now?: () => number
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (timer: unknown) => void
}

/** How often the clock is looked at. */
export const CLOCK_MS = 10_000
/** A look that comes this much too late: the computer slept. A tab in the background is looked at each minute, and is no sleeper. */
export const SLEPT_MS = 90_000

/** Calls `listener` when the browser says that it is online again, and after the computer slept; returns what ends that. */
export function onComesBack(listener: () => void, opts: ComesBackOptions = {}): () => void {
  const win = opts.window === undefined ? ((globalThis as { window?: Partial<ComesBackWindow> }).window ?? null) : opts.window
  if (!win?.addEventListener) return () => undefined
  const now = opts.now ?? Date.now
  const setTimer = opts.setTimer ?? ((fn, ms) => setTimeout(fn, ms))
  const clearTimer = opts.clearTimer ?? ((timer) => clearTimeout(timer as ReturnType<typeof setTimeout>))
  let looked = now()
  let timer: unknown
  const look = () => {
    timer = setTimer(() => {
      const slept = now() - looked > CLOCK_MS + SLEPT_MS
      looked = now()
      look()
      if (slept) listener()
    }, CLOCK_MS)
  }
  look()
  win.addEventListener('online', listener)
  return () => {
    clearTimer(timer)
    win.removeEventListener?.('online', listener)
  }
}
