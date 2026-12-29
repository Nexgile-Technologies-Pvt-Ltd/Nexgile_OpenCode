/**
 * A long text that is folded to its first lines, with **Read on** under it (WRK-2). What fits is shown whole and has no button. A
 * picture is never cut in two: the fold is above it, or below it when it stands at the beginning. The
 * whole text stands in the page also while it is folded: a search of the browser that finds something in the hidden part unfolds
 * it, and so does whoever reaches a link there with the keyboard. What they see then stays where it is.
 */
import { useEffect, useId, useLayoutEffect, useRef, useState, type FocusEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { SPECS_LINK } from './specs-styles'

const useBeforePaint = typeof window === 'undefined' ? useEffect : useLayoutEffect

/** What scrolls the page around an element. */
function scrollerOf(element: HTMLElement): Element {
  for (let at = element.parentElement; at; at = at.parentElement) {
    if (at.scrollHeight > at.clientHeight && /auto|scroll/.test(getComputedStyle(at).overflowY)) return at
  }
  return document.scrollingElement ?? document.documentElement
}

export function ReadOn({ lines = 12, children }: { lines?: number; children: ReactNode }) {
  const { t } = useTranslation()
  const id = useId()
  const box = useRef<HTMLDivElement>(null)
  /** The pixels that are shown while it is folded; null: it fits. */
  const [room, setRoom] = useState<number | null>(null)
  const [isOpen, setOpen] = useState(false)
  /** How far the browser had scrolled the folded text when it was unfolded. */
  const scrolled = useRef(0)
  useBeforePaint(() => {
    const element = box.current
    if (!element) return
    const measure = () => {
      const line = parseFloat(getComputedStyle(element).lineHeight)
      const top = element.getBoundingClientRect().top - element.scrollTop
      let next = lines * line
      for (const picture of element.querySelectorAll('figure')) {
        const at = picture.getBoundingClientRect()
        if (at.top - top < next && at.bottom - top > next) next = at.top - top >= 3 * line ? at.top - top : at.bottom - top
      }
      // Two more lines are no reason for a button
      setRoom(element.scrollHeight > next * 1.15 ? next : null)
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    // The text can grow while the box stays: a drawing that comes later
    for (const child of element.children) observer.observe(child)
    return () => observer.disconnect()
  }, [lines, children])
  const isLong = room !== null
  const isFolded = isLong && !isOpen
  const unfold = () => {
    scrolled.current = box.current?.scrollTop ?? 0
    setOpen(true)
  }
  useBeforePaint(() => {
    const by = scrolled.current
    scrolled.current = 0
    // Firefox remembers how far a box was scrolled and moves it there again: folded once more, the text begins at its top and stays folded
    if (!isOpen && box.current) box.current.scrollTop = 0
    // The text begins at its top again, so the page goes on by what the text had been moved
    if (isOpen && by > 0 && box.current) scrollerOf(box.current).scrollBy({ top: by, behavior: 'instant' })
  }, [isOpen])
  const onFocus = (event: FocusEvent<HTMLDivElement>) => {
    const at = box.current
    // The browser may have scrolled the hidden part into view already
    if (isFolded && at && event.target.getBoundingClientRect().bottom - at.getBoundingClientRect().top + at.scrollTop > at.clientHeight) unfold()
  }
  // A folded text has no scroll bar: it moves only when the browser shows what it found or what has the focus
  const onScroll = () => {
    if (isFolded && box.current && box.current.scrollTop > 0) unfold()
  }
  return (
    <div className="flex min-w-0 flex-col items-start gap-1" data-read-on={isLong ? (isOpen ? 'open' : 'folded') : 'whole'}>
      <div ref={box} id={id} onFocus={onFocus} onScroll={onScroll} className={`w-full min-w-0 text-label-sm ${isFolded ? 'overflow-hidden' : ''}`} style={isFolded ? { maxHeight: room, maskImage: 'linear-gradient(to bottom, black calc(100% - 2lh), transparent)' } : undefined}>
        {children}
      </div>
      {isLong && (
        <button type="button" onClick={() => setOpen(!isOpen)} aria-expanded={isOpen} aria-controls={id} className={`text-label-sm text-accent ${SPECS_LINK}`} data-read-on-toggle="">
          {t(isOpen ? 'specs.readOn.less' : 'specs.readOn.more')}
        </button>
      )}
    </div>
  )
}
