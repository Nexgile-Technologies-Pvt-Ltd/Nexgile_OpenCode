import * as React from 'react'

/** A list this short is drawn whole. */
export const DRAWN_WHOLE = 120
/** So many rows stand above and below the window, for a quick scroll and for the Tab key. */
const BEYOND = 20
/** The rows change in steps, not with each pixel. */
const STEP = 10

/** Which rows of a list stand in the window or near it: `top` is where the list begins, seen from the top of the window. */
export function rowsInView(count: number, top: number, rowHeight: number, windowHeight: number): { from: number; to: number } {
  if (count <= DRAWN_WHOLE) return { from: 0, to: count }
  const first = Math.floor(-top / rowHeight) - BEYOND
  const last = Math.ceil((windowHeight - top) / rowHeight) + BEYOND
  // A list that is scrolled out of the window keeps its rows at that end
  const from = Math.min(Math.max(0, Math.floor(first / STEP) * STEP), count - BEYOND)
  return { from, to: Math.min(count, Math.max(from + BEYOND, Math.ceil(last / STEP) * STEP)) }
}

/**
 * For a list of rows of one height that can hold thousands: only the rows in the window and some beyond it are drawn, and the list keeps the height
 * of all of them. Five thousand changed files were 150,000 elements, which took half of the page's time and ten seconds to take away.
 *
 * The list takes `ref` and `style`, and draws the rows `from` to `to`. Its rows have to be its only children.
 */
export function useRowsInView<E extends HTMLElement>(count: number): { ref: React.RefObject<E>; from: number; to: number; style?: React.CSSProperties } {
  const ref = React.useRef<E>(null)
  const isWhole = count <= DRAWN_WHOLE
  const [drawn, setDrawn] = React.useState({ from: 0, to: DRAWN_WHOLE, rowHeight: 28 })

  const measure = React.useCallback(() => {
    const list = ref.current
    const rowHeight = list?.firstElementChild?.getBoundingClientRect().height
    // Hidden, or without a row: nothing to go by
    if (!list || !rowHeight) return
    const next = { ...rowsInView(count, list.getBoundingClientRect().top, rowHeight, window.innerHeight), rowHeight }
    setDrawn(now => (now.from === next.from && now.to === next.to && now.rowHeight === next.rowHeight ? now : next))
  }, [count])

  // After each change of the page's part that holds the list: what stands above it may have become longer
  React.useLayoutEffect(() => {
    if (!isWhole) measure()
  })
  React.useEffect(() => {
    if (isWhole) return
    // Whatever scrolls around the list: the event does not bubble, so it is caught on its way down
    const on = { capture: true, passive: true }
    window.addEventListener('scroll', measure, on)
    window.addEventListener('resize', measure)
    return () => {
      window.removeEventListener('scroll', measure, on)
      window.removeEventListener('resize', measure)
    }
  }, [isWhole, measure])

  if (isWhole) return { ref, from: 0, to: count }
  const from = Math.min(drawn.from, count - BEYOND)
  const to = Math.min(count, Math.max(drawn.to, from + BEYOND))
  return { ref, from, to, style: { paddingTop: from * drawn.rowHeight, paddingBottom: (count - to) * drawn.rowHeight } }
}
