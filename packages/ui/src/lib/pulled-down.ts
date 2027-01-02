/**
 * Whoever pulls a page down on a telephone loads it again. It happens by itself: a thumb that wants to see the beginning of a form once more goes on a little
 * too far. A page can ask "leave this page?" then, but an iPhone does not ask, and a dialog with two sentences in it has no such question anywhere. So a page in
 * which somebody has written something cannot be pulled down as long as those words stand in it. The button of the browser loads it as before.
 */
import { isTypedIn } from './typed-in'

/** Whether there is a word in a field. In a text of 300 pages the first one is enough: it is asked at every key (#2549). */
function hasWords(field: Element): boolean {
  if ('value' in field) return String(field.value).trim() !== ''
  const texts = field.ownerDocument.createTreeWalker(field, 4 /* NodeFilter.SHOW_TEXT */)
  while (texts.nextNode()) if ((texts.currentNode.nodeValue ?? '').trim() !== '') return true
  return false
}

export function installPulledDown(target: Document = document): () => void {
  const written = new Set<Element>()
  const pages = [target.documentElement, target.body]
  const look = (): void => {
    for (const field of written) if (!field.isConnected || !hasWords(field)) written.delete(field)
    for (const page of pages) page.style.overscrollBehaviorY = written.size > 0 ? 'none' : ''
  }
  const wrote = (event: Event): void => {
    const field = event.composedPath()[0]
    if (!(field instanceof Element) || !isTypedIn(field)) return
    written.add(field)
    look()
  }
  // it was sent, or the page is another one: that is there a moment after the press
  const later = (): void => void (written.size > 0 && setTimeout(look, 500))
  target.addEventListener('input', wrote, true)
  for (const kind of ['click', 'keyup', 'touchend']) target.addEventListener(kind, later, { capture: true, passive: true })
  return () => {
    target.removeEventListener('input', wrote, true)
    for (const kind of ['click', 'keyup', 'touchend']) target.removeEventListener(kind, later, { capture: true })
    written.clear()
    look()
  }
}
