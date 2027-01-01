/**
 * A double click is one press. Where the first half of it puts something new under the pointer, such as "Are you sure?" in the place of "Rotate link", the second
 * half does nothing there: nobody has read it yet. The same button pressed twice, and what stood there before, hear every click as ever.
 *
 * The same for the keyboard: while Enter is held down it is one press, and whatever gets the focus meanwhile does not hear it again.
 */
const PRESSED = 'button, a[href], summary, label, input, select, [role="button"], [role="link"], [role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="option"], [role="tab"], [role="switch"], [role="checkbox"], [role="radio"]'

export function installSecondHalf(): () => void {
  let now: WeakSet<Element> = new WeakSet()
  /** What stood on the page when the first half came, and what was pressed with it. */
  let before = now
  let first: Element | null = null
  const pressed = (event: Event) => (event.target instanceof Element ? event.target.closest(PRESSED) : null)
  // before anything hears of the press: a menu opens with it already
  const onPointerDown = () => { now = new WeakSet(document.querySelectorAll(PRESSED)) }
  const onMouseDown = (event: MouseEvent) => {
    // the browser counts the clicks that follow each other at one place
    if (event.detail > 1) return
    before = now
    first = pressed(event)
  }
  const onClick = (event: MouseEvent) => {
    const second = event.detail === 2 ? pressed(event) : null
    if (!second || second === first || before.has(second)) return
    event.preventDefault()
    event.stopImmediatePropagation()
  }
  let held: Element | null = null
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Enter') return
    if (!event.repeat) { held = pressed(event); return }
    if (pressed(event) === held) return
    event.preventDefault()
    event.stopImmediatePropagation()
  }
  window.addEventListener('pointerdown', onPointerDown, true)
  window.addEventListener('mousedown', onMouseDown, true)
  window.addEventListener('click', onClick, true)
  window.addEventListener('keydown', onKeyDown, true)
  return () => {
    window.removeEventListener('pointerdown', onPointerDown, true)
    window.removeEventListener('mousedown', onMouseDown, true)
    window.removeEventListener('click', onClick, true)
    window.removeEventListener('keydown', onKeyDown, true)
  }
}
