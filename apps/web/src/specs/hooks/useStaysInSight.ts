import { useEffect, type RefObject } from 'react'
import { scrollerOf } from '../agent/chat/keep-place'

/** What a person does to go on: from then on the page stays where they put it. */
const GOES_ON = ['wheel', 'touchmove', 'pointerdown', 'keydown'] as const

/** Ends what `observer` watches as soon as the person goes on. Returns what ends it earlier. */
function untilGoneOn(observer: { disconnect(): void }): () => void {
  const stop = () => {
    observer.disconnect()
    for (const event of GOES_ON) window.removeEventListener(event, stop, true)
  }
  for (const event of GOES_ON) window.addEventListener(event, stop, { capture: true, passive: true })
  return stop
}

/**
 * Keeps what the page just said on the screen while `page` around it grows, until the person goes on. Other browsers hold
 * the place of what is on the screen when something comes in above it (scroll anchoring); Safari does not, and pushes it
 * out of sight. `said` is what was said, null for nothing.
 */
export function useStaysInSight(element: RefObject<HTMLElement | null>, page: RefObject<HTMLElement | null>, said: string | null): void {
  useEffect(() => {
    if (said === null || !page.current || typeof ResizeObserver === 'undefined') return
    const grows = new ResizeObserver(() => element.current?.scrollIntoView({ block: 'nearest' }))
    grows.observe(page.current)
    return untilGoneOn(grows)
  }, [element, page, said])
}

/**
 * Brings what a link named into view, and once more each time that a page which still draws itself pushes it out, until the person goes
 * on. A page can also be scrolled without one of the events of `GOES_ON`: by a screen reader, by the voice, or by its bar in Firefox. Then
 * the thing has left the window and still has its place in what scrolls. `find` is constant for each `named`; null for nothing.
 */
export function useLinkedInView(find: (named: string) => Element | null, named: string | null): void {
  useEffect(() => {
    const linked = named === null ? null : find(named)
    if (!linked || typeof IntersectionObserver === 'undefined') return
    const scroller = scrollerOf(linked)
    const placeNow = () => linked.getBoundingClientRect().top - (scroller === document.scrollingElement ? 0 : scroller.getBoundingClientRect().top) + scroller.scrollTop
    let place: number | null = null
    const leaves = new IntersectionObserver((seen) => {
      const now = placeNow()
      const isOut = seen.at(-1)!.intersectionRatio < 1
      if (isOut && place !== null && Math.abs(now - place) < 1) return stop()
      place = now
      if (isOut) linked.scrollIntoView({ block: 'nearest', behavior: 'instant' })
    }, { threshold: [0, 1] })
    leaves.observe(linked)
    const stop = untilGoneOn(leaves)
    return stop
  }, [find, named])
}
