import { useCallback, useRef } from 'react'

const isSticky = (box: Element | null): boolean => box !== null && getComputedStyle(box).position === 'sticky'

/**
 * For the `ref` of a bar that stays in the window while the page is scrolled. The browser knows nothing of it when it brings what the keyboard comes to into
 * sight, so the page says how high the bar is, and style.css keeps that much room. The bar has `data-kept-bar`, and
 * `data-kept-bar="top"` where it stays at the top: nothing moves while somebody writes in it. It stays itself, or the box around it does.
 */
export function useKeptBar(): (bar: HTMLElement | null) => void {
  const stop = useRef<(() => void) | null>(null)
  return useCallback((bar) => {
    stop.current?.()
    stop.current = null
    if (bar === null) return
    const page = document.documentElement
    const tell = (): void => {
      if (isSticky(bar) || isSticky(bar.parentElement)) page.style.setProperty('--kept-bar', `${bar.offsetHeight + 16}px`)
      else page.style.removeProperty('--kept-bar')
    }
    const seen = new ResizeObserver(tell)
    seen.observe(bar)
    page.setAttribute('data-has-kept-bar', bar.dataset.keptBar === 'top' ? 'top' : 'bottom')
    stop.current = () => {
      seen.disconnect()
      page.removeAttribute('data-has-kept-bar')
      page.style.removeProperty('--kept-bar')
    }
  }, [])
}
