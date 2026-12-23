/**
 * A double click on the button that closes a dialog: the first click closes it, and the second would press whatever
 * the page has at that place. Called when a dialog closes. Until the person presses the mouse anew, or for as long as a
 * double click takes, the second click does nothing.
 */
const TYPES = ['mousedown', 'mouseup', 'click', 'dblclick'] as const
/** The longest double click of the systems as they are delivered. */
const DOUBLE_CLICK_MS = 500

export function dropSecondClick(target: EventTarget, within = DOUBLE_CLICK_MS): void {
  const stop = () => {
    clearTimeout(timer)
    for (const type of TYPES) target.removeEventListener(type, drop, true)
  }
  const drop = (event: Event) => {
    // `detail` counts the clicks that follow each other at one place; a press of the keyboard has 0
    const { detail } = event as UIEvent
    if (detail >= 2) {
      event.preventDefault()
      event.stopImmediatePropagation()
    } else if (event.type === 'mousedown') {
      stop()
    }
  }
  const timer = setTimeout(stop, within)
  for (const type of TYPES) target.addEventListener(type, drop, true)
}
