/**
 * Whoever presses a button with the keyboard keeps their place. A button that cannot be pressed while its request is on its way loses the focus, and
 * gets it back as soon as it can be pressed again. When it goes away, because it was done, the heading of the part in which it stood gets the
 * focus. That part can go too, a moment later, such as a question that was answered: then the part around it does the same. Nothing happens when the focus has gone
 * somewhere else meanwhile. A field for a file, which is sent as soon as it is chosen, is such a button too.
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
      had.current ||= document.activeElement === button.current
      return
    }
    if (!had.current) return
    had.current = false
    // The question to sign in again came meanwhile. Nothing behind it takes the focus, so the button waits until it is gone. Then the focus goes to nothing, but the
    // browser says so only with its next frame
    const above = [...document.querySelectorAll('dialog')].filter((one) => !one.contains(button.current))
    const back = (): void => {
      if (!isNowhere() && !above.some((one) => one.contains(document.activeElement))) return
      button.current?.focus()
      if (document.activeElement === button.current) return
      for (const one of above) if (one.open) one.addEventListener('close', back, { once: true })
    }
    back()
  }, [disabled])
  useLayoutEffect(() => {
    const own = button.current
    // Chrome until 125 and a while after it takes the focus away in the moment of the lock, so before the effect above
    const onBlur = (): void => {
      if (own?.matches(':disabled')) had.current = true
    }
    own?.addEventListener('blur', onBlur)
    return () => {
      own?.removeEventListener('blur', onBlur)
      if (own === null || !(had.current || document.activeElement === own)) return
      const around: Element[] = []
      for (let one = own.parentElement; one !== null; one = one.parentElement) around.push(one)
      const toHeading = (): void => {
        if (!isNowhere()) return
        const part = around.find((one) => one.isConnected && one.matches('section, [role=region], dialog, main'))
        const heading = (part ?? document.querySelector('main'))?.querySelector<HTMLElement>(HEADINGS)
        if (!heading) return
        if (!heading.hasAttribute('tabindex')) heading.tabIndex = -1
        // it was near the button, or else nobody has to see how the page moves
        heading.focus({ preventScroll: true })
        // the browser tells nobody that what had the focus is gone
        const goes = new MutationObserver(() => {
          if (document.activeElement === heading) return
          goes.disconnect()
          if (!heading.isConnected) toHeading()
        })
        goes.observe(document.body, { childList: true, subtree: true })
      }
      setTimeout(toHeading)
    }
  }, [])
  return button
}
