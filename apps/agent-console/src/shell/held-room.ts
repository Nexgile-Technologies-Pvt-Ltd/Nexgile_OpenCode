/**
 * Where the bar with the last decisions lies (`HeldBar.tsx`): at the bottom of the window, and above what a page keeps there itself, such as the field of a conversation. Nothing
 * of the page may stay below it for good, and nothing may move below a finger: the page gets room behind its end, and keeps it until the next page comes.
 */
import { type RefObject, useLayoutEffect } from 'react'
import type { Address, Place } from '../state/address.ts'

// only the page itself needs it, as with `--kept-bar` in ui/use-kept-bar.ts
try {
  CSS.registerProperty({ name: '--held-bar', syntax: '<length>', inherits: false, initialValue: '0px' })
} catch {
  // an older browser, or it stands there already
}

/** `place`: the address of the page that is open. */
export function useRoom(box: RefObject<HTMLElement>, address: Pick<Address, 'subscribe'>, place: Place): void {
  useLayoutEffect(() => {
    const [bar, page, main] = [box.current!, document.documentElement, document.querySelector('main')]
    if (main) main.style.paddingBottom = ''
    const own = main ? Number.parseFloat(getComputedStyle(main).paddingBottom) : 0
    let kept: Element | null = null
    const lay = (): void => {
      const now = document.querySelector('[data-kept-bar]:not([data-kept-bar="top"])')
      if (now !== kept) {
        if (kept) seen.unobserve(kept)
        if (now) seen.observe(now)
        kept = now
      }
      const [high, field] = [bar.offsetHeight, kept?.getBoundingClientRect()]
      const isInTheWay = field !== undefined && field.height > 0 && field.top < window.innerHeight && field.bottom > window.innerHeight - high
      bar.style.bottom = isInTheWay ? `${Math.max(window.innerHeight - field.top, 0)}px` : ''
      page.style.setProperty('--held-bar', `${high}px`)
      if (main) main.style.paddingBottom = `${own + high}px`
    }
    const seen = new ResizeObserver(lay)
    seen.observe(bar)
    page.setAttribute('data-has-held-bar', '')
    lay()
    window.addEventListener('scroll', lay, { passive: true })
    window.addEventListener('resize', lay)
    return () => {
      seen.disconnect()
      window.removeEventListener('scroll', lay)
      window.removeEventListener('resize', lay)
      page.removeAttribute('data-has-held-bar')
      page.style.removeProperty('--held-bar')
      const stop = address.subscribe(() => {
        stop()
        // another bar may have come in the meantime, which has measured anew
        if (main && !page.hasAttribute('data-has-held-bar')) main.style.paddingBottom = ''
      })
    }
  }, [place])
}
