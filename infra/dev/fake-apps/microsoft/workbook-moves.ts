/**
 * What happens to a workbook of the made-up Excel (ACT-1, #2135) when cells move: the formulas, names, tables, merged areas, charts and comments
 * go along, as in Excel. A place that is deleted leaves `#REF!` in the formulas that asked for it.
 *
 * - https://support.microsoft.com/en-us/office/insert-or-delete-cells-rows-and-columns-6f40e6e4-85af-45e0-b39d-65dd504a3246
 * - https://support.microsoft.com/en-us/office/switch-between-relative-absolute-and-mixed-references-dfec08cd-ae65-4f56-839e-5f0d8d0baca9
 */
import { sheetInAddress, withSheet } from './xlsx-chart.ts'
import { addressOf, cellKey, columnName, placeOf, type Cell, type Place, type Sheet, type Workbook } from './xlsx.ts'

export const ROWS = 1_048_576
export const COLUMNS = 16_384
export const crosses = (a: Place, b: Place): boolean => a.top <= b.bottom && b.top <= a.bottom && a.left <= b.right && b.left <= a.right
export const holds = (outer: Place, inner: Place): boolean => outer.top <= inner.top && outer.bottom >= inner.bottom && outer.left <= inner.left && outer.right >= inner.right
export const at = (key: string): [row: number, column: number] => key.split(',').map(Number) as [number, number]

// ── Formulas ────────────────────────────────────────────────────────────────────────────────────────────────────────

const SHEET = String.raw`(?:'(?:[^']|'')+'|[A-Za-z_\u00C0-\uFFFF][\w.\u00C0-\uFFFF]*)!`
const CELL = String.raw`\$?[A-Za-z]{1,3}\$?\d{1,7}`
const PIECES = new RegExp(String.raw`("(?:[^"]|"")*")|((?:[A-Za-z_\u00C0-\uFFFF][\w.\u00C0-\uFFFF]*)?\[(?:[^[\]]|\[[^\]]*\])*\])|(?<![\w.$])(${SHEET})?(${CELL}(?::${CELL})?|\$?[A-Za-z]{1,3}:\$?[A-Za-z]{1,3}|\$?\d{1,7}:\$?\d{1,7})(?![\w(.!])|(?<![\w.$])(${SHEET})?([A-Za-z_\\\u00C0-\uFFFF][\w.\u00C0-\uFFFF]*)(?![\w(!])`, 'g')

export interface Pieces {
  /** `sheet` is as it is written, with its `!`. */
  reference?: (sheet: string, reference: string) => string
  /** `Payments[Amount]` */
  table?: (written: string) => string
  name?: (sheet: string, name: string) => string
}
/** A formula with some of its parts written anew. Words in quotes stay as they are. */
export const rewritten = (formula: string, { reference, table, name }: Pieces): string =>
  formula.replace(PIECES, (all, text?: string, inTable?: string, sheet = '', place?: string, ofName = '', called?: string) => {
    if (text !== undefined) return all
    if (inTable !== undefined) return table?.(inTable) ?? all
    if (place !== undefined) return reference?.(sheet, place) ?? all
    return called === undefined || /^(TRUE|FALSE)$/i.test(called) ? all : (name?.(ofName, called) ?? all)
  })
const sheetOf = (written: string): string | null => (written === '' ? null : sheetInAddress(`${written}A1`).name)
export const isSame = (one: string, other: string): boolean => one.toLowerCase() === other.toLowerCase()

interface Corner { column: number; row: number; fixedColumn: boolean; fixedRow: boolean }
function cornerOf(text: string): Corner {
  const [, fixedColumn, column = '', fixedRow, row = ''] = /^(\$?)([A-Za-z]{1,3})(\$?)(\d+)$/.exec(text)!
  const place = placeOf(`${column}${row}`)
  return { column: place?.left ?? COLUMNS, row: place?.top ?? ROWS, fixedColumn: fixedColumn === '$', fixedRow: fixedRow === '$' }
}
const cornerText = ({ column, row, fixedColumn, fixedRow }: Corner) => `${fixedColumn ? '$' : ''}${columnName(column)}${fixedRow ? '$' : ''}${row + 1}`
const isCells = (reference: string) => new RegExp(`^${CELL}(?::${CELL})?$`).test(reference)

/** The formula as it stands in another cell: what has no `$` goes along. */
export const copied = (formula: string, down: number, right: number): string => rewritten(formula, {
  reference(sheet, reference) {
    if (!isCells(reference)) return sheet + reference
    const corners = reference.split(':').map(cornerOf).map(one => ({ ...one, row: one.row + (one.fixedRow ? 0 : down), column: one.column + (one.fixedColumn ? 0 : right) }))
    return corners.some(({ row, column }) => row < 0 || column < 0 || row >= ROWS || column >= COLUMNS) ? '#REF!' : sheet + corners.map(cornerText).join(':')
  },
})

/** Where a place is afterwards; null when it is gone. `along`: into which direction, `from` and `count`: the rows or columns that come (above 0) or go. */
interface Move { sheet: Sheet; band: Place; along: 'rows' | 'columns'; from: number; count: number }
function moved(place: Place, { band, along, from, count }: Move): Place | null {
  const isRows = along === 'rows'
  if (isRows ? place.left < band.left || place.right > band.right : place.top < band.top || place.bottom > band.bottom) return place
  let [first, last] = isRows ? [place.top, place.bottom] : [place.left, place.right]
  if (count > 0) {
    if (first >= from) first += count
    if (last >= from) last += count
  } else {
    const end = from - count
    if (first >= from && last < end) return null
    first = first >= end ? first + count : Math.min(first, from)
    last = last >= end ? last + count : Math.min(last, from - 1)
  }
  return isRows ? { ...place, top: first, bottom: last } : { ...place, left: first, right: last }
}
function movedReference(reference: string, move: Move): string {
  if (!isCells(reference)) return reference
  const [first, last] = reference.split(':').map(cornerOf) as [Corner, Corner?]
  const place = placeOf(reference)
  if (!place) return reference
  const to = moved(place, move)
  if (to === null) return '#REF!'
  const one = cornerText({ ...first, row: to.top, column: to.left })
  return last ? `${one}:${cornerText({ ...last, row: to.bottom, column: to.right })}` : one
}

/** Each formula of the workbook with its sheet, and the names. */
function everyFormula(book: Workbook, change: (formula: string, home: Sheet | null) => string): void {
  for (const sheet of book.sheets) for (const [key, cell] of sheet.cells) {
    if (cell.formula === null) continue
    const formula = change(cell.formula, sheet)
    if (formula !== cell.formula) sheet.cells.set(key, { ...cell, formula })
  }
  for (const name of book.names ?? []) name.value = change(name.value, name.sheet)
}

/** What stands in the way of a move: the words of Excel for it, or null. */
export type Hindered = { why: 'table' | 'merged' | 'end'; what: string } | null

function carry(book: Workbook, move: Move): Hindered {
  const { sheet, band, along, from, count } = move
  const isRows = along === 'rows'
  const touched = (place: Place): boolean => (isRows ? place.bottom >= from && place.left <= band.right && place.right >= band.left : place.right >= from && place.top <= band.bottom && place.bottom >= band.top)
  const isWhole = (place: Place): boolean => (isRows ? place.left >= band.left && place.right <= band.right : place.top >= band.top && place.bottom <= band.bottom)
  const table = book.tables.find(one => one.sheet === sheet && touched(one.place) && !isWhole(one.place))
  if (table) return { why: 'table', what: table.name }
  const merged = sheet.merged?.find(one => touched(one) && !isWhole(one))
  if (merged) return { why: 'merged', what: addressOf(merged) }
  const cells = [...sheet.cells].filter(([key]) => touched({ top: at(key)[0], bottom: at(key)[0], left: at(key)[1], right: at(key)[1] }))
  if (count > 0 && cells.some(([key, cell]) => at(key)[isRows ? 0 : 1] + count >= (isRows ? ROWS : COLUMNS) && (cell.value !== null || cell.formula !== null))) return { why: 'end', what: addressOf(band) }

  for (const [key] of cells) sheet.cells.delete(key)
  for (const [key, cell] of cells) {
    const [row, column] = at(key)
    const to = moved({ top: row, bottom: row, left: column, right: column }, move)
    if (to && to.bottom < ROWS && to.right < COLUMNS) sheet.cells.set(cellKey(to.top, to.left), cell)
  }
  everyFormula(book, (formula, home) => rewritten(formula, { reference: (written, reference) => (isSame(sheetOf(written) ?? home?.name ?? '', sheet.name) ? prefixed(written, movedReference(reference, move)) : written + reference) }))
  for (const one of book.tables) if (one.sheet === sheet) one.place = moved(one.place, move) ?? one.place
  if (sheet.merged) sheet.merged = sheet.merged.flatMap(place => moved(place, move) ?? [])
  for (const chart of book.sheets.flatMap(one => one.charts ?? [])) {
    const { name, rest } = sheetInAddress(chart.source)
    const place = name === sheet.name ? placeOf(rest) : null
    const to = place && moved(place, move)
    if (to) chart.source = withSheet(sheet.name, addressOf(to))
  }
  if (book.comments) book.comments = book.comments.flatMap(one => {
    const to = one.sheet === sheet ? moved(placeOf(one.at)!, move) : placeOf(one.at)
    return to ? [{ ...one, at: addressOf(to) }] : []
  })
  return null
}
const prefixed = (sheet: string, reference: string) => (reference === '#REF!' ? reference : sheet + reference)

/** Room at this place: what stood there goes down, or to the right. */
export const makeRoom = (book: Workbook, sheet: Sheet, place: Place, shift: 'Down' | 'Right'): Hindered =>
  carry(book, shift === 'Down' ? { sheet, band: { ...place, bottom: ROWS }, along: 'rows', from: place.top, count: place.bottom - place.top + 1 } : { sheet, band: { ...place, right: COLUMNS }, along: 'columns', from: place.left, count: place.right - place.left + 1 })
/** These cells go, and what stood below them, or to their right, comes in their place. */
export const closeUp = (book: Workbook, sheet: Sheet, place: Place, shift: 'Up' | 'Left'): Hindered =>
  carry(book, shift === 'Up' ? { sheet, band: { ...place, bottom: ROWS }, along: 'rows', from: place.top, count: -(place.bottom - place.top + 1) } : { sheet, band: { ...place, right: COLUMNS }, along: 'columns', from: place.left, count: -(place.right - place.left + 1) })

// ── Names ───────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Null as `name`: the sheet is gone. */
export function sheetNamed(book: Workbook, sheet: Sheet, name: string | null): void {
  const before = sheet.name
  const pieces = (written: string, rest: string) => (written === '' || !isSame(sheetOf(written)!, before) ? written + rest : name === null ? '#REF!' : withSheet(name, rest))
  everyFormula(book, formula => rewritten(formula, { reference: pieces, name: pieces }))
  for (const chart of book.sheets.flatMap(one => one.charts ?? [])) {
    const { name: of, rest } = sheetInAddress(chart.source)
    if (of !== null && isSame(of, before)) chart.source = name === null ? '' : withSheet(name, rest)
  }
  if (name !== null) {
    sheet.name = name
    return
  }
  book.sheets.splice(book.sheets.indexOf(sheet), 1)
  book.tables = book.tables.filter(one => one.sheet !== sheet)
  if (book.names) book.names = book.names.filter(one => one.sheet !== sheet)
  if (book.comments) book.comments = book.comments.filter(one => one.sheet !== sheet)
}
/** A new name of a table, or of one of its columns, in the formulas that use it. */
export function tableNamed(book: Workbook, table: string, change: { name: string } | { column: string; to: string }): void {
  const signs = (text: string) => text.replace(/['#[\]]/g, sign => `'${sign}`)
  everyFormula(book, formula => rewritten(formula, {
    table(written) {
      const cut = written.indexOf('[')
      const [of, rest] = [written.slice(0, cut), written.slice(cut)]
      if ('name' in change) return isSame(of, table) ? change.name + rest : written
      if (of !== '' && !isSame(of, table)) return written
      return of + rest.replace(/(\[@?)([^[\]]+)(?=\])/g, (all, open: string, column: string) => (isSame(column, signs(change.column)) ? open + signs(change.to) : all))
    },
  }))
}

// ── Order ───────────────────────────────────────────────────────────────────────────────────────────────────────────

/** The rows of a place in another order: `order[0]` is the row, counted in the place, that comes first. Formulas change as in a copy. */
export function reorder(sheet: Sheet, place: Place, order: readonly number[], isColumns = false): void {
  const taken = new Map<string, Cell>()
  for (const [to, from] of order.entries()) for (let i = 0; i <= (isColumns ? place.bottom - place.top : place.right - place.left); i++) {
    const [was, is] = isColumns ? [cellKey(place.top + i, place.left + from), cellKey(place.top + i, place.left + to)] : [cellKey(place.top + from, place.left + i), cellKey(place.top + to, place.left + i)]
    const cell = sheet.cells.get(was)
    if (cell) taken.set(is, cell.formula === null ? cell : { ...cell, formula: isColumns ? copied(cell.formula, 0, to - from) : copied(cell.formula, to - from, 0) })
  }
  for (let row = place.top; row <= place.bottom; row++) for (let column = place.left; column <= place.right; column++) {
    const cell = taken.get(cellKey(row, column))
    if (cell) sheet.cells.set(cellKey(row, column), cell)
    else sheet.cells.delete(cellKey(row, column))
  }
}
