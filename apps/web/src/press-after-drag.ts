/**
 * After something was dragged and dropped, Safari's engine sends no `pointerdown` for the next press: it takes the button for one that is
 * still held. Menus open with `pointerdown`, so the first press on one did nothing. Here that press gets the event that is missing.
 */
export function installPressAfterDrag(): () => void {
  /** Something was dragged, and no press came since. */
  let isAfterDrag = false
  const onDragStart = () => {
    isAfterDrag = true
  }
  const onPointerDown = () => {
    isAfterDrag = false
  }
  // the browser sends it after `pointerdown`, if there was one
  const onMouseDown = (event: MouseEvent) => {
    if (!isAfterDrag) return
    isAfterDrag = false
    const { button, buttons, clientX, clientY, screenX, screenY, ctrlKey, shiftKey, altKey, metaKey, detail } = event
    const isWanted = event.target?.dispatchEvent(new PointerEvent('pointerdown', {
      bubbles: true, cancelable: true, composed: true, view: window, pointerId: 1, pointerType: 'mouse', isPrimary: true, pressure: 0.5, width: 1, height: 1,
      button, buttons, clientX, clientY, screenX, screenY, ctrlKey, shiftKey, altKey, metaKey, detail,
    }))
    // a part that refuses `pointerdown` gets no `mousedown` either
    if (isWanted === false) {
      event.preventDefault()
      event.stopImmediatePropagation()
    }
  }
  window.addEventListener('dragstart', onDragStart, true)
  window.addEventListener('pointerdown', onPointerDown, true)
  window.addEventListener('mousedown', onMouseDown, true)
  return () => {
    window.removeEventListener('dragstart', onDragStart, true)
    window.removeEventListener('pointerdown', onPointerDown, true)
    window.removeEventListener('mousedown', onMouseDown, true)
  }
}
