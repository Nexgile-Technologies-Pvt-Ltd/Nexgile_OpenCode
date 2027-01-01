/**
 * A list that a page opens below its button or its field, as the browser does it for a `<select>`. In a window that is low, such as that of a telephone on its
 * side, two of its choices were in sight and the others below the edge. Where the room below does not do, the list stands above when there is more, and it is
 * never higher than its room, so that it scrolls by itself and the page stays where it is.
 *
 * The list stands `absolute` in the box of its button, at the lower edge of it, and has its usual height from its style. In React: `use-list-room.ts`.
 */

/** Between the list and its button, and between the list and the edge. */
const GAP = 4
const EDGE = 12
/** With less than three choices in sight nobody finds anything: then the page is scrolled, as before. */
const LEAST = 120

/** The edges of what can be seen around a list: the window without the bar that stays at its top, or the part of a dialog that scrolls. */
function edgesOf(list: HTMLElement, left: number): { top: number; bottom: number } {
  const seen = window.visualViewport
  let [top, bottom] = seen ? [seen.offsetTop, seen.offsetTop + seen.height] : [0, window.innerHeight]
  for (let box = list.parentElement; box && box !== document.body; box = box.parentElement) {
    if (getComputedStyle(box).overflowY === 'visible') continue
    const edge = box.getBoundingClientRect()
    top = Math.max(top, edge.top)
    bottom = Math.min(bottom, edge.bottom)
  }
  for (let box = document.elementFromPoint(Math.max(1, left + 1), top + 1); box && !box.contains(list); box = box.parentElement) {
    if (/sticky|fixed/.test(getComputedStyle(box).position)) top = Math.max(top, box.getBoundingClientRect().bottom)
  }
  return { top, bottom }
}

/**
 * Puts an open list where it has room, and says whether that is above its button.
 *
 * @param isAbove what it said before, for a list that is open already and has other choices now: what stands above stays there
 */
export function giveListRoom(list: HTMLElement, isAbove = false): boolean {
  const { style } = list
  for (const name of ['top', 'bottom', 'margin-block', 'max-height']) style.removeProperty(name)
  const around = list.parentElement?.getBoundingClientRect()
  const own = list.getBoundingClientRect().height
  if (!around || own === 0) return isAbove
  const { top, bottom } = edgesOf(list, around.left)
  const below = bottom - EDGE - GAP - around.bottom
  const above = around.top - GAP - EDGE - top
  // above the beginning of the page nobody could scroll to it
  const goesUp = isAbove || (own > below && above > below && above >= LEAST)
  if (!goesUp && own <= below) return false
  const room = Math.max(LEAST, goesUp ? above : below)
  if (own > room) style.maxHeight = `${Math.floor(room)}px`
  if (!goesUp) return false
  style.top = 'auto'
  style.bottom = '100%'
  style.marginBlock = `0 ${GAP}px`
  return true
}
