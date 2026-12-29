/**
 * What the page learns while somebody holds a button of the mouse or a finger down waits until they let go. News can move what stands below
 * them, and a control that is no longer under the pointer when it is let go is not pressed: whoever wrote in a field and pressed the button
 * under it at once had to press it twice, because leaving the field had the package checked again.
 */

/** The click comes right after the pointer is let go; a finger's a little later. */
const CLICK_MS = 50

export interface Presses {
  /** Does it now, or once the press is over. */
  after(then: () => void): void
  stop(): void
}

export function watchPresses(target: Pick<Window, 'addEventListener' | 'removeEventListener'>): Presses {
  let isDown = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let waiting: Array<() => void> = []
  const over = () => {
    isDown = false
    const all = waiting
    waiting = []
    for (const then of all) then()
  }
  const onDown = () => {
    clearTimeout(timer)
    isDown = true
  }
  const onUp = () => {
    clearTimeout(timer)
    timer = setTimeout(over, CLICK_MS)
  }
  // A field that loses the focus comes by here as well: that is what the press does first
  const onBlur = (event: Event) => { if (event.target === target) onUp() }
  // A pointer that is let go outside the window, or in another program, says nothing here
  const events = { pointerdown: onDown, pointerup: onUp, pointercancel: onUp, dragend: onUp, blur: onBlur } as const
  for (const [name, does] of Object.entries(events)) target.addEventListener(name, does, true)
  return {
    after(then) {
      if (isDown) waiting.push(then)
      else then()
    },
    stop() {
      clearTimeout(timer)
      waiting = []
      for (const [name, does] of Object.entries(events)) target.removeEventListener(name, does, true)
    },
  }
}
