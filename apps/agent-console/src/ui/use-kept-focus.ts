/**
 * Whoever presses a button with the keyboard keeps their place. A button that cannot be pressed while its request is on its way loses the focus, and
 * gets it back as soon as it can be pressed again. When it goes away, because it was done, the heading of the part in which it stood gets the
 * focus. Nothing happens when the focus has gone somewhere else meanwhile. A field for a file, which is sent as soon as it is chosen, is such a button too.
 */
import { useLayoutEffect, useRef, type RefObject } from 'react'

const isNowhere = (): boolean => document.activeElement === null || document.activeElement === document.body
const HEADINGS = 'h1, h2, h3, h4'

export function useKeptFocus<Pressed extends HTMLElement>(disabled: boolean): RefObject<Pressed> {
  const button = useRef<Pressed>(null)
  const had = useRef(false)
  // with the change of the page and before it is drawn: afterwards the browser has taken the focus away
  useLayoutEffect(() => {
    if (disabled) {
      had.current = document.activeElement === button.current
      return
    }
    if (!had.current) return
    had.current = false
    // the question to sign in again came meanwhile. When it goes, it gives the focus to nothing, but the browser says so only with its next frame
    const above = document.activeElement?.closest('dialog')
    const back = (): void => {
      if (isNowhere() || above?.contains(document.activeElement)) button.current?.focus()
    }
    if (above && !above.contains(button.current)) above.addEventListener('close', back, { once: true })
    else back()
  }, [disabled])
  useLayoutEffect(() => {
    const own = button.current
    return () => {
      if (own === null || !(had.current || document.activeElement === own)) return
      const around: Element[] = []
      for (let one = own.parentElement; one !== null; one = one.parentElement) around.push(one)
      setTimeout(() => {
        if (!isNowhere()) return
        const part = around.find((one) => one.isConnected && one.matches('section, [role=region], dialog, main'))
        const heading = (part ?? document.querySelector('main'))?.querySelector<HTMLElement>(HEADINGS)
        if (!heading) return
        if (!heading.hasAttribute('tabindex')) heading.tabIndex = -1
        // it was near the button, or else nobody has to see how the page moves
        heading.focus({ preventScroll: true })
      })
    }
  }, [])
  return button
}
