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
  const until = performance.now() + DRAWN_WITHIN_MS
  let frame = 0
  let given: HTMLElement | SVGElement | null = null
  const stop = () => {
    cancelAnimationFrame(frame)
    document.removeEventListener('keydown', stop, true)
    document.removeEventListener('pointerdown', stop, true)
  }
  const look = () => {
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
