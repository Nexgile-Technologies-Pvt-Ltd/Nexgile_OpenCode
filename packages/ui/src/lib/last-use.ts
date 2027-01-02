/**
 * When whoever sits before this page did something last. Pages ask the server again and again by themselves, as often as somebody at work needs it. A screen that was
 * left asks more seldom: many stay open for days, and together they would ask as much as the people at work.
 *
 * With each request of the Console goes how long nobody has done anything, because what a page asks by itself is no use of a session: an installation that wants it
 * (`signIn.idleMinutes`) ends the session of such a screen.
 */
import { onWake } from './steady-clock.ts'

const SIGNS = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'] as const

const LEFT_AFTER_S = 600
/** What a page asks more often than that it asks this often when its screen was left. */
export const LEFT_EVERY_MS = 30_000

type Place = Pick<Window, 'addEventListener'>

export interface LastUse {
  /** The seconds since then, whole ones. A page that was opened a moment ago was opened by somebody. */
  idleSeconds(): number
  /** Nobody has done anything for ten minutes. */
  isLeft(): boolean
  /** Calls `listener` with the first sign of somebody after that, and when the computer has slept: whoever opens its lid is there. Gives what ends it. */
  onReturn(listener: () => void): () => void
}

export function watchUse(place: Place | undefined = typeof window === 'undefined' ? undefined : window, now: () => number = Date.now): LastUse {
  let last = now()
  const listeners = new Set<() => void>()
  // a clock that was set back says "a moment ago"
  const idleSeconds = (): number => Math.max(0, Math.floor((now() - last) / 1000))
  const isLeft = (): boolean => idleSeconds() >= LEFT_AFTER_S
  const use = (): void => {
    const wasLeft = isLeft()
    last = now()
    if (wasLeft) for (const listener of [...listeners]) listener()
  }
  for (const sign of SIGNS) place?.addEventListener(sign, use, { passive: true, capture: true })
  return {
    idleSeconds,
    isLeft,
    onReturn(listener) {
      listeners.add(listener)
      const off = onWake(listener)
      return () => {
        listeners.delete(listener)
        off()
      }
    },
  }
}
