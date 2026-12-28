/**
 * HLP-1: **Go on** leads to a control on another page. That page is loaded first, gives the focus to its heading, and may draw the control
 * later still, so the control is looked for until it is there. On a document's page it can stand in a tab of the panel that is not open, or
 * in the folded panel: then that tab is asked for, once. On a phone the tree can lie over it: then the tree goes. The person who presses a
 * key or the mouse meanwhile is left alone.
 */
import { currentPath, normalisePath } from '../../shell/router'
import { showTabOf, uncoverText } from '../editor/document-frame'

const WITHIN_MS = 15_000
const LOOK_EVERY_MS = 100
/** It keeps the focus for so long, against a heading that takes it late. */
const STAYS_MS = 500
/** The line around it stays until the person goes on, or for so long. */
const MARKED_MS = 6_000

const canTakeFocus = (element: HTMLElement) => element.getClientRects().length > 0 && !element.matches(':disabled')

export function focusControl(selectors: readonly string[], href: string): void {
  const path = normalisePath(href.replace(/[?#].*/, ''))
  const until = performance.now() + WITHIN_MS
  let since: number | null = null
  let marked: HTMLElement | null = null
  let isTabAsked = false
  const unmark = () => marked?.removeAttribute('data-led-here')
  const stop = () => {
    clearInterval(timer)
    document.removeEventListener('keydown', stop, true)
    document.removeEventListener('pointerdown', stop, true)
  }
  const look = () => {
    const at = performance.now()
    if (at > until || (since !== null && at - since > STAYS_MS)) return stop()
    if (currentPath() !== path) return
    const control = selectors.map((one) => [...document.querySelectorAll<HTMLElement>(one)].find(canTakeFocus)).find((one) => one !== undefined)
    const behind = control || isTabAsked ? null : document.querySelector(selectors.map((one) => `[data-frame-page] ${one}`).join(', '))
    if (behind) isTabAsked = showTabOf(behind)
    if (!control || (control === marked && document.activeElement === control)) return
    if (control.closest('[inert]')) uncoverText()
    // The page may have given it the focus itself
    if (document.activeElement !== control) control.focus({ preventScroll: true })
    control.scrollIntoView({ block: 'center' })
    if (document.activeElement !== control) return
    since ??= at
    unmark()
    marked = control
    control.setAttribute('data-led-here', '')
    control.addEventListener('blur', unmark, { once: true })
    setTimeout(unmark, MARKED_MS)
  }
  const timer = setInterval(look, LOOK_EVERY_MS)
  // the press that began it is over by the next task
  setTimeout(() => {
    document.addEventListener('keydown', stop, true)
    document.addEventListener('pointerdown', stop, true)
  })
}
