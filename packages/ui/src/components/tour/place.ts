/** Where things are on the page: whether a place can be seen, whether a dialog is open, and the corner in which the card hides nothing. */

const isSeen = (element: Element): boolean => {
  const { width, height } = element.getBoundingClientRect()
  // what only a screen reader finds is one pixel large
  return width > 1 && height > 1 && getComputedStyle(element).visibility !== 'hidden'
}

/** The first one that can be seen. */
export const seen = (selector: string): HTMLElement | null => [...document.querySelectorAll<HTMLElement>(selector)].find(isSeen) ?? null

export const hasDialog = (): boolean => seen('dialog[open], [role="dialog"], [role="alertdialog"]') !== null

/** Somebody is writing: a field has the focus with something in it, or a longer text stands in one. */
export const hasWords = (): boolean => {
  const { activeElement: now } = document
  if (now instanceof HTMLInputElement && now.value !== '' && !['checkbox', 'radio', 'button', 'submit'].includes(now.type)) return true
  return [...document.querySelectorAll('textarea')].some((field) => field.value.trim() !== '' && isSeen(field)) || (now instanceof HTMLElement && now.isContentEditable)
}

const FOCUSABLE = 'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, [tabindex="0"]'

/** Puts the focus on the place, or on the first thing in it that takes one, and gives that back. */
export function focusOn(place: HTMLElement): HTMLElement {
  const target = place.matches(FOCUSABLE) ? place : (place.querySelector<HTMLElement>(FOCUSABLE) ?? place)
  if (target === place && !place.matches(FOCUSABLE) && !place.hasAttribute('tabindex')) place.tabIndex = -1
  target.focus()
  return target
}

export interface Box {
  left: number
  top: number
  right: number
  bottom: number
}
export const CORNERS = ['bottom-end', 'bottom-start', 'top-end', 'top-start'] as const
export type Corner = (typeof CORNERS)[number]

/** How much of the second box the first one covers, from 0 to 1. What has no size is not covered. */
const covered = (a: Box, b: Box): number =>
  (Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top))) / ((b.right - b.left) * (b.bottom - b.top)) || 0

/** Whether the card only lies on the rim of a large place, in which nothing stands. */
const isRim = (a: Box, b: Box): boolean => covered(a, b) <= 0.05 && Math.min(Math.min(a.right, b.right) - Math.max(a.left, b.left), Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)) <= 24

interface Around {
  /** From the card to the window. */
  edge?: number
  /** How much the bar at the top takes. */
  top?: number
  /** Where the card is now: it stays while it covers nothing there. */
  first?: Corner
  isRightToLeft?: boolean
  /** The buttons, links and fields of the page. They are only asked for when the card has to go elsewhere. */
  controls?: () => readonly Box[]
}
/**
 * The corner in which the card covers none of these boxes, else the one in which it covers the least of them. The first box counts for more than all the
 * others together. Of several such corners, the one in which it lies on the fewest controls.
 */
export function freeCorner(card: { width: number; height: number }, boxes: readonly Box[], window: { width: number; height: number }, { edge = 16, top = 64, first = CORNERS[0], isRightToLeft = false, controls = () => [] }: Around = {}): Corner {
  const all = [first, ...CORNERS.filter((corner) => corner !== first)].map((corner) => {
    const isLeft = corner.endsWith('start') !== isRightToLeft
    const [left, up] = [isLeft ? edge : window.width - edge - card.width, corner.startsWith('top') ? top + edge : window.height - edge - card.height]
    const box = { left, top: up, right: left + card.width, bottom: up + card.height }
    const covers = boxes.reduce((sum, one, i) => sum + (isRim(box, one) ? 0 : covered(box, one)) * (i === 0 ? boxes.length + 1 : 1), 0)
    return { corner, box, covers }
  })
  const least = Math.min(...all.map(({ covers }) => covers))
  const free = all.filter(({ covers }) => covers === least)
  if (free[0]!.corner === first || free.length === 1) return free[0]!.corner
  const there = controls()
  const counted = free.map(({ corner, box }) => ({ corner, count: there.filter((one) => covered(box, one) > 0).length }))
  const fewest = Math.min(...counted.map(({ count }) => count))
  return counted.find(({ count }) => count === fewest)!.corner
}
