/**
 * A long list that draws only the rows in view and stands in a page that scrolls. What scrolls is looked for, and where the list begins
 * in it is measured, while the page stands still: either makes the browser lay out the page at once, and with both for
 * each step of the wheel the scripts had a third more to do, which a slow computer shows.
 *
 *   const page = useListInPage(list, isLong)
 *   const window_ = useVirtualizer({ …, getScrollElement: page.scroller, scrollMargin: page.margin, initialRect: page.atFirst })
 *   page.window.current = window_
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MutableRefObject, type RefObject } from 'react'

const useBeforePaint = typeof window === 'undefined' ? useEffect : useLayoutEffect
const atFirst = () => (typeof window === 'undefined' ? { width: 0, height: 0 } : { width: window.innerWidth, height: window.innerHeight })

/** The nearest element around the list that scrolls. */
function scrollerOf(element: HTMLElement | null): HTMLElement | null {
  for (let box = element?.parentElement; box; box = box.parentElement) if (/auto|scroll/.test(getComputedStyle(box).overflowY)) return box
  return document.scrollingElement as HTMLElement | null
}

export interface ListInPage {
  scroller(): HTMLElement | null
  /** How far below the beginning of what scrolls the list begins. */
  margin: number
  /**
   * How large the view is taken to be before it was measured (BIG-1). With nothing the first moment has no row at all, and a list that
   * just became long while somebody opened a row of it lost the row with the focus.
   */
  atFirst: { width: number; height: number }
  /** The rows in view (`useVirtualizer`), which know whether the page scrolls. */
  window: MutableRefObject<{ isScrolling: boolean } | null>
}

export function useListInPage(list: RefObject<HTMLElement>, isLong: boolean): ListInPage {
  const rows = useRef<{ isScrolling: boolean } | null>(null)
  const found = useRef<HTMLElement | null>(null)
  const [margin, setMargin] = useState(0)
  const [first] = useState(atFirst)
  const scroller = useCallback(() => {
    if (!rows.current?.isScrolling || !found.current?.isConnected) found.current = scrollerOf(list.current)
    return found.current
  }, [list])
  // The list does not begin where its page does, and what stands above it can grow. When the scrolling ends the list is drawn once more
  useBeforePaint(() => {
    if (!isLong || rows.current?.isScrolling) return
    const [element, page] = [list.current, scroller()]
    if (!element || !page) return
    const top = page === document.scrollingElement ? 0 : page.getBoundingClientRect().top
    const next = Math.round(element.getBoundingClientRect().top - top + page.scrollTop)
    if (Math.abs(next - margin) > 1) setMargin(next)
  })
  return { scroller, margin, atFirst: first, window: rows }
}
