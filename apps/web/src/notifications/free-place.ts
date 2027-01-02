/**
 * Where a notice is least in the way (QAL, #1865): at the lower right, above what stands at the foot there, or at the top in the middle, below what
 * stands there.
 *
 * A notice comes when somebody else did something, so it comes while the person is about to press or types. The foot of a page, of a panel and of a
 * dialog is where **Send**, **Save** and **Apply** stand, and on a phone the way to Home, Cowork and Specs: a notice there hides them, and takes the
 * press with its own **View**. What moves away when the person scrolls is not counted; what stays in its place is, and what they write most of all.
 * The button that was just pressed counts too, wherever it is: the notice may be the answer to it, and ask to press it again. What the keyboard is on
 * counts as much as what the person writes in: whoever goes through the page with Tab presses what they stand on, and has to see it.
 */
const PRESSED = 'a[href], button, input, select, textarea, summary, label, [contenteditable="true"], [role="button"], [role="option"], [role="menuitem"], [role="tab"]'
/** The box in which the person writes to an agent. Over it stand the cards that say what comes next, so a notice does not go there either. */
const CHATS = '[data-chat-form], [data-assistant-form]'
/** The change that the person decides now, with its Accept and Reject. It is in the text, which scrolls, but the review bar has just brought it here. */
const DECIDED = '[data-change-card], .spec-change-framed'
export const NOTICES = '[data-sonner-toaster]'
/** So wide is a notice, and so high are most, with the gap to the next one; on a phone it leaves 16 pixels at each side. */
const NOTICE = { width: 356, height: 84 }
const GAP = 14
const MOST = 3
/** Of those behind the first only this much shows, until the mouse is on them: then they stand one above the other. */
const BEHIND = 12
/** Below the header, and the tabs of a side panel or the bar of a page under it. */
const BELOW_TABS = 112
/** Every field and button is at least this high and wide. */
const STEP = 16
/** Something that stays in its place counts as much as so many rows of a list, and what the person writes in or has the keyboard on as much as five of those. */
const STAYS = 10
const IN_USE = 50
/** So many places above the corner are looked at. */
const MOST_TRIED = 6

type Place = Pick<DOMRect, 'left' | 'top' | 'right' | 'bottom'>
/** `edge`: the pixels between the notices and the lower edge of the window, or its upper one. */
export interface NoticePlace {
  isUpper: boolean
  edge: number
}

/** What the person pressed last. It is kept here because Safari puts nobody on a button that the mouse presses. */
let pressedLast: WeakRef<Element> | null = null
export function notePressed({ target }: Event): void {
  const one = target instanceof Element && !target.closest(NOTICES) ? target.closest(PRESSED) : null
  if (one) pressedLast = new WeakRef(one)
}

/** What the keyboard is on, unless it is in a notice. A button that the mouse pressed is none: it counts as the one that was pressed last. */
const focused = (): Element | null => {
  const one = document.activeElement
  return one?.matches(':focus-visible') && !one.closest(NOTICES) ? one : null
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
  if (one === focused()) return { weight: IN_USE, bar: one }
  if (one === pressedLast?.deref()) return { weight: STAYS, bar: one }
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
  // not only a button can have the focus: a row can, or a part that scrolls
  const on = focused()
  const all = new Set(document.querySelectorAll(PRESSED))
  if (on) all.add(on)
  const boxes = [...all].flatMap((one) => {
    const box = one.getBoundingClientRect()
    return shares(box, place) && box.height <= window.innerHeight / 3 && !one.closest(NOTICES) ? [{ one, box }] : []
  })
  for (const x of pointsOf(place.left, place.right)) {
    for (const y of pointsOf(place.top, place.bottom)) {
      if (!boxes.some(({ one, box }) => !under.has(one) && x >= box.left && x <= box.right && y >= box.top && y <= box.bottom)) continue
      const seen = seenAt(x, y)
      const pressed = on?.contains(seen ?? null) ? on : seen?.closest(PRESSED)
      if (pressed) under.add(pressed)
    }
  }
  return under
}

/** Whether the box of a change is seen in some part at `place`: the text goes on below the bars of its page, where nobody sees it. */
const isSeenAt = (place: Place, box: Place): boolean => {
  if (!shares(box, place)) return false
  const [left, right, top, bottom] = [Math.max(box.left, place.left), Math.min(box.right, place.right), Math.max(box.top, place.top), Math.min(box.bottom, place.bottom)]
  return [0.1, 0.5, 0.9].some((y) => [0.1, 0.5, 0.9].some((x) => seenAt(left + (right - left) * x, top + (bottom - top) * y)?.closest(DECIDED)))
}

/** How much is in the way of notices at `place`, and the upper and the lower edge of each thing that stays there. */
function look(place: Place, isUpper: boolean): { cost: number; tops: number[]; bottoms: number[] } {
  const under = pressedAt(place)
  const decided = [...document.querySelectorAll(DECIDED)].map((one) => one.getBoundingClientRect())
  const field = writtenIn()
  const isOverField = field !== null && shares(field, place)
  let cost = isOverField ? IN_USE : 0
  const inTheWay: Pick<Place, 'top' | 'bottom'>[] = isOverField ? [field] : []
  if (decided.some((box) => isSeenAt(place, box))) {
    cost += STAYS
    inTheWay.push(...decided)
  }
  for (const one of under) {
    const { weight, bar } = weightOf(one, place, isUpper)
    cost += weight
    if (weight >= STAYS) inTheWay.push(bar.getBoundingClientRect())
  }
  return { cost, tops: inTheWay.map((one) => one.top), bottoms: inTheWay.map((one) => one.bottom) }
}

/** How high `count` notices are together. Those that stand there are as high as they are, which on a phone can be four lines of text; the one that only comes now, in front of them, is taken for one of most. */
function heightOf(count: number): number {
  const there = [...document.querySelectorAll<HTMLElement>(`${NOTICES} [data-sonner-toast][data-removed="false"]`)].map((one) => one.offsetHeight + GAP)
  const all = [...Array.from({ length: Math.max(0, count - there.length) }, () => NOTICE.height), ...there].slice(0, Math.max(1, Math.min(count, MOST)))
  const areSpread = document.querySelector(`${NOTICES} [data-expanded="true"]`) !== null
  return areSpread ? all.reduce((sum, one) => sum + one, 0) : all[0]! + (all.length - 1) * BEHIND
}

/** Where `count` notices are least in the way now; as near to the lower right corner as that can be. */
export function freePlace(count: number): NoticePlace {
  const { innerWidth, innerHeight } = window
  const isNarrow = innerWidth <= 600
  const side = isNarrow ? 16 : 24
  const width = Math.min(NOTICE.width, innerWidth - 2 * side)
  const height = heightOf(count)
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
  // At the top, or right below what stands there, such as the bar of a page on a phone
  for (let edge = BELOW_TABS, tried = 0; cost >= STAYS && tried < MOST_TRIED && edge + height <= (innerHeight * 2) / 3; tried++) {
    const place: NoticePlace = { isUpper: true, edge }
    const there = look(placeOf(place), true)
    if (there.cost < cost) [best, cost] = [place, there.cost]
    const below = Math.round(Math.max(...there.bottoms)) + 8
    if (!(below > edge)) break
    edge = below
  }
  return best
}
