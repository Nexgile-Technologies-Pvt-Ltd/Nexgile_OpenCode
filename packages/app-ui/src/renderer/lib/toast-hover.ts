/**
 * A notice stays while the pointer rests on it or is pressed on it, so that it can be read whole. The
 * notices' library learns that from the browser's events, and two of them do not come:
 *
 * - A new notice slides in from below, over the message box and under a pointer that rests there. The
 *   pointer enters it, the notice moves on, and no browser tells of a leave until the pointer moves.
 * - A press that began on a notice's button and ended elsewhere (the notice went, or the pointer was
 *   moved off it) never tells the list of its end.
 *
 * Both left the notices open for as long as nobody touched them. So did Alt+T, which opens them for the keyboard, when the
 * person then went on to another part of the page. This tells the list what it missed.
 */
const LIST = '[data-sonner-toaster]'

export function watchToastHover(doc: Document = document): () => void {
  let x = -1
  let y = -1
  let pressed = false

  const inList = (target: EventTarget | null) => target instanceof Element && target.closest(LIST) !== null
  const pointerOver = () => inList(doc.elementFromPoint(x, y))
  const leave = () => {
    const list = doc.querySelector(LIST)
    if (list?.querySelector('[data-expanded="true"]') && !pointerOver()) {
      list.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: doc.body }))
    }
  }

  const moved = (event: PointerEvent) => { x = event.clientX; y = event.clientY }
  const down = (event: PointerEvent) => { moved(event); pressed = inList(event.target) }
  const up = (event: PointerEvent) => {
    moved(event)
    if (!pressed) return
    pressed = false
    if (inList(event.target)) return
    doc.querySelector(LIST)?.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }))
    // After the list has taken in that the press ended: a leave during a press does not count for it
    setTimeout(leave, 0)
  }
  const slid = (event: TransitionEvent) => {
    // Opened with the keyboard (Alt+T), the list is read without a pointer
    if (inList(event.target) && !inList(doc.activeElement)) leave()
  }

  const wentOn = ({ target, relatedTarget }: FocusEvent) => {
    // Not when the window itself lost the keyboard: the focus is where it was then
    if (inList(target) && !inList(relatedTarget)) setTimeout(() => { if (!inList(doc.activeElement)) leave() }, 0)
  }

  doc.addEventListener('pointermove', moved, true)
  doc.addEventListener('pointerdown', down, true)
  doc.addEventListener('pointerup', up, true)
  doc.addEventListener('pointercancel', up, true)
  doc.addEventListener('transitionend', slid, true)
  doc.addEventListener('focusout', wentOn)
  return () => {
    doc.removeEventListener('pointermove', moved, true)
    doc.removeEventListener('pointerdown', down, true)
    doc.removeEventListener('pointerup', up, true)
    doc.removeEventListener('pointercancel', up, true)
    doc.removeEventListener('transitionend', slid, true)
    doc.removeEventListener('focusout', wentOn)
  }
}
