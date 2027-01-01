import { noteOpened } from '../../shell/left-typing'

/** Keep the first field or action as the browser's initial focus, and let Tab reach the scroll region afterwards. */
export function showDialog(dialog: HTMLDialogElement | null) {
  if (!dialog || dialog.open || typeof dialog.showModal !== 'function') return
  noteOpened(dialog)
  open(dialog)
  keepTabInside(dialog)
  // A browser can start on the first button of a radio group though another one is chosen (Safari does), and an arrow key
  // would go on from that one.
  const first = document.activeElement
  if (first && dialog.contains(first)) chosenInsteadOf(first, dialog)?.focus()
}

/** The chosen option of a radio group, for another option of it. */
function chosenInsteadOf(option: Element, dialog: HTMLDialogElement): HTMLInputElement | undefined {
  if (!(option instanceof HTMLInputElement) || option.type !== 'radio' || option.checked) return undefined
  return [...dialog.querySelectorAll<HTMLInputElement>('input[type="radio"]')].find((other) => other.checked && other.name === option.name)
}

/**
 * `ref` of the button that has the focus when its dialog opens, for a dialog whose first button is not the harmless one.
 * (React's own `autoFocus` asks for the focus before the dialog is shown, and the browser gives none to what is hidden.)
 */
export const focusFirst = (button: HTMLButtonElement | null): void => button?.setAttribute('autofocus', '')

/** The dialogs that are open, the one on top last. */
let onTop: HTMLDialogElement[] = []

/**
 * The button that was pressed often goes when it is done: Create, which leaves only Close. When it was the last one of the dialog, Safari goes
 * on from where it stood, where nothing follows any more, and every other Tab leads nowhere too: whoever works without a mouse does not come to
 * Close. There Tab begins again with the first one, as it does in the other browsers by itself.
 */
function keepTabInside(dialog: HTMLDialogElement): void {
  if (onTop.length === 0) document.addEventListener('keydown', onTab, true)
  onTop = [...onTop.filter((one) => one !== dialog && isOpen(one)), dialog]
}

const isOpen = (dialog: HTMLDialogElement): boolean => dialog.open && dialog.isConnected
const hasNobodyTheFocus = (): boolean => document.activeElement === null || document.activeElement === document.body

function onTab(event: KeyboardEvent): void {
  onTop = onTop.filter(isOpen)
  if (onTop.length === 0) return document.removeEventListener('keydown', onTab, true)
  if (event.key !== 'Tab' || event.ctrlKey || event.metaKey || !hasNobodyTheFocus()) return
  const isBack = event.shiftKey
  // after the browser did what it does with the key
  setTimeout(() => {
    const dialog = onTop.findLast(isOpen)
    if (!dialog || !hasNobodyTheFocus()) return
    const all = [...dialog.querySelectorAll<HTMLElement>('a[href], button, input, select, textarea, summary, [tabindex], [contenteditable]')].filter((one) => one.tabIndex >= 0 && !chosenInsteadOf(one, dialog))
    for (const one of isBack ? all.reverse() : all) {
      one.focus()
      if (document.activeElement === one) return
    }
  })
}

function open(dialog: HTMLDialogElement) {
  const body = dialog.querySelector<HTMLElement>('[data-dialog-body]')
  if (!body) {
    dialog.showModal()
    return
  }
  // Scroll containers can take native dialog focus even without a tabindex.
  body.removeAttribute('tabindex')
  body.style.overflow = 'clip'
  try {
    dialog.showModal()
  } finally {
    body.style.removeProperty('overflow')
    body.tabIndex = 0
  }
}
