/**
 * Where the focus goes when what had it is no longer in the page: the row whose Remove was confirmed, a question that
 * was answered. The browser then puts it on `<body>`, and whoever works with the keyboard starts again at the top of the
 * page. Here it goes to the heading of the nearest part of the page that is still there, such as "Member directory".
 * A page that puts the focus somewhere itself is left alone, and so is somebody who has gone on meanwhile.
 */
import { isFocusLost } from '@nexgile/ui/focus-soon'

/** How long a page has to put the focus somewhere itself. */
const PAGE_FIRST_MS = 300
/** How long a list may take to load again without the row. */
const ROW_GOES_MS = 10_000

/** Remembers where an element is; `restore` puts the focus back there, or near it when the element goes away. */
export function focusPlace(focused: Element | null): { restore(): void } {
  // an option has the focus while the list of its field is open, and is hidden with it
  const element = focused?.closest('select') ?? focused
  const parts: Element[] = []
  for (let part = element?.parentElement; part && part !== part.ownerDocument.body; part = part.parentElement) parts.push(part)
  return {
    restore() {
      if (!(element instanceof HTMLElement)) return
      if (element.isConnected && document.activeElement !== element) element.focus()
      whenGone(element, () => {
        if (!isFocusLost()) return
        const heading = nearestHeading(parts)
        if (!heading) return
        if (!heading.hasAttribute('tabindex')) heading.tabIndex = -1
        heading.focus({ preventScroll: true })
      })
    },
  }
}

function nearestHeading(parts: readonly Element[]): HTMLElement | null {
  for (const part of parts) {
    if (!part.isConnected) continue
    const heading = [...part.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6')].find((h) => h.getClientRects().length > 0)
    if (heading) return heading
  }
  return null
}

/** Calls back once the element has left the page, unless the person goes on before that. */
function whenGone(element: HTMLElement, gone: () => void): void {
  let settle: ReturnType<typeof setTimeout> | undefined
  const stop = () => {
    clearTimeout(settle)
    clearTimeout(giveUp)
    observer.disconnect()
    document.removeEventListener('focusin', movedOn, true)
    document.removeEventListener('pointerdown', stop, true)
  }
  const movedOn = (event: FocusEvent) => {
    if (event.target !== element) stop()
  }
  const check = () => {
    if (element.isConnected || settle !== undefined) return
    settle = setTimeout(() => {
      stop()
      gone()
    }, PAGE_FIRST_MS)
  }
  const observer = new MutationObserver(check)
  const giveUp = setTimeout(stop, ROW_GOES_MS)
  observer.observe(document.body, { childList: true, subtree: true })
  document.addEventListener('focusin', movedOn, true)
  document.addEventListener('pointerdown', stop, true)
  check()
}
