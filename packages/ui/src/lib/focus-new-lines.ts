/**
 * The focus after "Show more" at the end of a list. The new lines come where the button was and push it down, out of sight, with the focus
 * on it: Tab goes on behind them, and whoever works with the keyboard has to go back through all of them to read the first.
 *
 * Inside `root` the first new line gets the focus then, not a link in it: a second Enter would open that. Nothing happens while the button
 * is still in sight, when a mouse or a finger pressed it, when no line came to its place, or once the person goes on.
 */
import { isFocusLost } from './focus-soon'

/** Time for the page to put the focus somewhere itself: some lists go to a control of the first new line. */
const FOR_THE_PAGE_MS = 100
/** How long the lines may take to come. */
const COME_WITHIN_MS = 10_000
const LINE = 'li, tr, [role="listitem"], [role="row"], [role="option"], [role="treeitem"], article'
/** The first new line starts where the button did, give or take what stood between them. */
const AWAY = 48
/** A line that goes on a list says itself where it belongs: a sentence or two may stand between the list and its button. */
const BELOW_THE_LIST = 240

/** How far everything around it is scrolled, all together. */
const scrolledAround = (around: readonly Element[]): number => around.reduce((sum, { scrollTop }) => sum + scrollTop, 0)

function isInSight(element: Element): boolean {
  const { left, top, width, height } = element.getBoundingClientRect()
  const there = document.elementFromPoint(left + width / 2, top + height / 2)
  return there !== null && (element.contains(there) || there.contains(element))
}

/** It goes on a list that was there. */
const follows = (line: Element, came: ReadonlySet<Element>): boolean => {
  const before = line.previousElementSibling
  return before !== null && before.matches(LINE) && !came.has(before)
}

/** Nothing is left of what the list had: only the place of the button says where the new lines begin. */
const isDrawnAnew = (line: Element, came: ReadonlySet<Element>): boolean => [...(line.parentElement?.children ?? [])].every((one) => !one.matches(LINE) || came.has(one))

/** Starts to look after it. Returns its end. */
export function focusNewLinesIn(root: HTMLElement): () => void {
  let forget: (() => void) | null = null
  const onClick = (event: MouseEvent) => {
    // Pressed by a key or a screen reader
    if (event.detail !== 0 || !event.isTrusted || !(event.target instanceof Element)) return
    const button = event.target.closest('button')
    if (!button || !root.contains(button)) return
    forget?.()
    const { top } = button.getBoundingClientRect()
    // Safari brings a button into sight a moment after it got the focus. When the press comes before that, the page moves meanwhile: from the
    // place where the new lines come, or past all of them to where the button is by then
    const wasInSight = isInSight(button)
    const around: Element[] = []
    for (let one = button.parentElement; one; one = one.parentElement) around.push(one)
    const scrolled = scrolledAround(around)
    const came = new Set<Element>()
    let drawn: ReturnType<typeof setTimeout> | undefined
    const look = () => {
      const moved = scrolledAround(around) - scrolled
      const awayOf = (line: Element) => {
        const from = line.getBoundingClientRect().top - top
        return Math.min(Math.abs(from), Math.abs(from + moved))
      }
      const lines = [...came].filter((line) => line.isConnected && line.checkVisibility())
      const first = lines
        .filter((line) => !button.isConnected || (line.compareDocumentPosition(button) & (Node.DOCUMENT_POSITION_FOLLOWING | Node.DOCUMENT_POSITION_CONTAINED_BY)) === Node.DOCUMENT_POSITION_FOLLOWING)
        .map((line) => ({ line, away: awayOf(line) }))
        .filter(({ line, away }) => (away <= BELOW_THE_LIST && follows(line, came)) || (away <= AWAY && isDrawnAnew(line, came)))
        .toSorted((a, b) => a.away - b.away || (a.line.compareDocumentPosition(b.line) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))[0]?.line
      if (!(first instanceof HTMLElement)) return
      const isPushedAway = () => !isInSight(button) || (!wasInSight && !isInSight(first))
      const mayMove = button.isConnected ? (document.activeElement === button || isFocusLost()) && isPushedAway() : isFocusLost() && follows(first, came)
      forget?.()
      if (!mayMove) return
      if (!first.hasAttribute('tabindex')) {
        first.tabIndex = -1
        first.addEventListener('blur', () => first.removeAttribute('tabindex'), { once: true })
      }
      first.focus()
    }
    const observer = new MutationObserver((changes) => {
      const had = came.size
      for (const { addedNodes } of changes) {
        for (const node of addedNodes) {
          if (!(node instanceof Element)) continue
          const line = node.matches(LINE) ? node : node.querySelector(LINE)
          if (line) came.add(line)
        }
      }
      if (came.size === had) return
      clearTimeout(drawn)
      drawn = setTimeout(look, FOR_THE_PAGE_MS)
    })
    const goesOn = () => forget?.()
    const timer = setTimeout(goesOn, COME_WITHIN_MS)
    const signs = ['keydown', 'pointerdown', 'wheel'] as const
    forget = () => {
      forget = null
      clearTimeout(timer)
      clearTimeout(drawn)
      observer.disconnect()
      for (const sign of signs) document.removeEventListener(sign, goesOn, true)
    }
    observer.observe(root, { childList: true, subtree: true })
    for (const sign of signs) document.addEventListener(sign, goesOn, { capture: true, passive: true })
  }
  // Before the page's own answer to the press, which may draw at once
  document.addEventListener('click', onClick, true)
  return () => {
    forget?.()
    document.removeEventListener('click', onClick, true)
  }
}
