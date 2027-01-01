/**
 * The focus after what had it is gone: a form that its answer takes the place of, an entry that is taken away, a link to another view. A
 * browser gives the focus to nothing then. A screen reader starts at the top of the page again, and the keys of a panel do nothing any more.
 *
 * Inside `root` it goes to what is at that place now: the next entry of a list, the heading of what came there, what went wrong, or else the
 * heading above the place. Tab goes on from there, so where that heading is far away, such as above a long list, it is what stands before the place. A page
 * that moves the focus itself is faster, and so is a person who presses a key or a button: both are left alone.
 */
import { focusSoon, isFocusLost, standInFor } from './focus-soon'

/** Time for the page to put the focus somewhere itself. */
const OWN_MS = 100
const HEADING = ':is(h1, h2, h3, h4, h5, h6)'
/** What went wrong. A screen reader says it at once, and stops when the focus goes somewhere else. */
const WRONG = '[role="alert"]'
const TAKES_FOCUS = ':is(a[href], button, input, select, textarea, summary, [tabindex]):not(:disabled, [tabindex="-1"])'
/** On what stands there while a view loads: its heading comes. */
const LOADS = '[data-view-loads]'
/** So many things to press between a heading and the place are not far. */
const NEAR = 10
/** On a heading, or on what went wrong, that has the focus instead of something that is gone. */
export const STAND_IN = 'data-stand-in'

/** Something that had the focus, or what it stood in: where it was in its parent. What stood beside it, the nearest first: that can be gone as well. */
interface Place {
  element: Element
  parent: Element
  before: Element[]
  after: Element[]
}

function beside(element: Element, side: 'previousElementSibling' | 'nextElementSibling'): Element[] {
  const all: Element[] = []
  for (let at = element[side]; at; at = at[side]) all.push(at)
  return all
}

function placesOf(element: Element, root: Element): Place[] {
  const places: Place[] = []
  for (let at = element; at !== root && at.parentElement; at = at.parentElement) places.push({ element: at, parent: at.parentElement, before: beside(at, 'previousElementSibling'), after: beside(at, 'nextElementSibling') })
  return places
}

const isShown = (element: Element): boolean => element.checkVisibility({ visibilityProperty: true })
/** What a person writes in an editor. The editor takes every mark from its text again, and the focus with it. */
const isWritten = (element: Element): boolean => element instanceof HTMLElement && element.isContentEditable
const firstIn = (element: Element | null, what: string): HTMLElement | null =>
  element === null ? null : [element, ...element.querySelectorAll(what)].find((one): one is HTMLElement => one.matches(what) && isShown(one) && !isWritten(one)) ?? null

/** Whether something stands before the place, in the order of the page. `before` and `after` are what is still beside it. */
function isBefore(one: Element, parent: Element, before: Element | null, after: Element | null): boolean {
  const { DOCUMENT_POSITION_PRECEDING: PRECEDING, DOCUMENT_POSITION_CONTAINED_BY: INSIDE } = Node
  if (before) return (before.compareDocumentPosition(one) & (PRECEDING | INSIDE)) > 0 || one === before
  return ((after ?? parent).compareDocumentPosition(one) & PRECEDING) > 0
}

/** What gets the focus instead of something in `area` that stood at these places. Null: not yet, or nothing. */
function insteadOf(places: readonly Place[], area: Element): HTMLElement | null {
  const place = places.find(({ parent }) => parent.isConnected)
  if (!place) return null
  const { element, parent } = place
  const isStill = (one: Element) => one.parentElement === parent
  const [before, after] = [place.before.find(isStill) ?? null, place.after.find(isStill) ?? null]
  // What stands there now: something new, or what stood behind it
  const inPlace = before === null ? parent.firstElementChild : before.nextElementSibling
  if (element.matches('li, tr, [role="listitem"], [role="row"], [role="option"]')) {
    const entry = firstIn(inPlace, TAKES_FOCUS) ?? firstIn(before, TAKES_FOCUS)
    if (entry) return entry
  }
  const isNew: Element[] = []
  for (let at = inPlace; at !== null && at !== after; at = at.nextElementSibling) isNew.push(at)
  if ([inPlace, ...isNew].some((one) => firstIn(one, LOADS))) return null
  // Several headings: the page says with a `tabindex` which one gets the focus, also in what came behind the first thing
  const first = isNew[0] ?? null
  const marked = isNew.map((one) => firstIn(one, `${HEADING}[tabindex="-1"]`)).find((one) => one !== null)
  const came = marked ?? firstIn(first, `${WRONG}:not(:empty)`) ?? firstIn(first, HEADING)
  if (came) return came
  const above = [...area.querySelectorAll<HTMLElement>(`${HEADING}, ${TAKES_FOCUS}`)].filter((one) => isBefore(one, parent, before, after) && isShown(one) && !isWritten(one))
  const heading = above.findLastIndex((one) => one.matches(HEADING))
  return (heading >= 0 && above.length - heading <= NEAR ? above[heading] : above.at(-1)) ?? firstIn(area, HEADING)
}

/** A dialog keeps the focus of its own. */
const DIALOG = 'dialog, [role="dialog"], [role="alertdialog"]'

/** Keeps the focus inside `root`, and inside each dialog while it is open. After a dialog it is where it was before. Returns its end. */
export function keepFocusIn(root: HTMLElement): () => void {
  let last: Element | null = null
  /** Where the focus was last in `root` and in each open dialog, the newest at the end. */
  let trail: { area: Element; element: HTMLElement; places: Place[] }[] = []
  let timer: ReturnType<typeof setTimeout> | undefined
  const onFocus = ({ target }: FocusEvent) => {
    clearTimeout(timer)
    if (!(target instanceof HTMLElement)) return
    last = target
    const area = target.closest(DIALOG) ?? (root.contains(target) ? root : null)
    if (area) trail = [...trail.filter((one) => one.area !== area && one.area.isConnected), { area, element: target, places: placesOf(target, area) }]
  }
  const onKey = () => {
    clearTimeout(timer)
    standInFor(null)
  }
  const onPress = ({ target }: PointerEvent) => {
    onKey()
    if (!(target instanceof Node && last?.contains(target))) last = null
  }
  const find = (): HTMLElement | null => {
    const at = trail.findLast(({ area }) => area.isConnected && isShown(area))
    if (!at || !isFocusLost()) return null
    if (at.element.isConnected) return isShown(at.element) && !at.element.matches(':disabled') ? at.element : null
    const instead = insteadOf(at.places, at.area)
    if (instead?.matches(`${HEADING}, ${WRONG}`)) {
      if (!instead.hasAttribute('tabindex')) instead.tabIndex = -1
      instead.setAttribute(STAND_IN, '')
      instead.addEventListener('blur', () => instead.removeAttribute(STAND_IN), { once: true })
    }
    return instead && standInFor(instead)
  }
  const observer = new MutationObserver((changes) => {
    if (!last || !isFocusLost()) return
    // What is taken out and put in again, such as an entry that moves, has lost it too, and so has a view that was hidden while the next one
    // loaded and that is back because the person did not wait
    if (last.isConnected && !changes.some(({ removedNodes }) => [...removedNodes].some((node) => node.contains(last) || (node instanceof Element && node.matches(LOADS))))) return
    last = null
    clearTimeout(timer)
    timer = setTimeout(() => {
      // At once where it can be: on a page that is slow to draw, such as a long one in Safari, the next frame is half a second away
      const target = find()
      target?.focus({ preventScroll: true })
      if (target === null || document.activeElement !== target) focusSoon(find, { preventScroll: true })
    }, OWN_MS)
  })
  observer.observe(document.body, { childList: true, subtree: true })
  document.addEventListener('focusin', onFocus, true)
  document.addEventListener('keydown', onKey, true)
  document.addEventListener('pointerdown', onPress, true)
  return () => {
    clearTimeout(timer)
    observer.disconnect()
    document.removeEventListener('focusin', onFocus, true)
    document.removeEventListener('keydown', onKey, true)
    document.removeEventListener('pointerdown', onPress, true)
  }
}
