/**
 * What the keyboard comes to is never left behind a bar that stays in the window: the head of a long table, the bar for the chosen rows at the
 * foot of a phone. A browser scrolls to what gets the focus, but leaves alone what is in the window already, also when a bar lies over it, and
 * knows nothing of the bar. Then somebody presses Enter on a button that they do not see (WCAG 2.4.11, Focus not obscured).
 *
 * This moves the box that scrolls, just as far as it needs. Only after a key, never under a finger or a mouse, and only for bars that stay by
 * `position: sticky`: a message in the corner goes by itself. A page that keeps room for its bar with `scroll-padding` needs nothing of this.
 */

/** What is between the bar and what has the focus, so that the ring is seen too. */
const GAP = 6
/** Safari brings into sight what got the focus a moment later. */
const LATER_MS = 120
/** One bar at the top and one at the foot, or a bar that comes only when the box has moved. */
const MOST_BARS = 3
/** Where to look for a bar: in the middle and near each edge, from 0 to 1. */
const PLACES = [0.5, 0.05, 0.95]

interface Move {
  box: Element
  left: number
  top: number
}

const scrolls = (box: Element, axis: 'x' | 'y'): boolean => {
  if (box === document.scrollingElement) return true
  const { overflowX, overflowY } = getComputedStyle(box)
  return /auto|scroll/.test(axis === 'x' ? overflowX : overflowY)
}

/** What a person sees of the box that scrolls. */
function windowOf(box: Element): { top: number; bottom: number; left: number; right: number } {
  if (box === document.scrollingElement) return { top: 0, left: 0, bottom: document.documentElement.clientHeight, right: document.documentElement.clientWidth }
  const { top, left } = box.getBoundingClientRect()
  return { top: top + box.clientTop, left: left + box.clientLeft, bottom: top + box.clientTop + box.clientHeight, right: left + box.clientLeft + box.clientWidth }
}

/** The bar that lies over a part of it, or null. Of something long only the part in the window counts. */
function barOver(one: Element): HTMLElement | null {
  let { left, top, right, bottom } = one.getBoundingClientRect()
  for (let box = one.parentElement; box; box = box.parentElement) {
    if (!scrolls(box, 'x') && !scrolls(box, 'y')) continue
    const seen = windowOf(box)
    ;[left, top, right, bottom] = [Math.max(left, seen.left), Math.max(top, seen.top), Math.min(right, seen.right), Math.min(bottom, seen.bottom)]
  }
  if (right - left < 1 || bottom - top < 1) return null
  for (const x of PLACES) {
    for (const y of PLACES) {
      for (let at = document.elementFromPoint(left + (right - left) * x, top + (bottom - top) * y); at && !at.contains(one) && !one.contains(at); at = at.parentElement) {
        if (at instanceof HTMLElement && getComputedStyle(at).position === 'sticky') return at
      }
    }
  }
  return null
}

/** So much of something long has to be seen that it is known where the focus is. */
const ENOUGH = 24

interface Span {
  from: number
  to: number
}

/** How far a box has to move along one axis, so that `one` is beside the bar. 0: it is, or it is too long for that and its beginning or end is seen. */
function along(one: Span, bar: Span, seen: Span): number {
  const isAtEnd = seen.to - bar.to < bar.from - seen.from
  const room = isAtEnd ? bar.from - seen.from : seen.to - bar.to
  const isTooLong = one.to - one.from + 2 * GAP > room
  if (isTooLong && (isAtEnd ? bar.from - one.from : one.to - bar.to) >= ENOUGH) return 0
  if (isAtEnd) return Math.max(0, Math.min(one.to + GAP - bar.from, one.from - GAP - seen.from))
  return Math.min(0, Math.max(one.from - GAP - bar.to, one.to + GAP - seen.to))
}

function moveFor(one: Element, bar: HTMLElement): Move | null {
  const [its, over] = [one.getBoundingClientRect(), bar.getBoundingClientRect()]
  const stays = getComputedStyle(bar)
  const moves: Move[] = []
  for (const axis of ['y', 'x'] as const) {
    if (axis === 'y' ? stays.top === 'auto' && stays.bottom === 'auto' : stays.left === 'auto' && stays.right === 'auto') continue
    let box = bar.parentElement
    while (box && !scrolls(box, axis)) box = box.parentElement
    if (!box?.contains(one)) continue
    const seen = windowOf(box)
    const by = axis === 'y'
      ? along({ from: its.top, to: its.bottom }, { from: over.top, to: over.bottom }, { from: seen.top, to: seen.bottom })
      : along({ from: its.left, to: its.right }, { from: over.left, to: over.right }, { from: seen.left, to: seen.right })
    if (Math.abs(by) >= 1) moves.push(axis === 'y' ? { box, left: 0, top: by } : { box, left: by, top: 0 })
  }
  // the corner of a table stays at two edges: the shorter way
  return moves.sort((a, b) => Math.abs(a.left + a.top) - Math.abs(b.left + b.top))[0] ?? null
}

/** Moves the box that scrolls by as much as it takes, so that no bar that stays lies over `one`. */
export function bringClear(one: Element): void {
  for (let bars = 0; bars < MOST_BARS; bars++) {
    const bar = barOver(one)
    const move = bar && moveFor(one, bar)
    if (!move) return
    move.box.scrollBy({ left: move.left, top: move.top, behavior: 'instant' })
  }
}

export function installFocusClear(): () => void {
  const over = new AbortController()
  const { signal } = over
  let isByKey = false
  let later: ReturnType<typeof setTimeout> | undefined
  document.addEventListener('keydown', () => void (isByKey = true), { capture: true, signal })
  document.addEventListener('pointerdown', () => void (isByKey = false), { capture: true, signal })
  document.addEventListener('wheel', () => void (isByKey = false), { capture: true, passive: true, signal })
  document.addEventListener('focusin', ({ target }) => {
    clearTimeout(later)
    if (!isByKey || !(target instanceof Element)) return
    const look = () => {
      if (isByKey && !signal.aborted && document.activeElement === target) bringClear(target)
    }
    // the browser scrolls by itself after this event
    requestAnimationFrame(look)
    later = setTimeout(look, LATER_MS)
  }, { signal })
  signal.addEventListener('abort', () => clearTimeout(later), { once: true })
  return () => over.abort()
}
