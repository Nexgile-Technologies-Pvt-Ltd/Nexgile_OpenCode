/**
 * Focus moves to the page's heading when a shell page shows (WEB-01 accessibility), unless the person is already typing
 * in a field: a heading drawn once the page's data has arrived must not take the cursor out of, say, the Specs search
 * box that Ctrl+Shift+F put it in meanwhile (SPC-14). Nor out of what somebody opened meanwhile, over the page or beside it: a menu
 * closes when the focus leaves it, and the agent's drawer waits there for its question box (SHL-6).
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

/** What somebody opens over a page or beside it. */
const OPENED = '[role="menu"], [role="listbox"], [role="dialog"], [role="alertdialog"], dialog[open], [data-agent-drawer]'
/** The address at which the focus went where it is now: a link of a menu or of the drawer had it before the page that it leads to. */
let focusedAt: string | null = null
if (typeof document !== 'undefined') document.addEventListener?.('focusin', () => { focusedAt = window.location.pathname }, true)

/**
 * Whether the person is busy elsewhere when `heading` comes: the focus is in a field, or in something that was opened while the page was on
 * its way and that the heading is no part of.
 */
export function isBusyElsewhere(heading: Element | null): boolean {
  const { activeElement } = document
  if (typingIn(activeElement)) return true
  const opened = activeElement?.closest?.(OPENED)
  return opened != null && !opened.contains(heading) && focusedAt === window.location.pathname
}

export function usePageHeadingFocus<T extends HTMLElement = HTMLHeadingElement>() {
  const ref = useRef<T>(null)
  useEffect(() => {
    if (typeof document !== 'undefined' && isBusyElsewhere(ref.current)) return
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
    if (!isBusyElsewhere(heading)) heading.focus({ preventScroll: true })
  }, [])
}
