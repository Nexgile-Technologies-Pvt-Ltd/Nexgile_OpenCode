/** Whether the person wants less motion, and what that means for a place that is scrolled to. Without a library, for every app. */

/** The user's Motion setting, as the CSS tokens see it (tokens.css reduced-motion block). */
export function prefersReducedMotion(): boolean {
  if (typeof document === 'undefined') return true
  const pref = document.documentElement.dataset.motion
  if (pref === 'reduced') return true
  if (pref === 'full') return false
  return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
}

/**
 * The `behavior` of a scroll that shows where a place is: it slides there, and with less motion it is there at once. The browser slides
 * with `smooth` whatever the person asked the system for, so nobody writes that word themselves (reduced.test.ts).
 */
export const slideThere = (): ScrollBehavior => (prefersReducedMotion() ? 'instant' : 'smooth')
