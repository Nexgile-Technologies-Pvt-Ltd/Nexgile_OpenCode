/**
 * The second click of a double click, when something else stands at that place by then. Many people double click everything, as they
 * do with files: the first click on **Undo** takes the button away, the list moves up, and the second click would press **New item**;
 * the first click on **Delete** opens the question, and the second would answer it. Whoever clicks twice means what they saw.
 *
 * - The same button is pressed again as always, and so is a new one of the same name that took its place (**Next** of a page that is
 *   drawn anew). One that was there before the first click only moved: **Accept** of the next suggestion is no answer of anybody. The
 *   name says nothing either when the first button is still there, or when a dialog opened or closed between the two clicks.
 * - A text field only takes the caret: that stays.
 * - Only the mouse and the finger count their clicks (`detail`). A press of the keyboard has 0, and a click somewhere else starts at 1.
 *
 * It stands in the whole application (`ShellApp`). What a button does when it is pressed twice itself is the button's affair.
 */
const PRESSED = [
  'button', 'a[href]', 'input', 'select', 'summary', 'label',
  ...['button', 'link', 'menuitem', 'menuitemradio', 'menuitemcheckbox', 'tab', 'option', 'switch', 'checkbox', 'radio', 'treeitem'].map((role) => `[role="${role}"]`),
].join(', ')
const WRITTEN_IN = `input:not(${['button', 'submit', 'reset', 'image', 'checkbox', 'radio', 'file', 'range', 'color'].map((type) => `[type="${type}"]`).join(', ')})`
const DIALOG = 'dialog, [role="dialog"], [role="alertdialog"]'
const TYPES = ['mousedown', 'mouseup', 'click', 'dblclick'] as const

interface Press { on: Element; name: string; dialog: Element | null }
/** The first click, and the buttons (or links …) that the page had at that moment. */
interface First extends Press { others: WeakSet<Element> }

const nameOf = (element: Element): string => (element.getAttribute('aria-label') ?? element.textContent ?? '').replace(/\s+/g, ' ').trim()

function pressOf(target: EventTarget | null): Press | null {
  if (!(target instanceof Element)) return null
  const on = target.closest(PRESSED) ?? target
  return { on, name: nameOf(on), dialog: on.closest(DIALOG) }
}

/** Whether the second click would press something that the person did not mean with the first. */
function isAnother(first: First, now: Press): boolean {
  if (!now.on.matches(PRESSED) || now.on.matches(WRITTEN_IN) || now.on.contains(first.on)) return false
  return first.on.isConnected || first.others.has(now.on) || now.dialog !== first.dialog || now.name !== first.name
}

/** From now on such a second click does nothing. Gives back what ends it. */
export function watchSecondClick(where: Window = window): () => void {
  let first: First | null = null
  let isDropped = false
  const hear = (event: MouseEvent) => {
    if (event.detail === 0) return
    if (event.type === 'mousedown') {
      const now = pressOf(event.target)
      if (event.detail === 1) first = now && { ...now, others: new WeakSet(now.on.ownerDocument.getElementsByTagName(now.on.tagName)) }
      isDropped = event.detail > 1 && first !== null && now !== null && isAnother(first, now)
    }
    if (!isDropped) return
    event.preventDefault()
    event.stopImmediatePropagation()
  }
  for (const type of TYPES) where.addEventListener(type, hear, true)
  return () => {
    for (const type of TYPES) where.removeEventListener(type, hear, true)
  }
}
