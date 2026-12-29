/**
 * Where a notice is least in the way (QAL, #1865): at the lower right, above what stands at the foot there, or at the top in the middle.
 *
 * A notice comes when somebody else did something, so it comes while the person is about to press or types. The foot of a page, of a panel and of a
 * dialog is where **Send**, **Save** and **Apply** stand, and on a phone the way to Home, Cowork and Specs: a notice there hides them, and takes the
 * press with its own **View**. What moves away when the person scrolls is not counted; what stays in its place is, and what they write most of all.
 */
const PRESSED = 'a[href], button, input, select, textarea, summary, label, [contenteditable="true"], [role="button"], [role="option"], [role="menuitem"], [role="tab"]'
/** The box in which the person writes to an agent. Over it stand the cards that say what comes next, so a notice does not go there either. */
const CHATS = '[data-chat-form], [data-assistant-form]'
export const NOTICES = '[data-sonner-toaster]'
/** A notice has at most this height and width; on a phone it leaves 16 pixels at each side. */
const NOTICE = { width: 356, height: 84 }
const MOST = 3
/** Below the header, and the tabs of a side panel or the bar of a page under it. */
const BELOW_TABS = 112
/** Every field and button is at least this high and wide. */
const STEP = 16
/** Something that stays in its place counts as much as so many rows of a list, and what the person writes in as much as five of those. */
const STAYS = 10
const WRITTEN_IN = 50
/** So many places above the corner are looked at. */
const MOST_TRIED = 6

type Place = Pick<DOMRect, 'left' | 'top' | 'right' | 'bottom'>
/** `edge`: the pixels between the notices and the lower edge of the window, or its upper one. */
export interface NoticePlace {
  isUpper: boolean
  edge: number
}

const shares = (a: Place, b: Place) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top

/** A panel or a dialog as high as the window is none. */
const isBar = (one: Element) => one.getBoundingClientRect().height < window.innerHeight * 0.6

/**
 * How much `one` counts, and what it stands in. Nothing when the person can scroll it out of the place: up from the lower one, down from the upper
 * one. What is higher than a third of the window, such as a long text, is no button.
 */
function weightOf(one: Element, place: Place, isUpper: boolean): { weight: number; bar: Element } {
  const { top, bottom, height } = one.getBoundingClientRect()
  if (height > window.innerHeight / 3) return { weight: 0, bar: one }
  let isInList = false
  for (let up: Element | null = one; up; up = up.parentElement) {
    const { position, overflowY } = getComputedStyle(up)
    const room = up.scrollHeight - up.clientHeight
    if (up !== one && room > 0 && (up === document.scrollingElement || /auto|scroll/.test(overflowY))) {
      if (isUpper ? up.scrollTop >= place.bottom - top : room - up.scrollTop >= bottom - place.top) return { weight: 0, bar: one }
      isInList = true
    }
    // what is at the end of a bar that scrolls in itself stays there; at the end of a whole page or panel it is one of many
    if (/fixed|sticky/.test(position)) return { weight: isInList && !isBar(up) ? 1 : STAYS, bar: isBar(up) ? up : one }
  }
  return { weight: isInList ? 1 : STAYS, bar: one }
}

/** Where the person writes now: the line of the cursor in a long text, or the whole field. */
function writtenIn(): Place | null {
  const field = document.activeElement
  if (field instanceof HTMLTextAreaElement || (field instanceof HTMLInputElement && !/^(?:button|checkbox|radio|submit|range|file)$/.test(field.type))) return field.getBoundingClientRect()
  const cursor = getSelection()
  if (!(field instanceof HTMLElement) || !field.isContentEditable || !cursor?.rangeCount) return null
  return cursor.getRangeAt(0).getClientRects()[0] ?? null
}

/** Points from one edge to the other, near enough to each other to meet every button between them. */
function pointsOf(from: number, to: number): number[] {
  const parts = Math.ceil((to - from) / STEP)
  return Array.from({ length: parts + 1 }, (_, at) => from + 1 + (at * (to - from - 2)) / parts)
}

const seenAt = (x: number, y: number) => {
  const first = document.elementFromPoint(x, y)
  // the list of all that lies there costs far more, in Safari above all, so it is asked for only where a notice is on top
  return first?.closest(NOTICES) ? document.elementsFromPoint(x, y).find((one) => !one.closest(NOTICES)) : first
}

/**
 * What can be pressed at `place` and is not hidden there. The browser is asked what lies at a point only where a button is that was not met yet:
 * asked for each point of the place, a long text took Safari a second for each letter that somebody typed while a notice was there.
 */
function pressedAt(place: Place): Set<Element> {
  const under = new Set<Element>()
  const boxes = [...document.querySelectorAll(PRESSED)].flatMap((one) => {
    const box = one.getBoundingClientRect()
    return shares(box, place) && box.height <= window.innerHeight / 3 && !one.closest(NOTICES) ? [{ one, box }] : []
  })
  for (const x of pointsOf(place.left, place.right)) {
    for (const y of pointsOf(place.top, place.bottom)) {
      if (!boxes.some(({ one, box }) => !under.has(one) && x >= box.left && x <= box.right && y >= box.top && y <= box.bottom)) continue
      const pressed = seenAt(x, y)?.closest(PRESSED)
      if (pressed) under.add(pressed)
    }
  }
  return under
}

/** How much is in the way of notices at `place`, and the upper edge of each thing that stays there. */
function look(place: Place, isUpper: boolean): { cost: number; tops: number[] } {
  const under = pressedAt(place)
  const field = writtenIn()
  const isOverField = field !== null && shares(field, place)
  let cost = isOverField ? WRITTEN_IN : 0
  const tops = isOverField ? [field.top] : []
  for (const one of under) {
    const { weight, bar } = weightOf(one, place, isUpper)
    cost += weight
    if (weight === STAYS) tops.push(bar.getBoundingClientRect().top)
  }
  return { cost, tops }
}

/** Where `count` notices are least in the way now; as near to the lower right corner as that can be. */
export function freePlace(count: number): NoticePlace {
  const { innerWidth, innerHeight } = window
  const isNarrow = innerWidth <= 600
  const side = isNarrow ? 16 : 24
  const width = Math.min(NOTICE.width, innerWidth - 2 * side)
  const height = Math.min(count, MOST) * NOTICE.height
  const placeOf = ({ isUpper, edge }: NoticePlace): Place => {
    const [left, top] = isUpper ? [(innerWidth - width) / 2, edge] : [innerWidth - side - width, innerHeight - edge - height]
    return { left, right: left + width, top, bottom: top + height }
  }
  let best: NoticePlace = { isUpper: false, edge: side }
  const inCorner = look(placeOf(best), false)
  let { cost } = inCorner
  if (cost < STAYS) return best
  const corner = placeOf({ isUpper: false, edge: 0 })
  const isChat = [...document.querySelectorAll(CHATS)].some((box) => box.checkVisibility() && shares(box.getBoundingClientRect(), corner))
  // Right above each of them, from below: over one bar there may be another, as the bar for chosen rows over the ways of a phone
  const edges = new Set<number>()
  const addEdges = (above: readonly number[]) => {
    for (const top of above) {
      const edge = Math.round(innerHeight - top) + 8
      if (edge > side && placeOf({ isUpper: false, edge }).top >= innerHeight / 3) edges.add(edge)
    }
  }
  if (!isChat) addEdges(inCorner.tops)
  for (const tried = new Set<number>(); cost >= STAYS && tried.size < MOST_TRIED; ) {
    const edge = Math.min(...[...edges].filter((one) => !tried.has(one)))
    if (edge === Infinity) break
    tried.add(edge)
    const place: NoticePlace = { isUpper: false, edge }
    const there = look(placeOf(place), false)
    if (there.cost < cost) [best, cost] = [place, there.cost]
    addEdges(there.tops)
  }
  const upper: NoticePlace = { isUpper: true, edge: BELOW_TABS }
  return cost >= STAYS && look(placeOf(upper), true).cost < cost ? upper : best
}
