/**
 * The browser's own search (Ctrl+F). It finds what the page has drawn and nothing else: of a long list that draws only the rows in view, of a
 * difference that is drawn when somebody comes near it, or of a long chat of which the last messages are there, it finds "0 of 0" for words that
 * stand two screens further down. So such a part draws all of itself as soon as somebody presses the keys of the search, and stays whole until the
 * person leaves it: the browser does not say when its search is closed, and the place that was found must not move.
 *
 *   const isSearched = usePageSearch()
 *
 * A list with "Show more" that has all of its lines at hand counts them with `useMoreLines(20)` in the place of `useState(20)`. What the person reads
 * stays where it is, whatever comes above it.
 *
 * A search that is opened from the browser's menu cannot be heard. Where the page has a search of its own under these keys (`preventDefault`),
 * nothing is drawn.
 */
import { useEffect, useState, type Dispatch, type SetStateAction } from 'react'
import { flushSync } from 'react-dom'

/** Ctrl+F and Cmd+F open the search, Ctrl+G, Cmd+G and F3 go on with the last one. */
export function isPageSearch({ key, code, ctrlKey, metaKey, altKey, shiftKey }: Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>): boolean {
  if (altKey) return false
  if (key === 'F3') return true
  if (ctrlKey === metaKey) return false
  // on a keyboard of other letters the browser goes by the place of the key
  const letter = /^[a-z]$/i.test(key) ? key.toLowerCase() : code === 'KeyF' ? 'f' : code === 'KeyG' ? 'g' : ''
  return letter === 'g' || (letter === 'f' && !shiftKey)
}

/** So many parts that wait stand in one another, at most: the folders of a folder. */
const DEEPEST = 12

const waiting = new Set<() => void>()
function pressed(event: KeyboardEvent): void {
  if (waiting.size === 0 || event.defaultPrevented || !isPageSearch(event)) return
  const stay = holdsPlace()
  // the browser begins to search when the listeners of the key have returned; what is drawn now may have parts of its own that wait
  for (let depth = 0; depth < DEEPEST && waiting.size > 0; depth++) {
    const all = [...waiting]
    waiting.clear()
    flushSync(() => { for (const draw of all) draw() })
  }
  stay()
}

/** Where the person looks: some places of the window, in parts of its width and height. Most of them are no bar that stands still. */
const LOOKS = [[0.5, 0.5], [0.35, 0.4], [0.6, 0.6], [0.35, 0.75], [0.6, 0.3]] as const

/** What is in the window now. The function that comes back scrolls it there again, when what was drawn above it has pushed it away. */
function holdsPlace(): () => void {
  const seen = new Map<Element, number>()
  for (const [x, y] of LOOKS) {
    const at = document.elementFromPoint(innerWidth * x, innerHeight * y)
    // a part that is higher than the window begins above it, and says nothing about the place
    if (at && at.getBoundingClientRect().height < innerHeight) seen.set(at, at.getBoundingClientRect().top)
  }
  return () => {
    const moved = [...seen].filter(([at]) => at.isConnected).map(([at, top]) => ({ at, by: at.getBoundingClientRect().top - top })).sort((a, b) => a.by - b.by)
    const middle = moved[moved.length >> 1]
    if (middle && Math.abs(middle.by) >= 1) scrollerOf(middle.at).scrollBy({ top: middle.by, behavior: 'instant' })
  }
}

function scrollerOf(part: Element): Element {
  for (let at = part.parentElement; at; at = at.parentElement) if (at.scrollHeight > at.clientHeight && /auto|scroll/.test(getComputedStyle(at).overflowY)) return at
  return document.scrollingElement ?? document.documentElement
}

/** Runs once, when somebody begins to search the page. Returns what ends the waiting. */
export function whenPageIsSearched(draw: () => void): () => void {
  if (waiting.size === 0) window.addEventListener('keydown', pressed)
  waiting.add(draw)
  return () => {
    waiting.delete(draw)
    if (waiting.size === 0) window.removeEventListener('keydown', pressed)
  }
}

/** Whether somebody has searched the page with the browser since this part is there. */
export function usePageSearch(isNeeded = true): boolean {
  const [isSearched, setSearched] = useState(false)
  useEffect(() => (isNeeded && !isSearched ? whenPageIsSearched(() => setSearched(true)) : undefined), [isNeeded, isSearched])
  return isSearched
}

/** Of so many lines each one is drawn for the search. With more, the page would stand still. */
export const MOST_SEARCHED = 3_000

/** How many lines of a list with "Show more" are drawn: as many as the person has asked for, and all of them once the page is searched. Only for a list that has all of its lines at hand. */
export function useLinesShown(asked: number, isNeeded = true): number {
  return usePageSearch(isNeeded) ? Math.max(asked, MOST_SEARCHED) : asked
}

/** `useState` for a list with "Show more": how many of its lines are drawn. */
export function useMoreLines(first: number): [shown: number, setShown: Dispatch<SetStateAction<number>>] {
  const [asked, setAsked] = useState(first)
  return [useLinesShown(asked), setAsked]
}
