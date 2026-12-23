/** Native modal backdrops send pointer events to the dialog itself, just like its border and scrollbar. */
function backdropAt(event: MouseEvent): HTMLDialogElement | null {
  const dialog = event.target
  if (!(dialog instanceof HTMLDialogElement) || !dialog.matches(':modal') || dialog.getAttribute('closedby') === 'none') return null
  const { left, right, top, bottom } = dialog.getBoundingClientRect()
  return event.clientX < left || event.clientX >= right || event.clientY < top || event.clientY >= bottom ? dialog : null
}

/**
 * Dismiss only a click that starts and ends on the same backdrop, never a drag out of a field, and never the second
 * click of a double click on the button that opened the dialog (`detail` counts the clicks at one place).
 */
export function installDialogDismissal(): () => void {
  let pressed: HTMLDialogElement | null = null
  function start(event: PointerEvent) {
    pressed = event.isPrimary && event.button === 0 ? backdropAt(event) : null
  }
  function reset() {
    pressed = null
  }
  function click(event: MouseEvent) {
    const dialog = pressed
    reset()
    if (!dialog || event.button !== 0 || event.detail > 1 || backdropAt(event) !== dialog) return
    event.preventDefault()
    event.stopPropagation()
    // Use the Escape path so busy guards, confirmations and cleanup still run.
    if (typeof dialog.requestClose === 'function') dialog.requestClose()
    else if (dialog.dispatchEvent(new Event('cancel', { cancelable: true }))) dialog.close()
  }

  document.addEventListener('pointerdown', start, true)
  document.addEventListener('pointercancel', reset, true)
  document.addEventListener('click', click, true)
  return () => {
    document.removeEventListener('pointerdown', start, true)
    document.removeEventListener('pointercancel', reset, true)
    document.removeEventListener('click', click, true)
  }
}
