/**
 * Whoever saves in a window, sees that they forgot something and opens it again at once (END-5). The page has not heard yet what came of the change, so the window would show the
 * values of before, as if nothing had been saved, and "Save" would send them, or be refused because "somebody else" has changed it. Here the press waits until the page shows what
 * holds: a few hundredths of a second, and on a slow line no longer than three seconds.
 *
 * It waits for the button that opened the window, for one that looks the same, as that of the next row, and for the items of a menu. Everything else goes on at once, and whoever
 * has gone on to another place in the meantime gets no window.
 */
import { answerListeners } from './shell/refused-request'
import { isCatchingUp, noteChange, whatHolds } from './shell/catching-up'

const WINDOW = 'dialog:modal, [role="dialog"], [role="alertdialog"]'
const OPENS = 'button, a[href], [role="button"], [role="menuitem"]'
/** These work with what is there, or send what was written. */
const NEVER = '[type="submit"], [role="tab"], [aria-expanded], [aria-haspopup="menu"], [aria-haspopup="listbox"]'

export function installOpensLater(): () => void {
  /** What was pressed last outside of a window: it opened the one that is there now. */
  let opener: Element | null = null
  /** The press that waits, and the one that counts after the wait. */
  let waiting: Element | null = null
  let isOver = false
  const onAnswer = (status: number) => {
    if (status < 400 && document.querySelector(WINDOW)) noteChange()
  }
  const opensNext = (pressed: Element): boolean =>
    pressed.getAttribute('role') === 'menuitem' || pressed === opener || (pressed instanceof HTMLButtonElement && opener instanceof HTMLButtonElement && pressed.className === opener.className)
  const press = async (pressed: HTMLElement): Promise<void> => {
    const at = document.activeElement
    waiting = pressed
    const { cursor } = pressed.style
    pressed.setAttribute('aria-busy', 'true')
    pressed.style.cursor = 'progress'
    await whatHolds()
    pressed.removeAttribute('aria-busy')
    pressed.style.cursor = cursor
    waiting = null
    if (!pressed.isConnected || document.activeElement !== at) return
    isOver = true
    pressed.click()
    isOver = false
  }
  const onClick = (event: MouseEvent) => {
    const pressed = event.target instanceof Element ? event.target.closest<HTMLElement>(OPENS) : null
    if (!pressed || isOver || pressed.closest(WINDOW)) return
    // a press for another tab
    const isPlain = event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey
    if (waiting === pressed || (isPlain && !pressed.matches(NEVER) && opensNext(pressed) && isCatchingUp())) {
      event.preventDefault()
      event.stopImmediatePropagation()
      if (waiting === null) void press(pressed)
      return
    }
    opener = pressed
  }
  answerListeners.add(onAnswer)
  window.addEventListener('click', onClick, true)
  return () => {
    answerListeners.delete(onAnswer)
    window.removeEventListener('click', onClick, true)
  }
}
