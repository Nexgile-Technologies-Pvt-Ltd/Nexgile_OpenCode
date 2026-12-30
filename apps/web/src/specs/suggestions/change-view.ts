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

interface Way {
  change: Element
  /** The suggestion, which stays the same when the editor draws the change again. */
  id: string | null
  scroller: Element
  by: number
}

/** The change over `card`, what scrolls around them, and how far; null when there is no such change (any more). */
function wayTo(card: HTMLElement, bar: HTMLElement | null): Way | null {
  const content = card.closest('[data-spec-editor-content]') ?? card.parentElement
  const change = content?.querySelector('.spec-change-framed') ?? content?.querySelector('[data-review-current]')
  if (!change || !card.isConnected) return null
  const scroller = scrollerOf(card)
  const isPage = scroller === document.scrollingElement
  const box = isPage ? { top: 0, bottom: window.innerHeight } : scroller.getBoundingClientRect()
  const barTop = bar && !bar.contains(scroller) ? bar.getBoundingClientRect().top : box.bottom
  const isBarOver = barTop > box.top && barTop < box.bottom
  const id = content?.querySelector('[data-review-current]')?.getAttribute('data-review-current') ?? null
  return { change, id, scroller, by: scrollFor({ from: change.getBoundingClientRect().top, to: card.getBoundingClientRect().bottom }, { top: box.top, bottom: isBarOver ? barTop : box.bottom }) }
}

/** So long the text stands still before it has arrived, and so long it is watched at most. */
const STILL_MS = 150
const WATCHED_MS = 2_000
/** What somebody does who goes on by themselves: the text is theirs then. */
const GOES_ON = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const

/** Ends the watch over the slide before. */
let endWatch: (() => void) | null = null

/**
 * Looks once more when the text stands still, and goes to the change at once if it is not in view. A slide can end on its way: in Safari
 * the editor puts the text back where it was when something above it changes its height, such as the card of the change before
 * (`resetScrollPos` of prosemirror-view, for browsers without `overflow-anchor`), and that stops it.
 */
function watchArrival(card: HTMLElement, bar: HTMLElement | null, id: string | null): void {
  endWatch?.()
  const scroller = scrollerOf(card)
  const began = performance.now()
  let [top, since, frame] = [scroller.scrollTop, began, 0]
  const end = () => {
    endWatch = null
    cancelAnimationFrame(frame)
    for (const act of GOES_ON) document.removeEventListener(act, end, true)
  }
  const look = (now: number) => {
    frame = requestAnimationFrame(look)
    if (scroller.scrollTop !== top) [top, since] = [scroller.scrollTop, now]
    if (now - since < STILL_MS && now - began < WATCHED_MS) return
    end()
    const way = wayTo(card, bar)
    if (way && way.by !== 0 && (id === null || way.id === id)) scroller.scrollTo({ top: scroller.scrollTop + way.by, behavior: 'instant' })
  }
  endWatch = end
  frame = requestAnimationFrame(look)
  for (const act of GOES_ON) document.addEventListener(act, end, { capture: true, passive: true })
}

/** `card`: the element under the change; `bar`: the review bar, which lies over the text on a page without a frame. */
export function bringIntoView(card: HTMLElement, bar: HTMLElement | null): void {
  const way = wayTo(card, bar)
  watchArrival(card, bar, way?.id ?? null)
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
