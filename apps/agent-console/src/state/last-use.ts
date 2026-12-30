/**
 * When whoever sits before this page did something last. Pages ask the Runtime again and again by themselves, and that is no use of a session: with each
 * request goes how long nobody has done anything, so an installation that asks for it (`signIn.idleMinutes`) can end the session of a screen that was left.
 */
const SIGNS = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'] as const

type Place = Pick<Window, 'addEventListener'>

/** Gives the seconds since then, whole ones. A page that was opened a moment ago was opened by somebody. */
export function watchUse(place: Place | undefined = typeof window === 'undefined' ? undefined : window, now: () => number = Date.now): () => number {
  let last = now()
  for (const sign of SIGNS) place?.addEventListener(sign, () => void (last = now()), { passive: true, capture: true })
  // a clock that was set back says "a moment ago"
  return () => Math.max(0, Math.floor((now() - last) / 1000))
}
