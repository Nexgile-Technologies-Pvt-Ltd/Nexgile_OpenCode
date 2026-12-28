/**
 * The click that ends a drag opens nothing. The browser sends it right after the pointer is let go, to what lies under it, and what
 * is dragged can be a link. Without such a click nothing is swallowed later.
 */
export function swallowClick(): void {
  const over = new AbortController()
  const onClick = (event: MouseEvent) => {
    event.preventDefault()
    event.stopPropagation()
  }
  // Before anybody else: a drag library stops the click at the document, and then the link itself would still be followed
  window.addEventListener('click', onClick, { capture: true, once: true, signal: over.signal })
  setTimeout(() => over.abort(), 0)
}

/** The same for a drag that ended while the pointer is still down (Escape): the click comes once it is let go. */
export function swallowClickOnRelease(): void {
  const over = new AbortController()
  const once = { capture: true, once: true, signal: over.signal }
  window.addEventListener('pointerup', () => {
    over.abort()
    swallowClick()
  }, once)
  // The next press is another one
  window.addEventListener('pointerdown', () => over.abort(), once)
}
