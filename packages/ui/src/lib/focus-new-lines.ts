/**
 * The focus after "Show more" at the end of a list. The new lines come where the button was and push it down, out of sight, with the focus
 * on it: Tab goes on behind them, and whoever works with the keyboard has to go back through all of them to read the first.
 *
 * Inside `root` the first new line gets the focus then, not a link in it: a second Enter would open that. Nothing happens while the button
 * is still in sight, when a mouse or a finger pressed it, when no line came to its place, or once the person goes on. Any button is looked
 * at, so a line that comes to a list beside or below it is not taken for one of its own.
 *
 * Safari brings into sight what got the focus a moment later, not at once. A press that comes in the same moment (a screen reader, an
 * access key) finds the button far away, and the page scrolls to it only after that, before or after the lines have come.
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

function isInSight(element: Element): boolean {
  const { left, top, width, height } = element.getBoundingClientRect()
  const there = document.elementFromPoint(left + width / 2, top + height / 2)
  return there !== null && (element.contains(there) || there.contains(element))
}

/** The new lines, each with what came: the line itself, or a group, such as a day, of which only the first line counts. */
type Came = ReadonlyMap<Element, Element>

/** It goes on a list that was there, or it is the first of a group behind one that was there. */
const follows = (line: Element, came: Came): boolean => {
  const before = line.previousElementSibling
  if (before?.matches(LINE)) return !came.has(before)
  const group = came.get(line)
  if (!group || group === line) return false
  const there = group.previousElementSibling?.querySelector(LINE)
  return there != null && !came.has(there)
}

/** What may scroll with the button in it, and how far each has scrolled. */
const scrollersOf = (button: Element): Array<{ scroller: Element; from: number }> => {
  const all = []
  for (let scroller = button.parentElement; scroller; scroller = scroller.parentElement) all.push({ scroller, from: scroller.scrollTop })
  return all
}

/** Nothing is left of what the list had: only the place of the button says where the new lines begin. */
const isDrawnAnew = (line: Element, came: Came): boolean => [...(line.parentElement?.children ?? [])].every((one) => !one.matches(LINE) || came.has(one))

/** Starts to look after it. Returns its end. */
export function focusNewLinesIn(root: HTMLElement): () => void {
  let forget: (() => void) | null = null
  const onClick = (event: MouseEvent) => {
    // Pressed by a key or a screen reader
    if (event.detail !== 0 || !event.isTrusted || !(event.target instanceof Element)) return
    const button = event.target.closest('button')
    if (!button || !root.contains(button)) return
    forget?.()
    const { top, left, right } = button.getBoundingClientRect()
    // Where the button stood, also once it is gone
    const place = document.createRange()
    place.setStartBefore(button)
    const wasInSight = isInSight(button)
    const scrollers = scrollersOf(button)
    const came = new Map<Element, Element>()
    let drawn: ReturnType<typeof setTimeout> | undefined
    const look = () => {
      const scrolled = scrollers.map(({ scroller, from }) => ({ scroller, by: scroller.scrollTop - from })).filter(({ by }) => by !== 0)
      /** From where the button was: in the window, or in the page when that has scrolled since. A browser also scrolls to keep the place in the window. */
      const awayOf = (line: Element) => {
        const away = line.getBoundingClientRect().top - top
        return Math.min(Math.abs(away), Math.abs(away + scrolled.reduce((sum, { scroller, by }) => (scroller.contains(line) ? sum + by : sum), 0)))
      }
      /** Not a line of another list that something else on the page wrote, such as the history in the next column. */
      const isInColumn = (line: Element) => {
        const box = line.getBoundingClientRect()
        return box.left < right && box.right > left
      }
      /** Behind the place where the button stood there is no list that it went on, but for one that it was a line of. */
      const isBeforePlace = (line: Element) => place.comparePoint(line, 0) <= 0 || [line, came.get(line)].some((one) => one?.parentElement === place.startContainer)
      const lines = [...came.keys()].filter((line) => line.isConnected && line.checkVisibility() && isInColumn(line))
      const first = lines
        .filter((line) => !button.isConnected || (line.compareDocumentPosition(button) & (Node.DOCUMENT_POSITION_FOLLOWING | Node.DOCUMENT_POSITION_CONTAINED_BY)) === Node.DOCUMENT_POSITION_FOLLOWING)
        .map((line) => ({ line, away: awayOf(line) }))
        .filter(({ line, away }) => (away <= BELOW_THE_LIST && follows(line, came) && (button.isConnected || isBeforePlace(line))) || (away <= AWAY && isDrawnAnew(line, came)))
        .toSorted((a, b) => a.away - b.away || (a.line.compareDocumentPosition(b.line) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))[0]?.line
      if (!(first instanceof HTMLElement)) return
      // In sight again only because the browser went to it after the lines had come: these are out of sight then
      const isInSightStill = isInSight(button) && (wasInSight || isInSight(first))
      const mayMove = button.isConnected ? (document.activeElement === button || isFocusLost()) && !isInSightStill : isFocusLost() && follows(first, came)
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
          if (line) came.set(line, node)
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
