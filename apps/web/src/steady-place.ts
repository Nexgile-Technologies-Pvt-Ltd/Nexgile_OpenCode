/**
 * Safari: what somebody reads stays where it is while something above it comes or goes (#1865). A colleague adds a point at the top of a list,
 * a notice closes, a picture gets its height: Chrome, Edge and Firefox move the list along by themselves (`overflow-anchor`), and the row that
 * is being read stays. Safari learned it late, and forgets it as soon as anything on the page asks for the width of its own place
 * (`container-type`, WebKit 26.6), as every page of the app does. This does it there, for the lists that `shell/kept-place.ts` knows.
 *
 * - What stays is what stands at the upper edge, under what sticks there. At the very top of a list nothing is held, as in the others: the
 *   new row is seen.
 * - Only the layout counts, not a `transform`: rows that make room while one is dragged move nothing.
 * - Nothing is moved while the list is being scrolled, and a list that has `overflow-anchor: none` in its own style is left alone: it holds
 *   its place in a way of its own (`specs/agent/chat/keep-place.ts`).
 * - The browser's own way is off meanwhile (`html[data-steady-places]` in index.css), for what still has it would be moved twice.
 * - The browser asks for it only while a list is scrolled down; the change is made before it is drawn.
 */

/** The lists that scroll; the page of a phone is `main` too. */
export const LISTS = 'main, [data-keeps-place]'
/** A list stands still when it was not scrolled for so long. */
const STILL_MS = 150
/** So many things that stick at the upper edge are passed, such as the name of a page and that of a group. */
const STUCK_AT_MOST = 6
/** Less is only the rounding of the browser: of a scrolled list, and of a place in whole pixels. */
const LEAST_PX = { exact: 1, whole: 2 }

interface Held {
  one: HTMLElement
  /** How far below the edge of the list it was. It stays so, however many changes there are: what each one rounds does not add up. */
  below: number
  /** How far down the list was. */
  top: number
}

/** How far down the page this stands, in whole pixels, whatever is scrolled or drawn elsewhere by a `transform`. */
function placeOf(one: HTMLElement): number {
  let top = one.offsetTop
  for (let around = one.offsetParent; around instanceof HTMLElement; around = around.offsetParent) top += around.offsetTop + around.clientTop
  return top
}

/** How far this stands from the beginning of the list; exact where no `transform` is under way. */
function placeIn(list: HTMLElement, one: HTMLElement): { at: number; least: number } {
  const whole = placeOf(one) - placeOf(list)
  const exact = one.getBoundingClientRect().top - list.getBoundingClientRect().top + list.scrollTop
  return Math.abs(exact - whole) < LEAST_PX.whole ? { at: exact, least: LEAST_PX.exact } : { at: whole, least: LEAST_PX.whole }
}

/** What sticks to the edge around this, or stands there for good: it says nothing about the rows. */
export function stuckAround(one: Element, list: Element): Element | null {
  for (let at: Element | null = one; at && at !== list; at = at.parentElement) if (/sticky|fixed/.test(getComputedStyle(at).position)) return at
  return null
}

/** What stands at the upper edge of a list: a block that begins just under it, or the smallest one that the edge goes through. */
function atEdge(list: HTMLElement): HTMLElement | null {
  const { top, left, width, bottom } = list.getBoundingClientRect()
  let edge = top + 1
  for (let passed = 0; passed <= STUCK_AT_MOST && edge < bottom; passed++) {
    let one = document.elementFromPoint(left + width / 2, edge)
    // a window lies over the page
    if (!one || !list.contains(one)) return null
    const stuck = stuckAround(one, list)
    if (stuck) {
      edge = stuck.getBoundingClientRect().bottom + 1
      continue
    }
    while (one === list || one.getBoundingClientRect().top < edge) {
      const inside: Element | undefined = [...one.children].find((child) => child.getBoundingClientRect().bottom > edge && !/sticky|fixed|absolute/.test(getComputedStyle(child).position))
      if (!inside) break
      one = inside
    }
    // words are drawn anew more often than the block that they stand in
    while (one !== list && !(one instanceof HTMLElement && !/^(?:inline|contents|none)/.test(getComputedStyle(one).display))) one = one.parentElement!
    return one === list ? null : (one as HTMLElement)
  }
  return null
}

/** A browser may give back a scrolled place with a fraction first and in whole pixels a moment later. */
const isSame = (a: number, b: number): boolean => Math.abs(a - b) < 1

const holdsItself = (list: HTMLElement): boolean => (list.style as CSSStyleDeclaration & { overflowAnchor?: string }).overflowAnchor === 'none'

/** Holds the places until the returned function is called. Every browser of an iPhone is Safari in this. */
export function installSteadyPlaces(isSafari = navigator.vendor.startsWith('Apple')): () => void {
  if (!isSafari) return () => {}
  /** The lists that are scrolled down; null while one is on its way. */
  const lists = new Map<HTMLElement, Held | null>()
  const still = new Map<HTMLElement, ReturnType<typeof setTimeout>>()
  let measured = new WeakSet<Element>()

  const forget = (list: HTMLElement) => {
    clearTimeout(still.get(list))
    still.delete(list)
    lists.delete(list)
    if (lists.size > 0) return
    changes.disconnect()
    sizes.disconnect()
    measured = new WeakSet()
  }
  const note = (list: HTMLElement) => {
    if (!list.isConnected || list.scrollTop <= 0) return forget(list)
    if (lists.size === 0) changes.observe(document.body, { subtree: true, childList: true, characterData: true, attributeFilter: ['class', 'style', 'open', 'hidden'] })
    const one = atEdge(list) ?? lists.get(list)?.one
    lists.set(list, one?.isConnected ? { one, below: placeIn(list, one).at - list.scrollTop, top: list.scrollTop } : null)
    // a picture that has come, or rows that get their true height, change no element
    for (const part of list.children) {
      if (measured.has(part)) continue
      measured.add(part)
      sizes.observe(part)
    }
  }
  const hold = (removed: readonly Node[]) => {
    for (const [list, held] of [...lists]) {
      if (!list.isConnected) forget(list)
      if (!list.isConnected || held === null) continue
      const { one, below, top } = held
      // it was taken out, or put somewhere else in the list
      if (!one.isConnected || one.offsetParent === null || removed.some((node) => node.contains(one))) {
        note(list)
        continue
      }
      const { at, least } = placeIn(list, one)
      if (Math.abs(at - below - top) < least || holdsItself(list)) continue
      // what is shorter now than it was scrolled has been moved up by the browser; else somebody scrolls, and it is noted when they are done
      const isCutShort = list.scrollTop < top && list.scrollTop + list.clientHeight >= list.scrollHeight - 1
      if (!isSame(list.scrollTop, top) && !isCutShort) continue
      list.scrollTop = Math.round(at - below)
      lists.set(list, { one, below, top: list.scrollTop })
    }
  }
  const changes = new MutationObserver((records) => hold(records.flatMap((record) => [...record.removedNodes])))
  const sizes = new ResizeObserver(() => hold([]))

  const onScroll = ({ target }: Event) => {
    if (!(target instanceof HTMLElement) || !target.matches(LISTS)) return
    // moved here
    const held = lists.get(target)
    if (held && isSame(held.top, target.scrollTop)) return
    if (lists.has(target)) lists.set(target, null)
    clearTimeout(still.get(target))
    still.set(target, setTimeout(() => note(target), STILL_MS))
  }
  document.addEventListener('scroll', onScroll, { capture: true, passive: true })
  document.documentElement.dataset.steadyPlaces = ''
  return () => {
    delete document.documentElement.dataset.steadyPlaces
    document.removeEventListener('scroll', onScroll, true)
    for (const list of new Set([...lists.keys(), ...still.keys()])) forget(list)
    changes.disconnect()
    sizes.disconnect()
  }
}
