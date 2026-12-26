import { useEffect, type RefObject } from 'react'

/** What a person does to go on: from then on the page stays where they put it. */
const GOES_ON = ['wheel', 'touchmove', 'pointerdown', 'keydown'] as const

/**
 * Keeps what the page just said on the screen while `page` around it grows, until the person goes on. Other browsers hold
 * the place of what is on the screen when something comes in above it (scroll anchoring); Safari does not, and pushes it
 * out of sight. `said` is what was said, null for nothing.
 */
export function useStaysInSight(element: RefObject<HTMLElement | null>, page: RefObject<HTMLElement | null>, said: string | null): void {
  useEffect(() => {
    if (said === null || !page.current || typeof ResizeObserver === 'undefined') return
    const grows = new ResizeObserver(() => element.current?.scrollIntoView({ block: 'nearest' }))
    const stop = () => {
      grows.disconnect()
      for (const event of GOES_ON) window.removeEventListener(event, stop, true)
    }
    grows.observe(page.current)
    for (const event of GOES_ON) window.addEventListener(event, stop, { capture: true, passive: true })
    return stop
  }, [element, page, said])
}
