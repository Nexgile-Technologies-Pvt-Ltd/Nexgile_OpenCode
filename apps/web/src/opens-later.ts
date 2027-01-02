/**
 * Whoever saves in a window, sees that they forgot something and opens it again at once (END-5). The page has not heard yet what came of the change, so the window would show the
 * values of before, as if nothing had been saved, and "Save" would send them, or be refused because "somebody else" has changed it. Here the press waits until the page shows what
 * holds: a few hundredths of a second, and on a slow line no longer than three seconds.
 *
 * After a change in a window it waits for the button that opened it, for one that looks the same, as that of the next row, and for the items of a menu. After a change in the page
 * itself it waits for the button that was pressed before "Save", such as the "Change" that opened the fields. Everything else goes on at once, and whoever has gone on to another
 * place in the meantime gets no window.
 *
 * What stands in something with `data-at-once` never waits: it opens an empty field, or words that the page itself keeps, and whoever pressed it writes on at once. Letters that come
 * before the field is there are lost, or are taken for the keys of the page.
 */
import { answerListeners } from './shell/refused-request'
import { isCatchingUp, noteChange, whatHolds } from './shell/catching-up'

const WINDOW = 'dialog:modal, [role="dialog"], [role="alertdialog"]'
const OPENS = 'button, a[href], [role="button"], [role="menuitem"]'
/** These work with what is there, or send what was written. */
const NEVER = '[type="submit"], [role="tab"], [aria-expanded], [aria-haspopup="menu"], [aria-haspopup="listbox"], [data-at-once] *'

/** A button that the page takes away and brings back, as that of fields that open in its place, is another element and the same button. */
interface Pressed {
  element: Element
  look: string
  name: string
}
const pressOf = (element: Element): Pressed => ({ element, look: `${element.tagName} ${element.className}`, name: element.getAttribute('aria-label') ?? element.textContent ?? '' })

export function installOpensLater(): () => void {
  /** What was pressed last outside of a window, and before that. */
  let last: Pressed | null = null
  let before: Pressed | null = null
  /** Where the last change was made, and what had opened the place. */
  let isOfWindow = false
  let opener: Pressed | null = null
  /** The press that waits, and the one that counts after the wait. */
  let waiting: Element | null = null
  let isOver = false
  const onAnswer = (status: number) => {
    if (status >= 400) return
    const isInWindow = document.querySelector(WINDOW) !== null
    // what a page sends by itself takes nothing away from a change of the person
    if (!isInWindow && isOfWindow && isCatchingUp()) return
    isOfWindow = isInWindow
    // in the page itself the last press was "Save"
    opener = isInWindow ? last : before
    noteChange()
  }
  const opensNext = (element: Element): boolean => {
    const now = pressOf(element)
    if (isOfWindow) return element.getAttribute('role') === 'menuitem' || element === opener?.element || (element instanceof HTMLButtonElement && now.look === opener?.look)
    return now.look === opener?.look && now.name === opener.name
  }
  const note = (pressed: Element): void => {
    before = last
    last = pressOf(pressed)
  }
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
    note(pressed)
    isOver = true
    pressed.click()
    isOver = false
  }
  const onClick = (event: MouseEvent) => {
    const pressed = event.target instanceof Element ? event.target.closest<HTMLElement>(OPENS) : null
    if (!pressed || isOver || pressed.closest(WINDOW)) return
    // a press for another tab
    const isPlain = event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey
    if (waiting === pressed || (isPlain && !pressed.matches(NEVER) && isCatchingUp() && opensNext(pressed))) {
      event.preventDefault()
      event.stopImmediatePropagation()
      if (waiting === null) void press(pressed)
      return
    }
    note(pressed)
  }
  answerListeners.add(onAnswer)
  window.addEventListener('click', onClick, true)
  return () => {
    answerListeners.delete(onAnswer)
    window.removeEventListener('click', onClick, true)
  }
}
