/**
 * How wide the side sheet is (UIK-2): half of the page, two thirds of it, or all of it. The person's choice is kept in
 * this browser; before the first choice a sheet has the width that suits what it shows.
 */
import { safeStorage } from '../agent/chat/drawer-state'

export const SHEET_WIDTHS = ['half', 'wide', 'full'] as const
export type SheetWidth = (typeof SHEET_WIDTHS)[number]

/** The part of the page, in percent. */
export const SHEET_PERCENT: Record<SheetWidth, number> = { half: 50, wide: 66, full: 100 }

/** Below this width of the page the sheet covers it, whatever was chosen. */
export const SHEET_BESIDE_MIN_PX = 900
/** Below this one it is a page of its own, with an arrow back. */
export const SHEET_PAGE_MAX_PX = 640

/** How the sheet stands: beside the list, over all of it, or as a page. */
export type SheetPlace = 'beside' | 'over' | 'page'
export function sheetPlace(pagePx: number): SheetPlace {
  if (pagePx < SHEET_PAGE_MAX_PX) return 'page'
  return pagePx < SHEET_BESIDE_MIN_PX ? 'over' : 'beside'
}

/** Beside a page it is never narrower than this (28rem, as in side-sheet.css). */
const SHEET_MIN_REM = 28
/** How wide the sheet is beside a page of `pagePx`. */
export function sheetPx(pagePx: number, width: SheetWidth, rem = typeof document === 'undefined' ? 16 : parseFloat(getComputedStyle(document.documentElement).fontSize) || 16): number {
  return Math.round(Math.max(SHEET_MIN_REM * rem, (pagePx * SHEET_PERCENT[width]) / 100))
}

const KEY = 'nexgile.specs.sheetWidth'

export function keptSheetWidth(storage: Pick<Storage, 'getItem'> | null = safeStorage()): SheetWidth | null {
  try {
    const kept = storage?.getItem(KEY)
    return SHEET_WIDTHS.find((width) => width === kept) ?? null
  } catch {
    return null
  }
}

export function keepSheetWidth(width: SheetWidth, storage: Pick<Storage, 'setItem'> | null = safeStorage()): void {
  try {
    storage?.setItem(KEY, width)
  } catch {
    // A full or blocked storage only loses the convenience
  }
}

/** The width that is nearest to where the edge was dragged. */
export const nearestWidth = (percent: number): SheetWidth => SHEET_WIDTHS.reduce((best, width) => (Math.abs(SHEET_PERCENT[width] - percent) < Math.abs(SHEET_PERCENT[best] - percent) ? width : best))

/** One step wider (`by` 1) or narrower (-1); at the end it stays. */
export const widthBeside = (width: SheetWidth, by: 1 | -1): SheetWidth => SHEET_WIDTHS[SHEET_WIDTHS.indexOf(width) + by] ?? width
/** A press on the edge: one step wider, and from the widest back to the first. */
export const widthAfter = (width: SheetWidth): SheetWidth => SHEET_WIDTHS[(SHEET_WIDTHS.indexOf(width) + 1) % SHEET_WIDTHS.length]!
