/**
 * The second click of a double click, when something else stands at that place by then. Many people double click everything, as they
 * do with files: the first click on **Undo** takes the button away, the list moves up, and the second click would press **New item**;
 * the first click on **Delete** opens the question, and the second would answer it; the first click on **Next** of the last place turns
 * the button into **Decide later**. Whoever clicks twice means what they saw.
 *
 * - The same button is pressed again as always, and so is a new one of the same name that took its place (**Next** of a page that is
 *   drawn anew). One that was there before the first click only moved: **Accept** of the next suggestion is no answer of anybody. The
 *   name says nothing either when the first button is still there, or when a dialog opened or closed between the two clicks.
 * - The same button with other words on it is another one. A name for screen readers alone may change: an arrow that says how far it goes.
 * - After a button that is gone, a row or plain words in its place are not meant either: the second click opens no row and marks no text.
 * - A text field only takes the caret: that stays.
 * - Only the mouse and the finger count their clicks (`detail`). A press of the keyboard has 0, and a click somewhere else starts at 1.
 * - Enter that is held down presses again and again, also what has the focus by then. The same holds for it.
 *
 * It stands in the whole web app (`ShellApp`), in the desktop app (its `main.tsx`) and in the whole Console (`main.tsx`). What a button does when it is pressed twice itself is
 * the button's affair.
 */
export const PRESSED = [
  'button', 'a[href]', 'input', 'select', 'summary', 'label',
  ...['button', 'link', 'menuitem', 'menuitemradio', 'menuitemcheckbox', 'tab', 'option', 'switch', 'checkbox', 'radio', 'treeitem'].map((role) => `[role="${role}"]`),
].join(', ')
const WRITTEN_IN = `input:not(${['button', 'submit', 'reset', 'image', 'checkbox', 'radio', 'file', 'range', 'color'].map((type) => `[type="${type}"]`).join(', ')})`
const WRITING = '[contenteditable]:not([contenteditable="false"])'
const DIALOG = 'dialog, [role="dialog"], [role="alertdialog"]'
const TYPES = ['mousedown', 'mouseup', 'click', 'dblclick'] as const

export interface Press { on: Element; name: string; /** What one sees on it. */ words: string; dialog: Element | null }
/** The first click, and the buttons (or links …) that the page had at that moment. */
interface First extends Press { others: WeakSet<Element> }

const wordsOf = (element: Element): string => (element.textContent ?? '').replace(/\s+/g, ' ').trim()

export function pressOf(target: EventTarget | null): Press | null {
  if (!(target instanceof Element)) return null
  const on = target.closest(PRESSED) ?? target
  const words = wordsOf(on)
  return { on, name: on.getAttribute('aria-label')?.trim() ?? words, words, dialog: on.closest(DIALOG) }
}

/** A text field only takes the caret. */
export const isWrittenIn = (element: Element): boolean => element.matches(WRITTEN_IN) || element.closest(WRITING) !== null

/** Whether the second click would press something that the person did not mean with the first. */
function isAnother(first: First, now: Press): boolean {
  if (isWrittenIn(now.on)) return false
  if (now.on === first.on) return now.on.matches(PRESSED) && now.words !== first.words
  if (now.on.contains(first.on)) return false
  // A row or words: only after a button, and only when that button did not turn into them
  if (!now.on.matches(PRESSED)) return first.on.matches(PRESSED) && !now.on.matches('textarea') && now.name !== first.name
  return first.on.isConnected || first.others.has(now.on) || now.dialog !== first.dialog || now.name !== first.name
}

/** From now on such a second click does nothing. Gives back what ends it. */
export function watchSecondClick(where: Window = window): () => void {
  let first: First | null = null
  let isDropped = false
  const seen = (now: Press | null): First | null => now && { ...now, others: new WeakSet(now.on.ownerDocument.getElementsByTagName(now.on.tagName)) }
  const drop = (event: Event) => {
    event.preventDefault()
    event.stopImmediatePropagation()
  }
  const hear = (event: MouseEvent) => {
    if (event.detail === 0) return
    if (event.type === 'mousedown') {
      const now = pressOf(event.target)
      if (event.detail === 1) first = seen(now)
      isDropped = event.detail > 1 && first !== null && now !== null && isAnother(first, now)
    }
    if (isDropped) drop(event)
  }
  let firstKey: First | null = null
  const hearKey = (event: KeyboardEvent) => {
    if (event.key !== 'Enter' || event.isComposing) return
    const now = pressOf(event.target)
    if (!event.repeat) firstKey = seen(now)
    else if (firstKey && now && isAnother(firstKey, now)) drop(event)
  }
  for (const type of TYPES) where.addEventListener(type, hear, true)
  where.addEventListener('keydown', hearKey, true)
  return () => {
    for (const type of TYPES) where.removeEventListener(type, hear, true)
    where.removeEventListener('keydown', hearKey, true)
  }
}
