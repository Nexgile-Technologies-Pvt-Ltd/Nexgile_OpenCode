/**
 * The pages of a PDF under each other. A drawn page is a picture of several megabytes with its text over it, so a manual
 * of a thousand pages drawn at once takes gigabytes and stops the tab. A long document therefore has a place of the
 * right size for every page, and draws only those on the screen and a screen's height above and below it.
 */
import * as React from 'react'
import { usePageSearch } from '../../lib/page-search'

export interface PdfPageSize {
  width: number
  height: number
}

/** Up to here all pages are drawn. Of more, those near the screen are, and the words of the others when somebody searches with the browser. */
export const DRAWN_AT_ONCE = 25
/** What is drawn before the screen has been measured */
const FIRST_PAGES = 3
/** A4 at 72 dpi, until the first page said its size */
const UNKNOWN_SIZE: PdfPageSize = { width: 595, height: 842 }

/** The drawn pages after the browser said which places came near the screen and which went away. Exported for tests. */
export function drawnPages(known: ReadonlySet<number>, seen: ReadonlyArray<{ page: number; near: boolean }>): ReadonlySet<number> {
  const next = new Set(known)
  for (const { page, near } of seen) {
    if (near) next.add(page)
    else next.delete(page)
  }
  return next.size === known.size && [...next].every(page => known.has(page)) ? known : next
}

/** The element that scrolls `el`: the observer's margin counts from its edges only. Null: the page itself. */
function scrollerOf(el: HTMLElement): HTMLElement | null {
  for (let parent = el.parentElement; parent; parent = parent.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(parent).overflowY) && parent.scrollHeight > parent.clientHeight) return parent
  }
  return null
}

export interface PdfPagesProps {
  count: number
  /** The first page's size, which stands for the others until they are drawn */
  size?: PdfPageSize | null
  /**
   * Draws one page; `onSize` hears its own size, so its place keeps it when the page goes away. `isText`: only its words, which cannot be seen: the
   * browser's own search finds them there, and the picture of the page comes as soon as the search has scrolled to it
   */
  renderPage(page: number, onSize: (size: PdfPageSize) => void, isText: boolean): React.ReactNode
}

export function PdfPages({ count, size, renderPage }: PdfPagesProps) {
  const box = React.useRef<HTMLDivElement>(null)
  const isLong = count > DRAWN_AT_ONCE
  const [drawn, setDrawn] = React.useState<ReadonlySet<number>>(() => new Set(Array.from({ length: FIRST_PAGES }, (_, i) => i + 1)))
  const isSearched = usePageSearch(isLong)
  const [sizes, setSizes] = React.useState<ReadonlyMap<number, PdfPageSize>>(() => new Map())

  React.useEffect(() => {
    const el = box.current
    if (!el || !isLong) return
    const observer = new IntersectionObserver(
      entries => setDrawn(known => drawnPages(known, entries.map(entry => ({ page: Number((entry.target as HTMLElement).dataset.pdfPage), near: entry.isIntersecting })))),
      { root: scrollerOf(el), rootMargin: '100% 0px' },
    )
    for (const place of Array.from(el.children)) observer.observe(place)
    return () => observer.disconnect()
  }, [count, isLong])

  return (
    <div ref={box} data-pdf-pages={count}>
      {Array.from({ length: count }, (_, i) => i + 1).map(page => {
        const { width, height } = sizes.get(page) ?? size ?? UNKNOWN_SIZE
        return (
          <div key={page} data-pdf-page={page} className="mx-auto" style={isLong ? { minWidth: width, minHeight: height } : undefined}>
            {(!isLong || isSearched || drawn.has(page)) && renderPage(page, own => setSizes(known => {
              const before = known.get(page)
              return before?.width === own.width && before.height === own.height ? known : new Map(known).set(page, own)
            }), isLong && !drawn.has(page))}
          </div>
        )
      })}
    </div>
  )
}
