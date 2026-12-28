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

interface Around {
  /** From the card to the window. */
  edge?: number
  /** How much the bar at the top takes. */
  top?: number
  /** Where the card is now: it stays while it covers nothing there. */
  first?: Corner
  isRightToLeft?: boolean
}
/** The corner in which the card covers none of these boxes, else the one in which it covers the least of them. The first box counts twice. */
export function freeCorner(card: { width: number; height: number }, boxes: readonly Box[], window: { width: number; height: number }, { edge = 16, top = 64, first = CORNERS[0], isRightToLeft = false }: Around = {}): Corner {
  const corners = [first, ...CORNERS]
  const all = corners.map((corner) => {
    const isLeft = corner.endsWith('start') !== isRightToLeft
    const [left, up] = [isLeft ? edge : window.width - edge - card.width, corner.startsWith('top') ? top + edge : window.height - edge - card.height]
    return boxes.reduce((sum, box, i) => sum + covered({ left, top: up, right: left + card.width, bottom: up + card.height }, box) * (i === 0 ? 2 : 1), 0)
  })
  return corners[all.indexOf(Math.min(...all))]!
}
