/**
 * Focus moves to the page's heading when a shell page shows (WEB-01 accessibility), unless the person is already typing
 * in a field: a heading drawn once the page's data has arrived must not take the cursor out of, say, the Specs search
 * box that Ctrl+Shift+F put it in meanwhile (SPC-14). Nor out of what somebody opened meanwhile, over the page or beside it: a menu
 * closes when the focus leaves it, and the agent's drawer waits there for its question box (SHL-6). Nor from the agent's button, which
 * has the focus back when the agent was opened and closed again meanwhile.
 */
import { useCallback, useEffect, useRef } from 'react'
import { standInFor } from '@nexgile/ui/focus-soon'
import { STAND_IN } from '@nexgile/ui/focus-when-gone'
import { currentPath, onEveryMove } from './router'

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
/** Its button leads to no other page: whoever stands on it since this page was asked for has closed the agent here. */
const AGENT_BUTTON = '[data-agent-drawer-toggle]'
/** EAS-3: the steps through a list (`specs/components/walk`). Whoever presses Next goes on from that button. */
const STEPS = '[data-walk]'
/** The address at which the focus went where it is now: a link of a menu or of the drawer had it before the page that it leads to. */
let focusedAt: string | null = null
if (typeof document !== 'undefined') document.addEventListener?.('focusin', () => { focusedAt = window.location.pathname }, true)

/**
 * Whether the person is busy elsewhere when `heading` comes: the focus is in a field, on the steps through a list, or in something that was opened while the page was on
 * its way and that the heading is no part of.
 */
export function isBusyElsewhere(heading: Element | null): boolean {
  const { activeElement } = document
  if (typingIn(activeElement) || activeElement?.closest?.(STEPS)) return true
  if (focusedAt !== window.location.pathname) return false
  const opened = activeElement?.closest?.(OPENED)
  return opened ? !opened.contains(heading) : activeElement?.matches?.(AGENT_BUTTON) === true
}

/**
 * Whoever wrote in a document has the caret there still when a link or a button leads on. When that page goes, Chromium tells a screen reader
 * that the caret has moved into the next one: Orca takes its heading for read then, and is silent when the focus comes there. So the caret
 * goes with its page. Who is typing keeps it: an address also changes around a field, as of what was just saved for the first time.
 */
export function leaveCaretBehind(): () => void {
  let at = currentPath()
  return onEveryMove(() => {
    if (currentPath() === at) return
    at = currentPath()
    if (!typingIn(document.activeElement)) document.getSelection()?.removeAllRanges()
  })
}

/**
 * The page begins at its heading. On a page that is slow to draw the heading can have the focus already, in place of what went with the view before it
 * (`keepFocusIn`): Tab would go on from there then, and not to "Skip to main content" (`ShellFrame`).
 */
function beginAt(heading: HTMLElement): void {
  if (heading.hasAttribute(STAND_IN)) {
    heading.removeAttribute(STAND_IN)
    standInFor(null)
  }
  heading.focus({ preventScroll: true })
}

export function usePageHeadingFocus<T extends HTMLElement = HTMLHeadingElement>() {
  const ref = useRef<T>(null)
  useEffect(() => {
    if (typeof document !== 'undefined' && isBusyElsewhere(ref.current)) return
    if (ref.current) beginAt(ref.current)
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
    if (!isBusyElsewhere(heading)) beginAt(heading)
  }, [])
}

/**
 * The same for what opens from a list that is gone then, as on a narrow page, and with it the link that had the focus: `opened` names it. Its
 * heading comes with its answer, later than the page. What the page came with leaves the focus at the heading of the page.
 */
export function useOpenedHeadingFocus(opened: string | null, isAlone: boolean): (heading: HTMLElement | null) => void {
  const given = useRef(opened)
  useEffect(() => { if (opened === null) given.current = null }, [opened])
  return useCallback((heading) => {
    if (!heading || !isAlone || given.current === opened) return
    given.current = opened
    if (!isBusyElsewhere(heading)) heading.focus()
  }, [opened, isAlone])
}
