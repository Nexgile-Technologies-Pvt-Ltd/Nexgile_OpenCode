/**
 * LIV-5: brings the change that is decided into view together with its card, and nothing over it: the text scrolls only when a part of
 * them is out of sight, and then to the middle. One that is higher than the view begins at its top.
 */
import { slideThere } from '@nexgile/ui/reduced-motion'

/** So much stays free above and below, where there is room for it, so that what stands around the change can be read too. */
const AROUND_PX = 40
/** The frame around the change, outside of what is measured. */
const FRAME_PX = 8

/** How far to scroll so that `from`–`to` can be seen between `top` and `bottom`; 0 when it can already. */
export function scrollFor(at: { from: number; to: number }, view: { top: number; bottom: number }): number {
  const room = view.bottom - view.top
  const height = at.to - at.from
  const around = Math.min(AROUND_PX, (room - height) / 2)
  if (around < FRAME_PX) return at.from - view.top - FRAME_PX
  if (at.from >= view.top + around - 1 && at.to <= view.bottom - around + 1) return 0
  return at.from + height / 2 - (view.top + room / 2)
}

/** What scrolls around an element: the text of a `DocumentFrame`, or the page. */
function scrollerOf(element: Element): Element {
  for (let at = element.parentElement; at; at = at.parentElement) {
    const { overflowY } = getComputedStyle(at)
    if ((overflowY === 'auto' || overflowY === 'scroll') && at.scrollHeight > at.clientHeight) return at
  }
  return document.scrollingElement ?? document.documentElement
}

/** The change over `card`, what scrolls around them, and how far; null when there is no such change (any more). */
function wayTo(card: HTMLElement, bar: HTMLElement | null): { change: Element; scroller: Element; by: number } | null {
  const content = card.closest('[data-spec-editor-content]') ?? card.parentElement
  const change = content?.querySelector('.spec-change-framed') ?? content?.querySelector('[data-review-current]')
  if (!change || !card.isConnected) return null
  const scroller = scrollerOf(card)
  const isPage = scroller === document.scrollingElement
  const box = isPage ? { top: 0, bottom: window.innerHeight } : scroller.getBoundingClientRect()
  const barTop = bar && !bar.contains(scroller) ? bar.getBoundingClientRect().top : box.bottom
  const isBarOver = barTop > box.top && barTop < box.bottom
  return { change, scroller, by: scrollFor({ from: change.getBoundingClientRect().top, to: card.getBoundingClientRect().bottom }, { top: box.top, bottom: isBarOver ? barTop : box.bottom }) }
}

/** `card`: the element under the change; `bar`: the review bar, which lies over the text on a page without a frame. */
export function bringIntoView(card: HTMLElement, bar: HTMLElement | null): void {
  const way = wayTo(card, bar)
  if (!way) return
  const { change, scroller, by } = way
  if (by !== 0) return scroller.scrollTo({ top: scroller.scrollTop + by, behavior: slideThere() })
  // In view already: the page may still slide to the change before this one, and would take this one out again
  scroller.scrollTo({ top: scroller.scrollTop, behavior: 'instant' })
  // The browser slides ahead of what the page can read, by a frame or two: only then it is known where the text stopped
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const now = wayTo(card, bar)
    if (now?.change === change && now.by !== 0) scroller.scrollTo({ top: scroller.scrollTop + now.by, behavior: slideThere() })
  }))
}
