/**
 * What the calls of the made-up Excel share (BAS-3, #1982; ACT-1, #2135): refusals, finding a sheet or a table, reading a range and writing into it.
 * The calls themselves are in `workbook-tables.ts` and `workbook-sheets.ts`, the sessions in `workbook.ts`.
 */
import { isRecord, type Answer } from '../core.ts'
import { GraphError, type GraphBase, type GraphCall } from './graph.ts'
import { calculate, typedIn, textOf, type Language } from './workbook-math.ts'
import { at as placeOfKey, copied, crosses, isSame, tableNamed } from './workbook-moves.ts'
import { withSheet } from './xlsx-chart.ts'
import { addressOf, addressShown, bodyOf, isWhole, cellKey, columnsOf, hiddenRows, placeOf, STYLE, type Cell, type Look, type Place, type Sheet, type Table, type Value, type Workbook } from './xlsx.ts'

/** The words of https://learn.microsoft.com/en-us/graph/workbook-error-codes: a code, and a second one that says what to do. */
export const excel = (status: number, code: string, inner: string, message: string, headers: Record<string, string> = {}) => new GraphError(status, code, message, { code: inner, message }, headers)
export const wrong = (message: string) => excel(400, 'badRequest', 'invalidArgument', message)
export const missing = (what: string) => excel(404, 'notFound', 'itemNotFound', `The requested resource doesn't exist: ${what}.`)
export const taken = () => excel(409, 'conflict', 'itemAlreadyExists', 'The resource being created already exists.')
export const notPlayed = (what: string) => excel(501, 'notImplemented', 'notImplementedUncategorized', `The made-up Excel does not play ${what.slice(0, 80)}.`)
export const hindered = (found: { why: 'table' | 'merged' | 'end'; what: string } | null) => {
  if (!found) return
  if (found.why === 'end') throw excel(400, 'badRequest', 'nonBlankCellOffSheet', "Microsoft Excel can't insert new cells because it would push non-empty cells off the end of the worksheet.")
  throw excel(409, 'conflict', 'insertDeleteConflict', `The insert or delete operation attempted resulted in a conflict: ${found.what} is only partly in the way.`)
}

export type Do = (book: Workbook, at: Record<string, string>, c: GraphCall) => Answer
export const EMPTY: Cell = { value: null, formula: null, format: null }
const MOST_SIGNS = 32_767
const COLORS: Record<string, string> = { black: '#000000', white: '#FFFFFF', red: '#FF0000', orange: '#FFA500', yellow: '#FFFF00', green: '#008000', blue: '#0000FF', gray: '#808080' }

export function kitOf(base: GraphBase, language: () => Language, now: () => number) {
  /** `option`: what the protection of a sheet can allow all the same. */
  function open(sheet: Sheet, option?: string): void {
    if (sheet.protection && !(option && sheet.protection.allows.includes(option))) throw excel(403, 'forbidden', 'accessDenied', `You cannot perform the requested operation: the worksheet ${JSON.stringify(sheet.name)} is protected.`)
  }
  /** Puts what is asked for into a cell and leaves the rest of it. */
  function set(sheet: Sheet, row: number, column: number, change: Partial<Omit<Cell, 'look'>> & { look?: Look }): void {
    const key = cellKey(row, column)
    const { look, ...rest } = { ...(sheet.cells.get(key) ?? EMPTY), ...change }
    const isPlain = !look || Object.values(look).every(one => one === undefined || one === false)
    if (rest.value === null && rest.formula === null && rest.format === null && isPlain) sheet.cells.delete(key)
    else sheet.cells.set(key, { ...rest, ...(!isPlain && { look: Object.fromEntries(Object.entries(look!).filter(([, one]) => one !== undefined && one !== false)) as Look }) })
  }
  /** As if a person typed it: "=…" is a formula, "0042" the number 42, and "'0042" the text 0042. */
  function typed(sheet: Sheet, row: number, column: number, value: unknown): void {
    if (value === null) return
    // only the first cell of a merged area holds something, and Excel says nothing about the others
    if (sheet.merged?.some(({ top, left, bottom, right }) => row >= top && row <= bottom && column >= left && column <= right && (row !== top || column !== left))) return
    const format = sheet.cells.get(cellKey(row, column))?.format ?? null
    const put = (value: Value, formula: string | null = null, shape = format) => set(sheet, row, column, { value, formula, format: shape })
    if (value === '') return put(null)
    if (typeof value === 'number' || typeof value === 'boolean') return put(value)
    if (typeof value !== 'string') throw wrong('A value is a text, a number, true, false or null.')
    if (value.length > MOST_SIGNS + (value.startsWith("'") ? 1 : 0)) throw wrong(`A cell holds at most ${MOST_SIGNS} characters.`)
    if (value.startsWith("'")) return put(value.slice(1))
    if (format === '@') return put(value)
    const isNumber = /^\s*[+-]?(\d+(\.\d*)?|\.\d+)(e[+-]?\d+)?\s*$/i.test(value)
    if (isNumber && language() === 'en') return put(Number(value))
    if (/^[=+-]./.test(value) && !isNumber) return put(null, formulaIn(value.startsWith('=') ? value : `=${value}`))
    const read = typedIn(value, language(), now)
    return put(read.value, null, format ?? read.format)
  }
  function formulaIn(formula: string): string {
    const bare = formula.replace(/"(?:[^"]|"")*"/g, '0').replace(/'(?:[^']|'')+'!/g, '')
    if (formula.length > 8192 || bare.includes('"') || bare.split('(').length !== bare.split(')').length || /[-+*/^&,(]\s*$/.test(bare) || /^=\s*$/.test(bare)) throw wrong('The argument is invalid or missing or has an incorrect format: this is no formula of Excel.')
    return formula
  }
  /** A grid of the size of the place; one value alone fills all of it. */
  function gridIn(value: unknown, place: Place, what: string): unknown[][] {
    const [height, width] = [place.bottom - place.top + 1, place.right - place.left + 1]
    // one formula for all cells goes in as with Ctrl+Enter, so its places move along: https://learn.microsoft.com/en-us/graph/api/resources/excel#single-input-copy
    if (!Array.isArray(value)) return Array.from({ length: height }, (_r, r) => Array.from({ length: width }, (_c, c) => (typeof value === 'string' && value.startsWith('=') ? copied(value, r, c) : value)))
    if (value.length !== height || value.some(row => !Array.isArray(row) || row.length !== width)) throw wrong(`The number of rows or columns in the input array doesn't match the size or dimensions of the range: ${what} has ${height} rows and ${width} columns.`)
    return value as unknown[][]
  }
  const grid = <T>(place: Place, one: (row: number, column: number) => T): T[][] => Array.from({ length: place.bottom - place.top + 1 }, (_r, r) => Array.from({ length: place.right - place.left + 1 }, (_c, c) => one(place.top + r, place.left + c)))
  const valueAt = (sheet: Sheet, row: number, column: number): Value => {
    const cell = sheet.cells.get(cellKey(row, column))
    return cell ? (cell.value ?? (cell.formula ? 0 : '')) : ''
  }
  const valuesAt = (sheet: Sheet, place: Place): Value[][] => grid(place, (row, column) => valueAt(sheet, row, column))
  /** All the same, or null. */
  const common = <T>(all: Iterable<T>): T | null => {
    const found = new Set(all)
    return found.size === 1 ? [...found][0]! : null
  }
  const TYPES: Record<string, (sheet: Sheet, place: Place) => unknown> = {
    values: valuesAt,
    formulas: (sheet, place) => grid(place, (row, column) => sheet.cells.get(cellKey(row, column))?.formula ?? valueAt(sheet, row, column)),
    numberFormat: (sheet, place) => grid(place, (row, column) => sheet.cells.get(cellKey(row, column))?.format ?? 'General'),
    text: (sheet, place) => grid(place, (row, column) => textOf(valueAt(sheet, row, column), sheet.cells.get(cellKey(row, column))?.format ?? null, language())),
    valueTypes: (sheet, place) => grid(place, (row, column) => {
      const value = valueAt(sheet, row, column)
      return value === '' ? 'Empty' : typeof value === 'number' ? 'Double' : typeof value === 'boolean' ? 'Boolean' : /^#[A-Z/0!?]+$/.test(String(value)) ? 'Error' : 'String'
    }),
  }
  /** Only what `$select` asks for is worked out: a column has a million cells. */
  function rangeShown(book: Workbook, sheet: Sheet, place: Place, select: string | null): Record<string, unknown> {
    const count = (place.bottom - place.top + 1) * (place.right - place.left + 1)
    const wanted = select?.split(',').map(name => name.trim()) ?? null
    const grids = Object.entries(TYPES).filter(([name]) => !wanted || wanted.includes(name) || (name === 'formulas' && wanted.includes('formulasLocal')))
    if (count > 5_000_000 && grids.length > 0 && !isWhole(place)) throw excel(400, 'badRequest', 'rangeExceedsLimit', 'The cell count in range has exceeded the maximum supported number.')
    const address = withSheet(sheet.name, addressShown(place))
    const hidden = new Set(book.tables.filter(one => one.sheet === sheet).flatMap(hiddenRows).filter(row => row >= place.top && row <= place.bottom))
    // "the response returned contains null for cell-level properties such as values, text, numberFormat, or formula"
    const held = Object.fromEntries(grids.map(([name, read]) => [name, isWhole(place) ? null : read(sheet, place)]))
    return {
      '@odata.type': '#microsoft.graph.workbookRange', address, addressLocal: address, cellCount: count, columnCount: place.right - place.left + 1, columnHidden: false, columnIndex: place.left, ...held, ...(held.formulas !== undefined && { formulasLocal: held.formulas }),
      hidden: hidden.size === place.bottom - place.top + 1, rowCount: place.bottom - place.top + 1, rowHidden: hidden.size === 0 ? false : hidden.size === place.bottom - place.top + 1 ? true : null, rowIndex: place.top,
    }
  }
  /** What is in use. `valuesOnly`: a cell that only has a colour does not count. */
  function usedIn(sheet: Sheet, valuesOnly: boolean): Place {
    let [top, left, bottom, right] = [Infinity, Infinity, 0, 0]
    for (const [key, cell] of sheet.cells) {
      if (valuesOnly && cell.value === null && cell.formula === null) continue
      const [row, column] = placeOfKey(key)
      ;[top, left, bottom, right] = [Math.min(top, row), Math.min(left, column), Math.max(bottom, row), Math.max(right, column)]
    }
    return top === Infinity ? { top: 0, left: 0, bottom: 0, right: 0 } : { top, left, bottom, right }
  }

  const sheetShown = (book: Workbook, sheet: Sheet) => ({ id: `{00000000-0001-0000-${String(book.sheets.indexOf(sheet)).padStart(4, '0')}-000000000000}`, name: sheet.name, position: book.sheets.indexOf(sheet), visibility: sheet.hidden ? 'Hidden' : 'Visible' })
  const tableShown = (table: Table) => ({ id: `{${String(table.id).padStart(8, '0')}-0000-4000-8000-000000000000}`, legacyId: String(table.id), name: table.name, style: table.style ?? STYLE, showHeaders: table.header, showTotals: table.totals, highlightFirstColumn: false, highlightLastColumn: false, showBandedColumns: false, showBandedRows: table.banded ?? true, showFilterButton: table.header })
  function sheetIn(book: Workbook, name: string): Sheet {
    const found = book.sheets.find(s => isSame(s.name, name) || isSame(sheetShown(book, s).id, name))
    if (!found) throw missing(`the worksheet ${JSON.stringify(name.slice(0, 80))}`)
    return found
  }
  function tableIn(book: Workbook, name: string, sheet: Sheet | null): Table {
    const found = book.tables.find(t => (!sheet || t.sheet === sheet) && (isSame(t.name, name) || isSame(tableShown(t).id, name) || String(t.id) === name))
    if (!found) throw missing(`the table ${JSON.stringify(name.slice(0, 80))}`)
    return found
  }
  function rangeIn(book: Workbook, address: string, sheet: Sheet | null): { sheet: Sheet; place: Place } {
    const found = /^(?:(?:'((?:[^']|'')+)'|([^'!]+))!)?([^!]+)$/.exec(address)
    const place = found && placeOf(found[3]!)
    if (!place) throw wrong(`${JSON.stringify(address.slice(0, 80))} is not an address such as A1:C3.`)
    const named = found[1]?.replaceAll("''", "'") ?? found[2]
    return { sheet: named === undefined ? (sheet ?? book.sheets[0]!) : sheetIn(book, named), place }
  }
  /** One call that reads a place, and one that writes into it. */
  const range = (find: (book: Workbook, at: Record<string, string>) => { sheet: Sheet; place: Place }): [Do, Do] => [
    (book, at, c) => {
      const { sheet, place } = find(book, at)
      return base.one(c, rangeShown(book, sheet, place, c.query.get('$select')))
    },
    (book, at, c) => {
      const { sheet, place } = find(book, at)
      const { values, formulas, numberFormat } = c.body
      if (values === undefined && formulas === undefined && numberFormat === undefined) throw wrong('values, formulas or numberFormat is what can be changed here.')
      // "Setting cell level properties (such as values, numberFormat, etc.) on unbounded Range is not allowed"
      if (isWhole(place)) throw wrong('Values and formats of numbers cannot be set for whole columns or rows.')
      open(sheet, values === undefined && formulas === undefined ? 'formatCells' : undefined)
      const grids = [numberFormat, values, formulas].map(value => (value === undefined ? null : gridIn(value, place, addressOf(place))))
      const heads = book.tables.filter(one => one.sheet === sheet && one.header && crosses(place, { ...one.place, bottom: one.place.top })).map(one => ({ table: one, before: columnsOf(one) }))
      for (const [i, rows] of grids.entries()) for (const [r, row] of (rows ?? []).entries()) for (const [n, value] of row.entries()) {
        const [y, x] = [place.top + r, place.left + n]
        if (i > 0) typed(sheet, y, x, value)
        else if (value !== null) set(sheet, y, x, { format: formatIn(value) })
      }
      for (const { table, before } of heads) headed(book, table, before)
      calculate(book, now)
      return base.one(c, rangeShown(book, sheet, place, c.query.get('$select')))
    },
  ]
  function formatIn(value: unknown): string | null {
    if (typeof value !== 'string' || value.length > 255 || value.replace(/\\./g, '').split('"').length % 2 === 0 || value.replace(/"[^"]*"|\\./g, '').split('[').length !== value.replace(/"[^"]*"|\\./g, '').split(']').length) throw wrong('This is no format of a number.')
    return value === '' || value === 'General' ? null : value
  }
  /** The names of the columns are texts, each one once: "Column1" for an empty cell. The formulas take a new name over. */
  function headed(book: Workbook, table: Table, before: readonly string[]): void {
    const { sheet, place: { top, left, right } } = table
    const names = new Set<string>()
    for (let column = left; column <= right; column++) {
      const value = valueAt(sheet, top, column)
      const wished = value === '' ? `Column${column - left + 1}` : String(value)
      let name = wished
      for (let n = 2; names.has(name.toLowerCase()); n++) name = `${wished}${n}`
      names.add(name.toLowerCase())
      if (value !== name) set(sheet, top, column, { value: name, formula: null })
    }
    for (const [i, name] of columnsOf(table).entries()) if (before[i] !== undefined && before[i] !== name) tableNamed(book, table.name, { column: before[i]!, to: name })
  }
  const list = (c: GraphCall, items: Record<string, unknown>[]): Answer => {
    const page = base.list(c, items, { usual: Math.max(1, items.length), most: 1_000_000 })
    // Excel names no next page: "use the $top and $skip query parameters to page through the results"
    if (isRecord(page.body)) delete page.body['@odata.nextLink']
    return page
  }
  function colorIn(value: unknown): string {
    const color = typeof value === 'string' ? (COLORS[value.toLowerCase()] ?? value) : ''
    if (!/^#[0-9A-F]{6}$/i.test(color)) throw wrong('A colour is "#RRGGBB" or the name of a colour of HTML.')
    return color.toUpperCase()
  }
  /** Rows of a table: none when the only one is empty, as in Excel. */
  function rowsOf(table: Table): number {
    const body = bodyOf(table)
    const count = body.bottom - body.top + 1
    return count === 1 && valuesAt(table.sheet, body)[0]!.every(value => value === '') ? 0 : count
  }
  return { base, language, now, open, set, typed, gridIn, grid, valueAt, valuesAt, common, rangeShown, usedIn, sheetShown, tableShown, sheetIn, tableIn, rangeIn, range, headed, list, colorIn, rowsOf }
}
export type Kit = ReturnType<typeof kitOf>

