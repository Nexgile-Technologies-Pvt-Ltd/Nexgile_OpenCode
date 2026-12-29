/**
 * A part of the page as large as the screen (KNW-5). The browser does it where it can; where it cannot, as on an iPhone, the part lies over
 * the page as large as the window (`popover`, so that nothing of the page lies over it). The element stays where it is in the page, because
 * a frame in it would begin anew if it were moved.
 */
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { takeFocus } from './take-focus'

export function useFullScreen(ref: RefObject<HTMLElement | null>): { isFull: boolean; enter(from?: Element | null): void; leave(): void } {
  const [isFull, setFull] = useState(false)
  const from = useRef<Element | null>(null)
  const enter = useCallback((opener: Element | null = null) => {
    const element = ref.current
    if (!element) return
    from.current = opener ?? document.activeElement
    const lay = () => {
      element.setAttribute('popover', 'manual')
      element.showPopover?.()
      setFull(true)
    }
    if (typeof element.requestFullscreen !== 'function') return lay()
    element.requestFullscreen({ navigationUI: 'hide' }).then(() => setFull(true), lay)
  }, [ref])
  const leave = useCallback(() => {
    const element = ref.current
    const opener = from.current
    from.current = null
    const back = () => {
      if (opener instanceof HTMLElement && opener.isConnected) takeFocus(opener, { preventScroll: true })
    }
    element?.removeAttribute('popover')
    setFull(false)
    // until the screen is given back, nothing outside of the element can have the focus
    if (document.fullscreenElement === element && element) void document.exitFullscreen().then(back, back)
    else back()
  }, [ref])
  useEffect(() => {
    // Escape and the browser's own button
    const onChange = () => {
      if (document.fullscreenElement === null && isFull && !ref.current?.hasAttribute('popover')) leave()
    }
    document.addEventListener('fullscreenchange', onChange)
    return () => document.removeEventListener('fullscreenchange', onChange)
  }, [isFull, leave, ref])
  // its own button has the focus: the rest of the page cannot be seen
  useEffect(() => {
    if (isFull) ref.current?.querySelector<HTMLElement>('[data-drawing-leave-full]')?.focus()
  }, [isFull, ref])
  return { isFull, enter, leave }
}
