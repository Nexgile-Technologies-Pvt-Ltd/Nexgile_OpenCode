/**
 * What the side sheet shows, as a part of the address (UIK-2): `?sheet=<kind>:<id>`, such as `?sheet=item:SHOP-2`, beside
 * whatever else the list keeps in its query. So a copied link, a reload and a second tab show the same list with the
 * same sheet.
 *
 * - Opening it is a step in the browser's history: Back closes the sheet and Forward opens it again. Another row, or the
 *   neighbour in the list, takes the place of that step.
 * - `sheetSteps` in `history.state` counts the steps since the list, so the close button goes back over them: a list
 *   that was opened with a link to a sheet has none, and there only the parameter goes.
 * - Words that are not stored yet are asked about first (`guardLeaving` in the shell's router, which `SideSheet` calls).
 *
 * A list that writes its own filters into the query puts them through `keepSheet`, or the open sheet closes with the
 * next filter, and writes them again when the sheet changes: Back brings the query of before.
 */
import { useMemo } from 'react'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { leaving, navigateShell, normalisePath, useShellSearch } from '../../shell/router'

export const SHEET_PARAM = 'sheet'
export const SHEET_ID_MAX = 200
const KIND = /^[a-z][a-z-]{0,31}$/

/** One thing that a sheet can show: `kind` says which screen draws it, `id` is its key, number or id there. */
export interface SheetRef {
  kind: string
  id: string
}

/** `item:SHOP-2`: how the address, the rows (`data-sheet-link`) and the tests name it. */
export const sheetName = ({ kind, id }: SheetRef): string => `${kind}:${id}`

export function readSheetName(name: string | null | undefined): SheetRef | null {
  const at = name?.indexOf(':') ?? -1
  if (!name || at < 1) return null
  const [kind, id] = [name.slice(0, at), name.slice(at + 1).trim()]
  return KIND.test(kind) && id !== '' && id.length <= SHEET_ID_MAX ? { kind, id } : null
}

/** The sheet of a query (`location.search`), or null when there is none or it cannot be read. */
export const sheetOf = (search: string): SheetRef | null => readSheetName(new URLSearchParams(search).get(SHEET_PARAM))

/** `search` with this sheet, or with none. Everything else in it stays as it is written. */
export function withSheet(search: string, sheet: SheetRef | null): string {
  const parts = search.replace(/^\?/, '').split('&').filter((part) => part !== '' && part.split('=', 1)[0] !== SHEET_PARAM)
  if (sheet) parts.push(`${SHEET_PARAM}=${encodeURIComponent(sheetName(sheet)).replaceAll('%3A', ':')}`)
  return parts.length === 0 ? '' : `?${parts.join('&')}`
}

/** For a list that writes its own query: that query, with the sheet that is open now. */
export const keepSheet = (search: string): string => withSheet(search, sheetOf(window.location.search))

// ── going there ───────────────────────────────────────────────────────────────

const addressOf = (sheet: SheetRef | null): string => `${window.location.pathname}${withSheet(window.location.search, sheet)}${window.location.hash}`

function sheetSteps(): number {
  const steps = (window.history.state as { sheetSteps?: unknown } | null)?.sheetSteps
  return typeof steps === 'number' && Number.isInteger(steps) && steps > 0 ? steps : 0
}

/** Where the focus was when the sheet opened, if anywhere: it goes back there when the row of the sheet is not in the page. */
let opener: Element | null = null
export const sheetOpener = (): Element | null => opener

/** Whether `to` is this list with another thing of the same kind in its sheet: a sheet that keeps the words of each (`keepsText`) does not ask then. */
export function isPassingOn(to: string | undefined): boolean {
  const open = sheetOf(window.location.search)
  if (to === undefined || !open) return false
  const { pathname, search } = new URL(to, window.location.href)
  return normalisePath(pathname) === normalisePath(window.location.pathname) && sheetOf(search)?.kind === open.kind
}

/**
 * Opens a sheet. When one is open, the new one takes its place. With `isInside` it is a further step instead, for a
 * link inside of the sheet: Back leads to what the sheet showed before, and closing it leads to the list. `from` gets
 * the focus back instead of what has it now, for a sheet that opens from something that goes, such as a form, and for one
 * that goes with the person from thing to thing.
 */
export function openSheet(sheet: SheetRef, { isInside = false, from }: { isInside?: boolean; from?: Element | null } = {}): void {
  const open = sheetOf(window.location.search)
  if (open && sheetName(open) === sheetName(sheet)) return
  if (open && from) opener = from
  if (open && !isInside) return passTo(sheet)
  if (!open) opener = from ?? (isFocusLost() ? null : document.activeElement)
  navigateShell(addressOf(sheet), { state: { sheetSteps: sheetSteps() + 1 } })
}

/** The open sheet shows another thing, such as the neighbour in the list, without a new step in the history. */
export function passTo(sheet: SheetRef): void {
  navigateShell(addressOf(sheet), { replace: true })
}

/** Whether the sheet showed something else before, and Back leads there: somebody went on inside of it. */
export const cameFromInside = (): boolean => sheetSteps() > 1

/** The way back inside of a sheet: to what it showed before, or to `sheet` when it was opened right there, by a link or in another tab. */
export function backInSheet(sheet: SheetRef): void {
  if (cameFromInside() && window.history.length > 1) window.history.go(-1)
  else passTo(sheet)
}

/** A browser that has no such step (it forgot the history of the tab) says nothing at all. */
const STEP_WITHIN_MS = 1_000
let isClosing = false
/** Closes the sheet: back to the step of the list, whose address then says what the list shows now. */
export function closeSheet(): void {
  if (isClosing || sheetOf(window.location.search) === null) return
  leaving(() => {
    const [path, address, steps] = [normalisePath(window.location.pathname), addressOf(null), sheetSteps()]
    if (steps === 0 || window.history.length <= steps) return navigateShell(address, { replace: true })
    isClosing = true
    const arrived = () => {
      isClosing = false
      clearTimeout(late)
      window.removeEventListener('popstate', arrived)
      // Filters that were chosen while the sheet was open are not in the address of before
      if (normalisePath(window.location.pathname) === path) navigateShell(address, { replace: true })
    }
    const late = setTimeout(arrived, STEP_WITHIN_MS)
    window.addEventListener('popstate', arrived)
    window.history.go(-steps)
  })
}

/** Whether `at` is hidden by a sheet that its page makes room for (`makesRoom`), which then closes: somebody asked for what is there. */
export function closeSheetOver(at: Element | null): boolean {
  if (!at?.closest('[data-sheet-room]')) return false
  closeSheet()
  return true
}

/** The sheet of the address, or null. A page draws its `SideSheet` with it. */
export function useSheet(): SheetRef | null {
  const search = useShellSearch()
  return useMemo(() => sheetOf(search), [search])
}
