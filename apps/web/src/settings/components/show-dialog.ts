import { noteOpened } from '../../shell/left-typing'

/** Keep the first field or action as the browser's initial focus, and let Tab reach the scroll region afterwards. */
export function showDialog(dialog: HTMLDialogElement | null) {
  if (!dialog || dialog.open || typeof dialog.showModal !== 'function') return
  noteOpened(dialog)
  open(dialog)
  // A browser can start on the first button of a radio group though another one is chosen (Safari does), and an arrow key
  // would go on from that one.
  const first = document.activeElement
  if (!(first instanceof HTMLInputElement) || first.type !== 'radio' || first.checked || !dialog.contains(first)) return
  const chosen = [...dialog.querySelectorAll<HTMLInputElement>('input[type="radio"]')].find((other) => other.checked && other.name === first.name)
  chosen?.focus()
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
