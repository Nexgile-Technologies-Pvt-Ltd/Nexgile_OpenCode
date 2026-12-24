/**
 * A dialog whose content scrolls says at its end why the server refused something: "The project already has an entry like
 * this". Below the fold nobody sees it, and the press on the button seems to do nothing. So a notice that appears after a
 * press, and not while somebody types, is scrolled into view, unless a field that is wrong has the focus by then: that one
 * is what the person has to look at.
 */
const NOTICE = '[role="alert"]'

const noticesIn = (node: Node): HTMLElement[] => (node instanceof HTMLElement ? (node.matches(NOTICE) ? [node] : [...node.querySelectorAll<HTMLElement>(NOTICE)]) : [])

const outOfView = (notice: HTMLElement, body: HTMLElement): boolean => {
  const at = notice.getBoundingClientRect()
  const seen = body.getBoundingClientRect()
  return at.top < seen.top || at.bottom > seen.bottom
}

/** Watches the part of a dialog that scrolls until the returned function is called. */
export function keepNoticesInView(body: HTMLElement): () => void {
  const dialog = body.closest('dialog') ?? body
  let pressed = false
  let frame = 0
  const press = () => {
    pressed = true
  }
  const type = () => {
    pressed = false
  }
  const observer = new MutationObserver((changes) => {
    if (!pressed) return
    const notice = changes.flatMap((change) => [...change.addedNodes].flatMap(noticesIn))[0]
    if (!notice) return
    cancelAnimationFrame(frame)
    // Two frames: a form gives the field that is wrong the focus in the first one
    frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        const focused = document.activeElement
        if (!notice.isConnected || (body.contains(focused) && focused?.getAttribute('aria-invalid') === 'true')) return
        if (outOfView(notice, body)) notice.scrollIntoView({ block: 'nearest' })
      })
    })
  })
  observer.observe(body, { childList: true, subtree: true })
  dialog.addEventListener('submit', press, true)
  dialog.addEventListener('click', press, true)
  dialog.addEventListener('input', type, true)
  return () => {
    cancelAnimationFrame(frame)
    observer.disconnect()
    dialog.removeEventListener('submit', press, true)
    dialog.removeEventListener('click', press, true)
    dialog.removeEventListener('input', type, true)
  }
}
