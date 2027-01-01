/**
 * A bar that stays in the window lies over what stands there. What the keyboard comes to has to be scrolled beside it, and the
 * browser knows nothing of the bar. So the box that scrolls says how high the bar is, and `kept-bar.css` keeps that much room.
 */
import { useCallback, useRef } from 'react'
import './kept-bar.css'

/** The box that scrolls around it, or the page itself. */
function scrollerOf(bar: HTMLElement): HTMLElement {
  for (let up = bar.parentElement; up && !up.matches('body'); up = up.parentElement) if (/auto|scroll/.test(getComputedStyle(up).overflowY)) return up
  return document.documentElement
}

/** For the `ref` of a bar that stays, at least on some screens. The bar has the class `kept-bar`, by which the stylesheet sees that somebody writes in it and nothing moves, and `data-kept-bar`, which is `top` where it stays at the top. `own`: the ref that the page itself keeps. */
export function useKeptBar<Bar extends HTMLElement>(own?: { current: Bar | null }): (bar: Bar | null) => void {
  const stop = useRef<(() => void) | null>(null)
  return useCallback((bar) => {
    stop.current?.()
    stop.current = null
    if (own) own.current = bar
    if (bar === null || typeof ResizeObserver === 'undefined') return
    const scroller = scrollerOf(bar)
    const tell = () => {
      if (getComputedStyle(bar).position === 'sticky') scroller.style.setProperty('--kept-bar', `${bar.offsetHeight + 16}px`)
      else scroller.style.removeProperty('--kept-bar')
    }
    const watch = new ResizeObserver(tell)
    watch.observe(bar)
    scroller.setAttribute('data-has-kept-bar', bar.dataset.keptBar === 'top' ? 'top' : 'bottom')
    stop.current = () => {
      watch.disconnect()
      scroller.removeAttribute('data-has-kept-bar')
      scroller.style.removeProperty('--kept-bar')
    }
  }, [own])
}
