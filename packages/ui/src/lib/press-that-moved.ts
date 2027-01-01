/**
 * A press that the page moved away from. Whoever presses "Save" with the mouse leaves the field before it, which says then what is wrong with it: the button
 * goes down by the height of those words while it is held, the browser counts the press for whatever lies around it, and nothing happens. Where the pointer
 * stood still and the button went away from under it, the press counts for the button, once. Not when something lies over the button by then, such as a window that
 * says that somebody else has changed it: nothing is pressed behind a window.
 */
const PRESSED = 'button, a[href], summary, label, [role="button"], [role="tab"], [role="switch"], [role="checkbox"], [role="radio"], input:is([type="button"], [type="submit"], [type="reset"], [type="checkbox"], [type="radio"])'
/** Further than that somebody went away from the button on purpose. */
const STILL_PX = 6

export function installPressThatMoved(): () => void {
  let pressed: { what: Element; x: number; y: number; box: DOMRect } | null = null
  const onPointerDown = ({ target, isPrimary, button, clientX: x, clientY: y }: PointerEvent) => {
    const what = isPrimary && button === 0 && target instanceof Element ? target.closest(PRESSED) : null
    // in a text that is being written a press only puts the caret there
    pressed = what && !(what as HTMLElement).isContentEditable ? { what, x, y, box: what.getBoundingClientRect() } : null
  }
  const forget = () => {
    pressed = null
  }
  // Firefox and older Safaris call it a MouseEvent, which has no kind
  const onClick = (event: MouseEvent & { pointerType?: string }) => {
    if (!event.isTrusted || !pressed) return
    const { what, x, y, box } = pressed
    forget()
    const { target, clientX, clientY, screenX, screenY, button, detail, ctrlKey, shiftKey, altKey, metaKey } = event
    // the browser sends it to what holds both, where the press began and where it ended
    if (detail === 0 || !(target instanceof Element) || target === what || !target.contains(what) || what.matches(':disabled')) return
    if (Math.hypot(clientX - x, clientY - y) > STILL_PX || isAt(what, clientX, clientY) || isCovered(what, x - box.left, y - box.top)) return
    event.preventDefault()
    event.stopImmediatePropagation()
    const named = what instanceof HTMLLabelElement ? what.control : null
    let isNamedPressed = false
    const onNamed = () => {
      isNamedPressed = true
    }
    named?.addEventListener('click', onNamed, true)
    const goesOn = what.dispatchEvent(new PointerEvent('click', {
      bubbles: true, cancelable: true, composed: true, view: window, pointerId: 1, pointerType: event.pointerType || 'mouse', isPrimary: true,
      button, detail, clientX, clientY, screenX, screenY, ctrlKey, shiftKey, altKey, metaKey,
    }))
    named?.removeEventListener('click', onNamed, true)
    // Firefox takes a click that was made here for the end of marking a label's words, and does not hand it on to the box that they name
    if (goesOn && !isNamedPressed) named?.click()
  }
  window.addEventListener('pointerdown', onPointerDown, true)
  window.addEventListener('pointercancel', forget, true)
  window.addEventListener('dragstart', forget, true)
  window.addEventListener('click', onClick, true)
  return () => {
    window.removeEventListener('pointerdown', onPointerDown, true)
    window.removeEventListener('pointercancel', forget, true)
    window.removeEventListener('dragstart', forget, true)
    window.removeEventListener('click', onClick, true)
  }
}

function isAt(what: Element, x: number, y: number): boolean {
  const { left, right, top, bottom } = what.getBoundingClientRect()
  return x >= left && x < right && y >= top && y < bottom
}

/** Whether something else lies at this place of it. Beyond the edge of the window nothing is found: then only a window that is open can be in front of it. */
function isCovered(what: Element, x: number, y: number): boolean {
  const { left, top } = what.getBoundingClientRect()
  const there = document.elementFromPoint(left + x, top + y)
  return there ? !what.contains(there) : [...document.querySelectorAll('dialog:modal')].some((dialog) => !dialog.contains(what))
}
