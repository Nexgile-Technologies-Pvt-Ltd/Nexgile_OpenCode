/**
 * Focus moves to the page's heading when a shell page shows (WEB-01 accessibility), unless the person is already typing
 * in a field: a heading drawn once the page's data has arrived must not take the cursor out of, say, the Specs search
 * box that Ctrl+Shift+F put it in meanwhile (SPC-14).
 */
import { useCallback, useEffect, useRef } from 'react'

/** Input types that are not typed in (a person who clicked one has not started typing). */
const NOT_TYPED = new Set(['button', 'checkbox', 'color', 'file', 'image', 'radio', 'range', 'reset', 'submit'])

/** Whether somebody types in it. */
export function typingIn(element: Element | null): boolean {
  if (!element || typeof HTMLElement === 'undefined' || !(element instanceof HTMLElement)) return false
  if (element instanceof HTMLInputElement) return !NOT_TYPED.has(element.type)
  return element instanceof HTMLTextAreaElement || element.isContentEditable
}

export function usePageHeadingFocus<T extends HTMLElement = HTMLHeadingElement>() {
  const ref = useRef<T>(null)
  useEffect(() => {
    if (typeof document !== 'undefined' && typingIn(document.activeElement)) return
    ref.current?.focus({ preventScroll: true })
  }, [])
  return ref
}

/**
 * The same for a heading that is drawn later than the page, such as one in the bar of a frame that is drawn first: it takes the
 * focus when it comes, once. A bar that is drawn anew later, on a narrower window, leaves the focus where the person is.
 */
export function useLateHeadingFocus(): (heading: HTMLElement | null) => void {
  const hasCome = useRef(false)
  return useCallback((heading) => {
    if (!heading || hasCome.current) return
    hasCome.current = true
    if (!typingIn(document.activeElement)) heading.focus({ preventScroll: true })
  }, [])
}
