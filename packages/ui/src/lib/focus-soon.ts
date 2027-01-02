/**
 * The focus after an answer of the server. React draws what an answer changed in a task of its own, so on a busy
 * computer the next frame comes before the drawing: the button is still locked, or what should get the focus is not
 * there yet. A focus that is moved in that frame is lost, and whoever works with the keyboard or a screen reader starts
 * at the top of the page again. (After a press or a key React draws at once; one frame is enough there.)
 */

/** How long the page may take to show it. */
const DRAWN_WITHIN_MS = 5_000

/** What has the focus only because what had it is gone (`keepFocusIn`). */
let standIn: HTMLElement | null = null
export const standInFor = (instead: HTMLElement | null): HTMLElement | null => (standIn = instead)

/** What is locked and still has the focus, because a browser would give it to nothing else (`Button` in the web app's page-parts). */
let locked: Element | null = null
export function keepOnLocked(element: Element): () => void {
  locked = element
  return () => {
    if (locked === element) locked = null
  }
}

/** Nothing has the focus: what had it is gone, or was locked. */
export const isFocusLost = (): boolean => {
  const { activeElement } = document
  return activeElement === null || activeElement === document.body || activeElement === standIn || activeElement === locked
}

/** What got the focus back by itself (`installFocusAfterLock`), until something else has it. */
let givenBack: HTMLElement | null = null

/** The person is somewhere else by now: an answer of the server does not take the focus from there. */
export const hasGoneOn = (): boolean => !isFocusLost() && document.activeElement !== givenBack

/**
 * Gives the focus to what `find` names, as soon as that is there and takes it. It gives up when the person goes on
 * (a key, a press) or when something else moved the focus. What got the focus may still belong to the old drawing, such
 * as the button of a row that the answer takes away: when it is gone a moment later, `find` is asked once more.
 */
export function focusSoon(find: () => HTMLElement | SVGElement | null | undefined, options?: FocusOptions): void {
  const had = document.activeElement
  if (isKey) typedIn = null
  const until = performance.now() + DRAWN_WITHIN_MS
  let frame = 0
  let given: HTMLElement | SVGElement | null = null
  const stop = () => {
    cancelAnimationFrame(frame)
    document.removeEventListener('keydown', stop, true)
    document.removeEventListener('pointerdown', stop, true)
  }
  const look = () => {
    if (isTypingOn()) return stop()
    if (hasGoneOn() && document.activeElement !== had && document.activeElement !== given) return stop()
    if (!given?.isConnected) {
      const target = find()
      target?.focus(options)
      given = target && document.activeElement === target ? target : null
    }
    if (performance.now() > until) return stop()
    frame = requestAnimationFrame(look)
  }
  document.addEventListener('keydown', stop, true)
  document.addEventListener('pointerdown', stop, true)
  frame = requestAnimationFrame(look)
}

/**
 * A button is locked while its press is answered, and a browser takes the focus from what is locked. Here it gets the
 * focus back as soon as it can be pressed again, unless something else has it by then or the person pressed elsewhere.
 * The same holds for a field, and for what a locked `fieldset` holds. Returns its removal.
 */
export function installFocusAfterLock(): () => void {
  let last: HTMLElement | null = null
  const observer = new MutationObserver(() => {
    if (!last?.isConnected || last.matches(':disabled') || !isFocusLost()) return
    givenBack = last
    last.focus({ preventScroll: true })
  })
  const forget = () => {
    observer.disconnect()
    last = null
  }
  const onFocus = ({ target }: FocusEvent) => {
    if (target !== givenBack) givenBack = null
    if (target === last) return
    forget()
    if (!(target instanceof HTMLElement) || !('disabled' in target)) return
    last = target
    for (let lock: Element | null = target; lock; lock = lock.parentElement?.closest('fieldset') ?? null) observer.observe(lock, { attributeFilter: ['disabled'] })
  }
  const onPress = ({ target }: PointerEvent) => {
    if (last && !(target instanceof Node && last.contains(target))) forget()
  }
  document.addEventListener('focusin', onFocus, true)
  document.addEventListener('pointerdown', onPress, true)
  return () => {
    forget()
    document.removeEventListener('focusin', onFocus, true)
    document.removeEventListener('pointerdown', onPress, true)
  }
}

const TEXT_FIELD = 'textarea, input:not([type="checkbox"], [type="radio"], [type="range"], [type="color"], [type="file"], [type="button"], [type="submit"], [type="reset"]), [contenteditable]:not([contenteditable="false"])'
/** What opens over the page and takes the focus on purpose. */
const OPENED = 'dialog, [popover], [role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]'

/** The field in which the person typed since their last press. */
let typedIn: HTMLElement | null = null
/** Just now: what moves the focus does so because of this key, such as to the next box of a code. */
let isKey = false
const isTypingOn = (): boolean => typedIn !== null && typedIn === document.activeElement && !isKey

/** Safari before 17.4 does not know `checkVisibility`. */
const isSeen = (field: HTMLElement): boolean => field.checkVisibility?.({ visibilityProperty: true }) ?? field.getClientRects().length > 0

/** Their next letters would go to `target`, where nobody reads them. Not from a field that is locked or hidden by now, nor when a dialog, a menu or a list opens. */
function wouldTakeLetters(target: HTMLElement): boolean {
  if (!typedIn || !isTypingOn() || typedIn.contains(target)) return false
  const opened = target.closest(OPENED)
  return (!opened || opened.contains(typedIn)) && !typedIn.matches(':disabled') && !typedIn.closest('[inert]') && isSeen(typedIn)
}

/**
 * Somebody presses Save and types on in the next field. When the answer comes, a page gives the focus to its outcome, as it has to for whoever
 * waits there with the keyboard. With this, `focus()` does nothing then: the focus stays in the field in which the person typed since their last
 * press. Only the page's own `focus()`: a screen reader or another tool that moves the focus does so for the person. Returns its removal.
 */
export function installFocusWhileTyping(): () => void {
  const { focus } = HTMLElement.prototype
  // Over as soon as the key is dealt with and drawn. A timer waits longer, and an answer may come before it
  const { port1, port2 } = new MessageChannel()
  port1.onmessage = () => { isKey = false }
  const now = () => {
    isKey = true
    port2.postMessage(null)
  }
  const onInput = ({ target, isTrusted }: Event) => {
    const field = target instanceof Element ? target.closest<HTMLElement>(TEXT_FIELD) : null
    if (!isTrusted || !field) return
    typedIn = field
    now()
  }
  const forget = () => { typedIn = null }
  const onKey = (event: KeyboardEvent) => {
    const isShortcut = (event.ctrlKey || event.metaKey || event.altKey) && !event.getModifierState('AltGraph')
    const isInText = /^(Shift|Home|End|Arrow(Left|Right))$/.test(event.key) || (/^Arrow/.test(event.key) && !typedIn?.matches('input'))
    // Enter, Escape, Tab, an arrow from a search to what it found. What one of them writes or deletes comes as an input afterwards
    if (isShortcut || (event.key.length > 1 && !isInText)) forget()
    now()
  }
  HTMLElement.prototype.focus = function (this: HTMLElement, options?: FocusOptions) {
    if (!wouldTakeLetters(this)) focus.call(this, options)
  }
  // at the window, before whoever keeps a key for itself: the bar under a dictated field takes Tab that way
  window.addEventListener('input', onInput, true)
  window.addEventListener('keydown', onKey, true)
  window.addEventListener('pointerdown', forget, true)
  // a screen reader presses without a pointer
  window.addEventListener('click', forget, true)
  return () => {
    forget()
    port1.close()
    HTMLElement.prototype.focus = focus
    window.removeEventListener('input', onInput, true)
    window.removeEventListener('keydown', onKey, true)
    window.removeEventListener('pointerdown', forget, true)
    window.removeEventListener('click', forget, true)
  }
}
