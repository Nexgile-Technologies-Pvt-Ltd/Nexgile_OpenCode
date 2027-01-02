/**
 * A dialog whose content scrolls says at its end why the server refused something: "The project already has an entry like
 * this". Below the fold nobody sees it, and the press on the button seems to do nothing. So a notice that appears after a
 * press, and not while somebody types, is scrolled into view, unless a field that is wrong has the focus by then: that one
 * is what the person has to look at.
 *
 * The same holds for a field that the press found wrong ("Say why the data has to stay"): when it or its words cannot be
 * seen, and no other wrong field has the focus, it gets the focus.
 */
const NOTICE = '[role="alert"]'
const WRONG = '[aria-invalid="true"]'

const noticesIn = (node: Node): HTMLElement[] => (node instanceof HTMLElement ? (node.matches(NOTICE) ? [node] : [...node.querySelectorAll<HTMLElement>(NOTICE)]) : [])

/** The field that a change made wrong. */
const wrongField = (change: MutationRecord): HTMLElement[] => (change.type === 'attributes' && change.target instanceof HTMLElement && change.target.matches(WRONG) ? [change.target] : [])

/** The words under a field, which are the last of those that describe it. */
const wordsOf = (field: HTMLElement): HTMLElement => {
  const last = field.getAttribute('aria-describedby')?.trim().split(/\s+/).at(-1)
  return (last && document.getElementById(last)) || field
}

const outOfView = (notice: HTMLElement, body: HTMLElement): boolean => {
  const at = notice.getBoundingClientRect()
  const seen = body.getBoundingClientRect()
  return at.top < seen.top || at.bottom > seen.bottom
}

/** Watches the part of a dialog that scrolls until the returned function is called. */
export function keepNoticesInView(body: HTMLElement): () => void {
  const dialog = body.closest('dialog') ?? body
  let pressed = false
  /** The press was on a button, and nobody went on to a field since: a field that is wrong because somebody left it is none of ours. */
  let sent = false
  let frame = 0
  const press = (event: Event) => {
    pressed = true
    sent = event.type === 'submit' || (event.target instanceof Element && event.target.closest('button') !== null)
  }
  const type = () => {
    pressed = false
  }
  const enter = (event: Event) => {
    // the form itself leads to what the press found wrong
    if (event.target instanceof HTMLElement && !event.target.matches(`button, ${WRONG}`)) sent = false
  }
  const observer = new MutationObserver((changes) => {
    if (!pressed) return
    const notice = changes.flatMap((change) => [...change.addedNodes].flatMap(noticesIn))[0]
    const field = sent ? changes.flatMap(wrongField)[0] : undefined
    if (!notice && !field) return
    cancelAnimationFrame(frame)
    // Two frames: a form gives the field that is wrong the focus in the first one
    frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        // Frames are slow on a busy computer: whoever types by now, or went on to another field, is left alone
        if (!pressed || (field && !sent)) return
        const focused = document.activeElement
        if (focused instanceof HTMLElement && body.contains(focused) && focused.matches(WRONG)) {
          // Safari scrolls to the field alone when it gets the focus, and not to what is said under it
          const words = wordsOf(focused)
          if (outOfView(words, body)) words.scrollIntoView({ block: 'nearest' })
          return
        }
        if (field?.isConnected && field.matches(WRONG)) {
          const words = wordsOf(field)
          if (!outOfView(field, body) && !outOfView(words, body)) return
          field.focus()
          words.scrollIntoView({ block: 'nearest' })
        } else if (notice?.isConnected && outOfView(notice, body)) notice.scrollIntoView({ block: 'nearest' })
      })
    })
  })
  observer.observe(body, { childList: true, subtree: true, attributeFilter: ['aria-invalid'] })
  dialog.addEventListener('submit', press, true)
  dialog.addEventListener('click', press, true)
  dialog.addEventListener('input', type, true)
  body.addEventListener('focusin', enter)
  return () => {
    cancelAnimationFrame(frame)
    observer.disconnect()
    dialog.removeEventListener('submit', press, true)
    dialog.removeEventListener('click', press, true)
    dialog.removeEventListener('input', type, true)
    body.removeEventListener('focusin', enter)
  }
}
