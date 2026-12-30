/**
 * Many laptops have a mouse and a touch screen. The page then says `pointer: fine`, and what waits for the mouse to be over it (the menu of a
 * row, its box, the button that stops a helper) would never come for a finger, or be pressed unseen. So while somebody uses a finger there,
 * `data-finger` stands on `root`, and the `finger:` variant of Tailwind (index.css) and `[data-finger]` show these parts. Nothing else may
 * change its place with it: a page that moves under the finger gives it something else to press.
 *
 * The mouse and a pen are over a thing before they press it, so with their first move all is as before. Returns its removal.
 */
const PRESSED = 'button, a[href], input, select, summary, [role="button"], [role="menuitem"]'
/** How long after a finger is lifted the click of the browser can still come. */
const CLICK_WITHIN_MS = 700

const isSeen = (element: Element): boolean => element.checkVisibility?.({ opacityProperty: true }) ?? true

/**
 * The first press of a finger can only show what it meets, or meet what came under it with `data-finger`: nobody means what they did not see.
 * `meant` is what the person saw and pressed.
 */
function onlyIfMeant(meant: Element | null, wasSeen: boolean): void {
  const over = new AbortController()
  const { signal } = over
  window.addEventListener('click', (event) => {
    over.abort()
    if (wasSeen && (event.target instanceof Element ? event.target.closest(PRESSED) : null) === meant) return
    event.preventDefault()
    event.stopPropagation()
  }, { capture: true, signal })
  window.addEventListener('pointerup', () => setTimeout(() => over.abort(), CLICK_WITHIN_MS), { once: true, signal })
  window.addEventListener('pointerdown', () => over.abort(), { capture: true, signal })
}

export function installFinger(root: HTMLElement = document.documentElement): () => void {
  const onDown = (event: PointerEvent) => {
    if (event.pointerType !== 'touch') return onOther(event)
    if (root.dataset.finger !== undefined) return
    const pressed = event.target instanceof Element ? event.target.closest(PRESSED) : null
    const wasSeen = pressed === null || isSeen(pressed)
    root.dataset.finger = ''
    // What stays unseen is a box under a drawing of ours, and is pressed as ever
    if (wasSeen || isSeen(pressed)) onlyIfMeant(pressed, wasSeen)
  }
  const onOther = (event: PointerEvent) => {
    if (event.pointerType !== 'touch') delete root.dataset.finger
  }
  window.addEventListener('pointerdown', onDown, true)
  window.addEventListener('pointermove', onOther, { capture: true, passive: true })
  return () => {
    window.removeEventListener('pointerdown', onDown, true)
    window.removeEventListener('pointermove', onOther, true)
    delete root.dataset.finger
  }
}
