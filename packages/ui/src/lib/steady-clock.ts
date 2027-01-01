/**
 * A clock that only goes on, and that goes on while the computer sleeps too: for "is this older than a minute?" and for what has to begin anew after a night.
 *
 * `performance.now()` is not that clock. On a Mac and on Linux it stands still while the lid is closed, and the timers do the same, so the next morning what a page read in the evening
 * is "a second old" (https://bugzilla.mozilla.org/show_bug.cgi?id=1709767, https://bugs.webkit.org/show_bug.cgi?id=225610). `Date.now()` alone is not it either: somebody, or the
 * network, may set it back. For a moment that a person does not sleep through, such as two presses or a picture that moves, `performance.now()` is right.
 */

/** A smaller difference between the two is their rounding, or a clock that is set right little by little. */
const APART_MS = 1_000
/** How often it is asked whether the computer has slept. */
const LOOK_MS = 2_000
/** Whoever was away for less has missed nothing that the next question would not bring. */
const SLEPT_MS = 20_000

/** So long the computer has slept since this page was opened. */
let slept = 0
let apart = typeof performance === 'undefined' ? 0 : Date.now() - performance.now()

/** Milliseconds since some moment before. A clock that is set forward counts as a sleep: what is older than it was is asked for once more. */
export function steadyNow(): number {
  const own = performance.now()
  const now = Date.now() - own
  if (Math.abs(now - apart) > APART_MS) {
    slept += Math.max(0, now - apart)
    apart = now
  }
  return own + slept
}

const listeners = new Set<() => void>()
let timer: ReturnType<typeof setInterval> | undefined
let wasAt = 0

function look(): void {
  const now = steadyNow()
  // the browser holds back the timers of a tab that nobody sees, and whoever comes back to that one is heard without this
  const isLate = now - wasAt > LOOK_MS + SLEPT_MS && globalThis.document?.visibilityState !== 'hidden'
  wasAt = now
  if (isLate) for (const listener of [...listeners]) listener()
}

/**
 * Calls `listener` within two seconds after the computer has slept, in the tab that is seen. A lid that is opened shows the same page as before, and not every browser says that somebody is
 * back. The network often comes some seconds later. Gives what ends it.
 */
export function onWake(listener: () => void): () => void {
  if (listeners.size === 0) {
    wasAt = steadyNow()
    timer = setInterval(look, LOOK_MS)
  }
  const own = (): void => listener()
  listeners.add(own)
  return () => {
    listeners.delete(own)
    if (listeners.size === 0) clearInterval(timer)
  }
}

/** A longer time makes `setTimeout` go off at once. */
const MOST_MS = 2 ** 31 - 1

/** As `setTimeout`, for a moment that may be hours or weeks away: after a sleep it comes when it is due, and not so much later. Gives what ends it. */
export function afterMs(ms: number, run: () => void): () => void {
  const due = steadyNow() + ms
  let wait: ReturnType<typeof setTimeout>
  const begin = (): void => {
    wait = setTimeout(go, Math.min(Math.max(0, due - steadyNow()), MOST_MS))
  }
  const end = onWake(() => {
    clearTimeout(wait)
    begin()
  })
  const go = (): void => {
    if (steadyNow() < due) return begin()
    end()
    run()
  }
  begin()
  return () => {
    clearTimeout(wait)
    end()
  }
}
