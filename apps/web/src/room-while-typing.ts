/**
 * Room for the text while the keyboard of a phone is open. It takes half of the screen, and the bars at the bottom of a page, which
 * otherwise stand in reach of the thumb, would now stand above it and take a third of what is left. They come back with its closing.
 *
 * No browser says that its keyboard is open. The window is lower than it was at this width, by more than the bars of a browser that come
 * and go, on a device without a mouse, and the focus is in a field of the page: together this is one. `KEYBOARD_CLASS` then stands on
 * `root`, for shell-header.css and document-frame.css. Returns its removal.
 */
export const KEYBOARD_CLASS = 'has-keyboard'
/** Lower than the lowest keyboard of a phone held sideways, higher than the address bar and the buttons of a browser together. */
const KEYBOARD_PX = 130
const NOT_TYPED_IN = new Set(['button', 'checkbox', 'color', 'file', 'hidden', 'image', 'radio', 'range', 'reset', 'submit'])

/** Whether a press on `element` opens a keyboard. */
export function isTypedIn(element: Element | null): boolean {
  if (element === null) return false
  if (element.tagName === 'INPUT') return !NOT_TYPED_IN.has((element as HTMLInputElement).type)
  return element.tagName === 'TEXTAREA' || (element as HTMLElement).isContentEditable
}

export function installRoomWhileTyping(root: HTMLElement): () => void {
  if (!window.matchMedia?.('(pointer: coarse)').matches) return () => {}
  let width = 0
  let highest = 0
  const update = () => {
    const visual = window.visualViewport
    // what is enlarged with two fingers is no lower window
    const height = visual ? visual.height * visual.scale : window.innerHeight
    // `innerWidth` also changes when something on the page is wider than the window
    const now = document.documentElement.clientWidth
    if (now !== width) [width, highest] = [now, 0]
    highest = Math.max(highest, height)
    if (highest - height < KEYBOARD_PX) return root.classList.remove(KEYBOARD_CLASS)
    const active = document.activeElement
    // a dialog lies over the page, which stays as it is behind it
    if (isTypedIn(active) && active!.closest('#main')) root.classList.add(KEYBOARD_CLASS)
  }
  update()
  const target = window.visualViewport ?? window
  target.addEventListener('resize', update)
  window.addEventListener('focusin', update)
  return () => {
    target.removeEventListener('resize', update)
    window.removeEventListener('focusin', update)
    root.classList.remove(KEYBOARD_CLASS)
  }
}
