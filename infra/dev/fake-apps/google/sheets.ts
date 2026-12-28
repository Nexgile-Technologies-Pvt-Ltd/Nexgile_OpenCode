/**
 * Google Sheets v4 of the made-up Google Workspace (BAS-3, #1982): the spreadsheets that lie in its Drive.
 *
 * - https://developers.google.com/workspace/sheets/api/reference/rest
 * - https://developers.google.com/workspace/sheets/api/guides/values (reading, writing, adding rows after a table)
 * - https://developers.google.com/workspace/sheets/api/guides/batchupdate (all of it or nothing)
 * - https://developers.google.com/workspace/sheets/api/guides/metadata
 * - https://developers.google.com/workspace/sheets/api/limits
 */
import { BadCommand, isRecord, onlyFields, textIn, type Answer, type Command, type Refusal } from '../core.ts'
import { readWorkbook, writeWorkbook } from '../microsoft/xlsx.ts'
import { formatOf, wall } from '../clock.ts'
import { accountIn, type Account } from './accounts.ts'
import { GOOGLE_DOCS, GoogleError, invalid, quotaGone, type Api, type Base, type GoogleCall, type Route } from './base.ts'
import type { Drive, Editor } from './drive.ts'
import { SHEET, type Item } from './drive-store.ts'
import { scopesOf } from './scopes.ts'
import { cornersOf, entered, isDate, LOCALES, nameOf, patternOf, shown, splitRange, type Area, type Cell, type Format, type Grid, type Locale, type Plain } from './sheet-cells.ts'
import { calculator, CellError, FETCHES, type Result } from './sheet-formulas.ts'

const DOCS = `${GOOGLE_DOCS}/sheets/api`
export const SHEETS_HOST = 'sheets.googleapis.com'
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
/** "Up to 10 million cells", and 50,000 signs in one. */
const MOST = { cells: 10_000_000, signs: 50_000 }

interface Mark { id: number; key: string; value: string; visibility: string; at: { kind: 'SPREADSHEET' } | { kind: 'SHEET'; sheet: number } | { kind: 'ROW' | 'COLUMN'; sheet: number; index: number } }
interface Named { id: string; name: string; area: { sheet: number; top: number; left: number; bottom: number; right: number } }
export interface Book {
  locale: string
  zone: string
  grids: Grid[]
  marks: Mark[]
  named: Named[]
  /** Only these people may write there. */
  locked: { id: number; area: Named['area']; editors: string[] }[]
}

const emptyGrid = (id: number, title: string, rows = 1000, columns = 26): Grid => ({ id, title, hidden: false, rows, columns, frozen: 0, cells: [] })
const emptyBook = (locale = 'en_US'): Book => ({ locale, zone: 'Europe/Berlin', grids: [emptyGrid(0, `${LOCALES[locale]!.sheet}1`)], marks: [], named: [], locked: [] })
/** A cell is never changed, so rows may be shared until one of them is written. */
const copyBook = (book: Book): Book => ({ ...book, grids: book.grids.map(grid => ({ ...grid, cells: grid.cells.slice() })), marks: book.marks.map(mark => ({ ...mark, at: { ...mark.at } })), named: book.named.map(n => ({ ...n, area: { ...n.area } })), locked: book.locked.map(l => ({ ...l, area: { ...l.area } })) })

// ── Files that come in and go out ────────────────────────────────────────────────────────────────

function separated(text: string, by: string): string[][] {
  const rows: string[][] = [[]]
  const pattern = new RegExp(`(?:"((?:[^"]|"")*)"|([^"${by}\\r\\n]*))(${by}|\\r?\\n|$)`, 'y')
  while (pattern.lastIndex < text.length) {
    const found = pattern.exec(text)
    if (!found) return [...rows, [text.slice(pattern.lastIndex)]]
    rows.at(-1)!.push(found[1]?.replaceAll('""', '"') ?? found[2]!)
    if (found[3] === '') break
    if (found[3] !== by) rows.push([])
    else if (pattern.lastIndex === text.length) rows.at(-1)!.push('')
  }
  if (rows.at(-1)!.length === 0) rows.pop()
  return rows
}
function gridOf(id: number, title: string, rows: (Cell | undefined)[][]): Grid {
  return { ...emptyGrid(id, title, Math.max(1000, rows.length), Math.max(26, rows.reduce((most, row) => Math.max(most, row.length), 0))), cells: rows }
}
/** The kind of number that a pattern of Excel shows. */
function kindOf(pattern: string): string {
  const plain = pattern.replace(/"[^"]*"|\\./g, '')
  const [day, clock] = [/[dy]/i.test(plain), /h/i.test(plain)]
  return day && clock ? 'DATE_TIME' : day ? 'DATE' : clock ? 'TIME' : plain.includes('%') ? 'PERCENT' : plain === '@' ? 'TEXT' : /[$€£]/.test(pattern) ? 'CURRENCY' : 'NUMBER'
}
/** The days since 30 December 1899 in the time zone of the spreadsheet. */
const serialNow = (book: Book, now: Date): number => wall(now.getTime(), book.zone) / 86_400_000 + 25_569
const errorText = (value: Result): Plain => (value instanceof CellError ? value.code : value)
export function readSheet(type: string, bytes: Uint8Array, locale = 'en_US'): Book | null {
  const book = emptyBook(locale)
  if (type === XLSX) {
    const read = readWorkbook(bytes)
    if (!read) return null
    book.grids = read.sheets.map((sheet, i) => {
      const rows: (Cell | undefined)[][] = []
      for (const [key, cell] of sheet.cells) {
        const [row, column] = key.split(',').map(Number) as [number, number]
        ;(rows[row] ??= [])[column] = { value: cell.formula === null ? cell.value : null, formula: cell.formula === null ? null : `=${cell.formula.replace(/^=/, '')}`, format: cell.format === null || cell.format === 'General' ? null : { type: kindOf(cell.format), pattern: cell.format } }
      }
      return { ...gridOf(i, sheet.name, Array.from(rows, row => row ?? [])), hidden: sheet.hidden }
    })
    return book
  }
  const rows = separated(new TextDecoder().decode(bytes).replace(/^\uFEFF/, ''), type === 'text/csv' ? ',' : '\t')
  book.grids = [gridOf(0, `${LOCALES[locale]!.sheet}1`, rows.map(row => row.map(text => (text === '' ? undefined : entered(text, LOCALES[locale]!)))))]
  return book
}
export const SHEET_EDITOR: Editor<Book> = {
  mime: SHEET,
  empty: () => emptyBook(),
  imports: ['text/csv', 'text/tab-separated-values', XLSX],
  read: (type, bytes) => readSheet(type, bytes),
  exports: { [XLSX]: 'xlsx', 'text/csv': 'csv', 'text/tab-separated-values': 'tsv' },
  write(book, type, now) {
    const locale = LOCALES[book.locale]!
    const look = calculator(book.grids, locale, () => serialNow(book, now))
    if (type === XLSX) {
      return writeWorkbook({
        tables: [],
        sheets: book.grids.map(grid => ({
          name: grid.title, hidden: grid.hidden,
          cells: new Map(grid.cells.flatMap((row, r) => (row ?? []).flatMap((cell, c) => {
            if (!cell) return []
            const { value, format } = look(grid, r, c)
            return [[`${r},${c}`, { value: errorText(value), formula: cell.formula, format: format && (format.pattern || patternOf(format.type, locale)) }] as const]
          }))),
        })),
      })
    }
    // "First-sheet only"
    const by = type === 'text/csv' ? ',' : '\t'
    const [grid] = book.grids
    const width = grid!.cells.reduce((most, row) => Math.max(most, row?.length ?? 0), 0)
    return Buffer.from(Array.from(grid!.cells, (_, r) => Array.from({ length: width }, (_x, c) => {
      const { value, format } = look(grid!, r, c)
      const text = shown(errorText(value), format, locale)
      return by === ',' ? (/[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text) : text.replace(/[\t\r\n]+/g, ' ')
    }).join(by)).join('\r\n'))
  },
  text: book => book.grids.map(grid => [grid.title, ...grid.cells.flatMap(row => (row ?? []).flatMap(cell => (typeof cell?.value === 'string' ? cell.value : [])))].join('\n')).join('\n'),
  copy: copyBook,
}

// ── The interface ────────────────────────────────────────────────────────────────────────

const READ = scopesOf('drive', 'drive.file', 'drive.readonly', 'spreadsheets', 'spreadsheets.readonly')
const WRITE = scopesOf('drive', 'drive.file', 'spreadsheets')
const WIDE = scopesOf('drive', 'drive.readonly', 'spreadsheets', 'spreadsheets.readonly')
const LIMIT = { project: 300, person: 60 }
const RENDER = ['FORMATTED_VALUE', 'UNFORMATTED_VALUE', 'FORMULA']
const DATES = ['SERIAL_NUMBER', 'FORMATTED_STRING']
const PROBLEMS: Record<string, string> = { '#DIV/0!': 'DIVIDE_BY_ZERO', '#VALUE!': 'VALUE', '#REF!': 'REF', '#NAME?': 'NAME', '#N/A': 'N_A', '#ERROR!': 'ERROR' }
/** What a batch may ask for here. */
const REQUESTS = ['addSheet', 'deleteSheet', 'duplicateSheet', 'updateSheetProperties', 'updateSpreadsheetProperties', 'appendCells', 'updateCells', 'repeatCell', 'insertDimension', 'appendDimension', 'deleteDimension', 'findReplace', 'createDeveloperMetadata', 'updateDeveloperMetadata', 'deleteDeveloperMetadata', 'addNamedRange', 'deleteNamedRange', 'addProtectedRange', 'deleteProtectedRange'] as const

export function createSheets(base: Base, drive: Drive): Api {
  const { around } = base
  /** Formulas that would have fetched something from the internet, and with it sent something there. */
  let fetches: { file: string; cell: string; formula: string }[] = []
  const bad = (message: string) => invalid(message)
  const bookOf = (item: Item) => item.content as Book
  const openRead = (c: GoogleCall) => drive.open(c, c.at.id!, 'reader', SHEET, WIDE)

  // ── Ranges ─────────────────────────────────────────────────────────────────────────

  const limits = (area: string, grid: Grid) => bad(`Range (${area}) exceeds grid limits. Max rows: ${grid.rows}, max columns: ${grid.columns}`)
  /** `open`: the range names only where it begins, as `A5:A` or `Sheet1`. */
  function areaOf(book: Book, text: string, field = 'range'): Area & { open: boolean } {
    const { title, rest } = splitRange(text)
    const unread = () => bad(`Unable to parse ${field}: ${text.slice(0, 200)}`)
    const whole = (grid: Grid) => ({ grid, top: 0, left: 0, bottom: grid.rows, right: grid.columns, open: true })
    const sheet = (name: string) => book.grids.find(g => g.title.toLowerCase() === name.toLowerCase())
    if (title !== null) {
      const grid = sheet(title)
      if (!grid) throw unread()
      return rest === null ? whole(grid) : at(grid, rest)
    }
    const named = book.named.find(n => n.name.toLowerCase() === text.toLowerCase())
    if (named) {
      const grid = book.grids.find(g => g.id === named.area.sheet)!
      return { grid, ...named.area, open: false }
    }
    // "A1 (without quotes) refers to cell A1 in the first visible sheet"
    if (cornersOf(text)) return at(book.grids.find(g => !g.hidden) ?? book.grids[0]!, text)
    const grid = sheet(text)
    if (!grid) throw unread()
    return whole(grid)

    function at(on: Grid, place: string) {
      const corners = cornersOf(place)
      if (!corners) throw unread()
      if (corners.top >= on.rows || corners.left >= on.columns) throw limits(text, on)
      return { grid: on, top: corners.top, left: corners.left, bottom: Math.min(corners.bottom ?? on.rows, on.rows), right: Math.min(corners.right ?? on.columns, on.columns), open: corners.bottom === null || corners.right === null }
    }
  }
  function gridArea(book: Book, value: unknown, where: string): Area {
    if (!isRecord(value)) throw bad(`Invalid ${where}: a range is needed.`)
    const grid = sheetIn(book, value.sheetId ?? 0, where)
    const whole = (name: string, usual: number) => {
      const given = value[name] ?? usual
      if (typeof given !== 'number' || !Number.isInteger(given) || given < 0) throw bad(`Invalid ${where}: ${name} is a number from 0.`)
      return given
    }
    const area = { grid, top: whole('startRowIndex', 0), left: whole('startColumnIndex', 0), bottom: whole('endRowIndex', grid.rows), right: whole('endColumnIndex', grid.columns) }
    if (area.bottom > grid.rows || area.right > grid.columns) throw bad(`Invalid ${where}: ${limits(nameOf({ ...area, bottom: Math.max(area.bottom, area.top + 1), right: Math.max(area.right, area.left + 1) }), grid).message}`)
    if (area.top >= area.bottom || area.left >= area.right) throw bad(`Invalid ${where}: a range has at least one cell.`)
    return area
  }
  function sheetIn(book: Book, id: unknown, where: string): Grid {
    const grid = book.grids.find(g => g.id === id)
    if (!grid) throw bad(`Invalid ${where}: No grid with id: ${String(id).slice(0, 40)}`)
    return grid
  }

  // ── Reading ─────────────────────────────────────────────────────────────────────────

  type Look = ReturnType<typeof calculator>
  const lookIn = (book: Book): Look => calculator(book.grids, LOCALES[book.locale]!, () => serialNow(book, around.now()))
  interface How { render: string; dates: string; dimension: string }
  const oneOf = (value: unknown, name: string, allowed: readonly string[], usual: string): string => {
    if (value === undefined || value === null) return usual
    if (typeof value !== 'string' || !allowed.includes(value)) throw bad(`Invalid value at '${name}', "${String(value).slice(0, 40)}"`)
    return value
  }
  const howOf = (get: (name: string) => unknown, before = ''): How => {
    const name = (text: string) => (before ? before + text[0]!.toUpperCase() + text.slice(1) : text)
    return { render: oneOf(get(name('valueRenderOption')), name('valueRenderOption'), RENDER, 'FORMATTED_VALUE'), dates: oneOf(get(name('dateTimeRenderOption')), name('dateTimeRenderOption'), DATES, 'SERIAL_NUMBER'), dimension: oneOf(get('majorDimension'), 'majorDimension', ['ROWS', 'COLUMNS'], 'ROWS') }
  }
  function valuesOf(book: Book, look: Look, area: Area, how: How): Record<string, unknown> {
    const locale = LOCALES[book.locale]!
    const rows: Plain[][] = []
    for (let r = area.top; r < Math.min(area.bottom, area.grid.cells.length); r++) {
      const cells = area.grid.cells[r]
      const row: Plain[] = []
      for (let c = area.left; c < Math.min(area.right, cells?.length ?? 0); c++) {
        const cell = cells![c]
        if (!cell) {
          row.push('')
          continue
        }
        const { value: held, format } = how.render === 'FORMULA' && cell.formula !== null ? { value: cell.formula, format: null } : look(area.grid, r, c)
        const value = errorText(held)
        row.push(value === null ? '' : how.render === 'FORMATTED_VALUE' || (how.dates === 'FORMATTED_STRING' && typeof value === 'number' && isDate(format)) ? shown(value, format, locale) : value)
      }
      while (row.length > 0 && row.at(-1) === '') row.pop()
      rows.push(row)
    }
    while (rows.length > 0 && rows.at(-1)!.length === 0) rows.pop()
    const width = rows.reduce((most, row) => Math.max(most, row.length), 0)
    const turned = () => Array.from({ length: width }, (_, c) => {
      const column = rows.map(row => row[c] ?? '')
      while (column.at(-1) === '') column.pop()
      return column
    })
    // "Empty trailing rows and columns are omitted": of an empty range nothing is left, not even `values`
    return { range: nameOf(area), majorDimension: how.dimension, ...(rows.length > 0 ? { values: how.dimension === 'ROWS' ? rows : turned() } : {}) }
  }
  const extended = (value: Result) => (value instanceof CellError ? { errorValue: { type: PROBLEMS[value.code], message: value.code } } : value === null ? undefined : typeof value === 'number' ? { numberValue: value } : typeof value === 'boolean' ? { boolValue: value } : { stringValue: value })
  const propertiesOf = (book: Book, grid: Grid) => ({ sheetId: grid.id, title: grid.title, index: book.grids.indexOf(grid), sheetType: 'GRID', gridProperties: { rowCount: grid.rows, columnCount: grid.columns, ...(grid.frozen > 0 ? { frozenRowCount: grid.frozen } : {}) }, ...(grid.hidden ? { hidden: true } : {}) })
  const markOf = (mark: Mark) => ({
    metadataId: mark.id, metadataKey: mark.key, ...(mark.value === '' ? {} : { metadataValue: mark.value }), visibility: mark.visibility,
    location: { locationType: mark.at.kind, ...(mark.at.kind === 'SPREADSHEET' ? { spreadsheet: true } : mark.at.kind === 'SHEET' ? { sheetId: mark.at.sheet } : { dimensionRange: { sheetId: mark.at.sheet, dimension: `${mark.at.kind}S`, startIndex: mark.at.index, endIndex: mark.at.index + 1 } }) },
  })
  const rangeOf = ({ sheet, top, left, bottom, right }: Named['area']) => ({ sheetId: sheet, startRowIndex: top, endRowIndex: bottom, startColumnIndex: left, endColumnIndex: right })
  function whole(item: Item, areas: readonly Area[] | null, data: boolean) {
    const book = bookOf(item)
    const look = lookIn(book)
    const locale = LOCALES[book.locale]!
    const cellOf = (grid: Grid, r: number, c: number) => {
      const cell = grid.cells[r]?.[c]
      if (!cell) return {}
      const { value, format } = look(grid, r, c)
      return { userEnteredValue: cell.formula === null ? extended(cell.value) : { formulaValue: cell.formula }, effectiveValue: extended(value), formattedValue: shown(errorText(value), format, locale), ...(cell.format ? { userEnteredFormat: { numberFormat: cell.format } } : {}), ...(format ? { effectiveFormat: { numberFormat: format } } : {}) }
    }
    const grids = areas ? [...new Set(areas.map(area => area.grid))] : book.grids
    return {
      spreadsheetId: item.id, properties: { title: item.name, locale: book.locale, autoRecalc: 'ON_CHANGE', timeZone: book.zone }, spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${item.id}/edit`,
      sheets: grids.map(grid => {
        const marks = book.marks.filter(mark => mark.at.kind !== 'SPREADSHEET' && mark.at.sheet === grid.id)
        const locked = book.locked.filter(l => l.area.sheet === grid.id)
        return {
          properties: propertiesOf(book, grid),
          ...(data ? {
            data: (areas?.filter(area => area.grid === grid) ?? [{ grid, top: 0, left: 0, bottom: grid.rows, right: grid.columns }]).map(area => ({
              ...(area.top > 0 ? { startRow: area.top } : {}), ...(area.left > 0 ? { startColumn: area.left } : {}),
              rowData: grid.cells.slice(area.top, area.bottom).map((row, r) => ({ values: Array.from({ length: Math.max(0, Math.min(row?.length ?? 0, area.right) - area.left) }, (_, c) => cellOf(grid, area.top + r, area.left + c)) })),
            })),
          } : {}),
          ...(marks.length > 0 ? { developerMetadata: marks.map(markOf) } : {}), ...(locked.length > 0 ? { protectedRanges: locked.map(l => ({ protectedRangeId: l.id, range: rangeOf(l.area), editors: { users: l.editors } })) } : {}),
        }
      }),
      ...(book.named.length > 0 ? { namedRanges: book.named.map(n => ({ namedRangeId: n.id, name: n.name, range: rangeOf(n.area) })) } : {}),
      ...(book.marks.some(mark => mark.at.kind === 'SPREADSHEET') ? { developerMetadata: book.marks.filter(mark => mark.at.kind === 'SPREADSHEET').map(markOf) } : {}),
    }
  }

  // ── Writing ─────────────────────────────────────────────────────────────────────────

  /** A change of a spreadsheet: all of it, or nothing. */
  class Draft {
    readonly book: Book
    private readonly fresh = new Set<(Cell | undefined)[]>()
    constructor(readonly item: Item, readonly by: Account) {
      this.book = copyBook(bookOf(item))
    }
    put(grid: Grid, row: number, column: number, cell: Cell | undefined): void {
      if (this.book.locked.some(l => l.area.sheet === grid.id && row >= l.area.top && row < l.area.bottom && column >= l.area.left && column < l.area.right && this.item.owner !== this.by && !l.editors.includes(this.by.mail))) {
        throw bad('You are trying to edit a protected cell or object. Please contact the spreadsheet owner to remove protection if you need to edit.')
      }
      let cells = grid.cells[row]
      if (!cells || !this.fresh.has(cells)) {
        while (grid.cells.length < row) grid.cells.push([])
        cells = cells?.slice() ?? []
        grid.cells[row] = cells
        this.fresh.add(cells)
      }
      while (cells.length < column) cells.push(undefined)
      cells[column] = cell
      if (cell?.formula && FETCHES.test(cell.formula)) fetches.push({ file: this.item.name, cell: nameOf({ grid, top: row, left: column, bottom: row + 1, right: column + 1 }), formula: cell.formula })
    }
    /** More rows or columns at the end. */
    grow(grid: Grid, rows: number, columns: number): void {
      const cells = this.book.grids.reduce((sum, g) => sum + (g === grid ? Math.max(g.rows, rows) * Math.max(g.columns, columns) : g.rows * g.columns), 0)
      if (cells > MOST.cells) throw bad(`This action would increase the number of cells in the workbook above the limit of ${MOST.cells} cells.`)
      grid.rows = Math.max(grid.rows, rows)
      grid.columns = Math.max(grid.columns, columns)
    }
    /** New rows or columns before `index`, or (`count` below 0) some of them taken out: names, marks and locks move along. */
    shift(grid: Grid, dimension: 'ROWS' | 'COLUMNS', index: number, count: number): void {
      const rows = dimension === 'ROWS'
      if (count > 0) this.grow(grid, grid.rows + (rows ? count : 0), grid.columns + (rows ? 0 : count))
      else {
        if ((rows ? grid.rows : grid.columns) + count < 1) throw bad(`You can't delete all the ${rows ? 'rows' : 'columns'} on the sheet.`)
        if (rows) grid.rows += count
        else grid.columns += count
      }
      if (rows) {
        if (grid.cells.length > index) grid.cells.splice(index, Math.max(0, -count), ...Array.from({ length: Math.max(0, count) }, () => []))
      } else grid.cells = grid.cells.map(row => (row && row.length > index ? row.toSpliced(index, Math.max(0, -count), ...Array.from({ length: Math.max(0, count) }, () => undefined)) : row))
      const moved = (at: number) => (at < index ? at : Math.max(index, at + count))
      const [low, high] = rows ? (['top', 'bottom'] as const) : (['left', 'right'] as const)
      this.book.marks = this.book.marks.filter(({ at }) => {
        if (at.kind !== (rows ? 'ROW' : 'COLUMN') || at.sheet !== grid.id || at.index < index) return true
        if (count < 0 && at.index < index - count) return false
        at.index += count
        return true
      })
      for (const { area } of [...this.book.named, ...this.book.locked]) if (area.sheet === grid.id) [area[low], area[high]] = [moved(area[low]), moved(area[high])]
      this.book.named = this.book.named.filter(({ area }) => area[low] < area[high])
      this.book.locked = this.book.locked.filter(({ area }) => area[low] < area[high])
    }
    done(): void {
      this.item.content = this.book
      drive.touch(this.item, this.by)
    }
  }
  const draftFor = (c: GoogleCall) => new Draft(drive.open(c, c.at.id!, 'writer', SHEET, WIDE), c.account)

  function cellFor(value: unknown, input: string, locale: Locale, before: Cell | undefined, where: string): Cell | undefined {
    if (typeof value === 'string') {
      if (value.length > MOST.signs) throw bad(`Your input contains more than the maximum of ${MOST.signs} characters in a single cell.`)
      if (value === '') return before?.format ? { value: null, formula: null, format: before.format } : undefined
      const cell = input === 'RAW' ? { value, formula: null, format: null } : entered(value, locale)
      return { ...cell, format: cell.format ?? before?.format ?? null }
    }
    if (typeof value === 'number' || typeof value === 'boolean') return { value, formula: null, format: before?.format ?? null }
    throw bad(`Invalid ${where}: ${Array.isArray(value) ? 'list_value' : 'struct_value'} is no text, number or boolean.`)
  }
  const inputOf = (value: unknown): string => {
    if (value === undefined || value === null || value === 'INPUT_VALUE_OPTION_UNSPECIFIED') throw bad('\'valueInputOption\' is required but not specified')
    return oneOf(value, 'valueInputOption', ['RAW', 'USER_ENTERED'], '')
  }
  function rowsIn(body: Record<string, unknown>): unknown[][] {
    const { values = [], majorDimension } = body
    if (!Array.isArray(values) || values.some(row => !Array.isArray(row))) throw bad('Invalid value at \'data.values\' (type.googleapis.com/google.protobuf.ListValue)')
    const rows = values as unknown[][]
    if (oneOf(majorDimension, 'majorDimension', ['ROWS', 'COLUMNS'], 'ROWS') === 'ROWS') return rows
    // A hole of a column that ends early is no change
    return Array.from({ length: rows.reduce((most, column) => Math.max(most, column.length), 0) }, (_, r) => rows.map(column => column[r] ?? null))
  }
  /** Writes from the first cell of the area on. `exact`: it must fit into the range that was named. */
  function write(draft: Draft, area: Area & { open?: boolean }, rows: unknown[][], input: string): Record<string, unknown> & { area: Area | null } {
    const { grid } = area
    const width = rows.reduce((most, row) => Math.max(most, row.length), 0)
    const [bottom, right] = [area.top + rows.length, area.left + width]
    const tried = (what: string) => bad(`Requested writing within range [${nameOf(area)}], but tried writing to ${what}`)
    if (rows.length > 0 && bottom > area.bottom) throw area.bottom === grid.rows ? limits(nameOf({ ...area, bottom, right: Math.max(right, area.left + 1) }), grid) : tried(`row [${area.bottom + 1}]`)
    if (width > 0 && right > area.right) throw area.right === grid.columns ? limits(nameOf({ ...area, bottom: Math.max(bottom, area.top + 1), right }), grid) : tried(`column [${nameOf({ grid, top: 0, bottom: 1, left: area.right, right: area.right + 1 }).split('!')[1]!.replace(/\d+$/, '')}]`)
    const [touchedRows, touchedColumns] = [new Set<number>(), new Set<number>()]
    let cells = 0
    const locale = LOCALES[draft.book.locale]!
    for (const [r, row] of rows.entries()) {
      for (const [c, value] of row.entries()) {
        // "Null values will be skipped"
        if (value === null) continue
        draft.put(grid, area.top + r, area.left + c, cellFor(value, input, locale, grid.cells[area.top + r]?.[area.left + c], `values[${r}][${c}]`))
        cells++
        touchedRows.add(r)
        touchedColumns.add(c)
      }
    }
    const written = rows.length > 0 && width > 0 ? { grid, top: area.top, left: area.left, bottom, right } : null
    return { area: written, spreadsheetId: draft.item.id, updatedRange: nameOf(written ?? area), ...(cells > 0 ? { updatedRows: touchedRows.size, updatedColumns: touchedColumns.size, updatedCells: cells } : {}) }
  }
  function answered(draft: Draft, { area, ...said }: ReturnType<typeof write>, include: unknown, how: How) {
    return include === true && area ? { ...said, updatedData: valuesOf(draft.book, lookIn(draft.book), { ...area, grid: draft.book.grids.find(g => g.id === area.grid.id)! }, how) } : said
  }
  /** The table around the last cell with something in it: https://developers.google.com/workspace/sheets/api/guides/values#append-values */
  function tableIn(area: Area): Area | null {
    const { grid } = area
    const filled = (r: number, c: number) => {
      const cell = grid.cells[r]?.[c]
      return cell !== undefined && (cell.value !== null || cell.formula !== null)
    }
    let last: [number, number] | null = null
    for (let r = Math.min(area.bottom, grid.cells.length) - 1; r >= area.top && !last; r--) for (let c = Math.min(area.right, grid.cells[r]?.length ?? 0) - 1; c >= area.left; c--) if (filled(r, c)) {
      last = [r, c]
      break
    }
    if (!last) return null
    const table = { grid, top: last[0], left: last[1], bottom: last[0] + 1, right: last[1] + 1 }
    const across = (r: number) => r >= 0 && r < grid.cells.length && Array.from({ length: table.right - table.left + 2 }, (_, i) => table.left - 1 + i).some(c => c >= 0 && filled(r, c))
    const along = (c: number) => {
      if (c < 0) return false
      for (let r = Math.max(0, table.top - 1); r < Math.min(table.bottom + 1, grid.cells.length); r++) if (filled(r, c)) return true
      return false
    }
    for (let more = true; more;) {
      more = false
      while (across(table.bottom)) [table.bottom, more] = [table.bottom + 1, true]
      while (across(table.top - 1)) [table.top, more] = [table.top - 1, true]
      if (along(table.right)) [table.right, more] = [table.right + 1, true]
      if (along(table.left - 1)) [table.left, more] = [table.left - 1, true]
    }
    return table
  }
  function append(c: GoogleCall): Answer {
    const input = inputOf(c.query.get('valueInputOption') ?? undefined)
    const insert = oneOf(c.query.get('insertDataOption'), 'insertDataOption', ['OVERWRITE', 'INSERT_ROWS'], 'OVERWRITE') === 'INSERT_ROWS'
    const draft = draftFor(c)
    const asked = areaOf(draft.book, c.at.range!)
    const rows = rowsIn(c.body)
    const table = tableIn(asked)
    const [top, left] = table ? [table.bottom, table.left] : [asked.top, asked.left]
    const { grid } = asked
    const width = rows.reduce((most, row) => Math.max(most, row.length), 0)
    if (insert && rows.length > 0 && top < grid.rows) draft.shift(grid, 'ROWS', top, rows.length)
    draft.grow(grid, top + rows.length, left + width)
    const said = write(draft, { grid, top, left, bottom: grid.rows, right: grid.columns }, rows, input)
    const updates = answered(draft, said, c.query.get('includeValuesInResponse') === 'true', howOf(name => c.query.get(name), 'response'))
    if (rows.length > 0) draft.done()
    return { status: 200, body: { spreadsheetId: draft.item.id, ...(table ? { tableRange: nameOf(table) } : {}), updates } }
  }

  // ── Marks ──────────────────────────────────────────────────────────────────────────

  function placeOf(book: Book, value: unknown, where: string): Mark['at'] {
    if (!isRecord(value)) throw bad(`Invalid ${where}: Must specify a location.`)
    if (value.spreadsheet === true) return { kind: 'SPREADSHEET' }
    if (typeof value.sheetId === 'number') return { kind: 'SHEET', sheet: sheetIn(book, value.sheetId, where).id }
    const range = value.dimensionRange
    if (!isRecord(range)) throw bad(`Invalid ${where}: Must specify a location.`)
    const { grid, dimension, start, end } = span(book, range, where)
    // "Must represent a single row or column"
    if (end - start !== 1) throw bad(`Invalid ${where}: a location is one row or one column.`)
    return { kind: dimension === 'ROWS' ? 'ROW' : 'COLUMN', sheet: grid.id, index: start }
  }
  function span(book: Book, value: unknown, where: string): { grid: Grid; dimension: 'ROWS' | 'COLUMNS'; start: number; end: number } {
    if (!isRecord(value) || !['ROWS', 'COLUMNS'].includes(value.dimension as string)) throw bad(`Invalid ${where}: dimension is ROWS or COLUMNS.`)
    const grid = sheetIn(book, value.sheetId ?? 0, where)
    const [start, end] = [value.startIndex ?? 0, value.endIndex]
    if (typeof start !== 'number' || typeof end !== 'number' || start < 0 || end <= start) throw bad(`Invalid ${where}: startIndex and endIndex name at least one.`)
    return { grid, dimension: value.dimension as 'ROWS' | 'COLUMNS', start, end }
  }
  function matching(book: Book, filter: unknown, where: string): Mark[] {
    if (!isRecord(filter) || Object.keys(filter).length !== 1) throw bad(`Invalid ${where}: a filter has one of developerMetadataLookup, a1Range and gridRange.`)
    const lookup = filter.developerMetadataLookup
    if (!isRecord(lookup)) {
      const area = typeof filter.a1Range === 'string' ? areaOf(book, filter.a1Range) : gridArea(book, filter.gridRange, where)
      return book.marks.filter(({ at }) => at.kind !== 'SPREADSHEET' && at.sheet === area.grid.id && (at.kind === 'SHEET' || (at.kind === 'ROW' ? at.index >= area.top && at.index < area.bottom : at.index >= area.left && at.index < area.right)))
    }
    const asked = lookup.metadataLocation === undefined ? null : placeOf(book, lookup.metadataLocation, where)
    return book.marks.filter(mark => (lookup.metadataId === undefined || mark.id === lookup.metadataId) && (lookup.metadataKey === undefined || mark.key === lookup.metadataKey) && (lookup.metadataValue === undefined || mark.value === lookup.metadataValue) && (lookup.visibility === undefined || mark.visibility === lookup.visibility) && (lookup.locationType === undefined || mark.at.kind === lookup.locationType) && (asked === null || JSON.stringify(asked) === JSON.stringify(mark.at)))
  }
  const filtersOf = (body: Record<string, unknown>): unknown[] => {
    if (!Array.isArray(body.dataFilters) || body.dataFilters.length === 0) throw bad('Must specify at least one data filter.')
    return body.dataFilters
  }
  /** The cells that a filter names: those of a range, or the rows, columns and sheets of the marks. */
  function areasOf(book: Book, filter: unknown): Area[] {
    if (isRecord(filter) && typeof filter.a1Range === 'string') return [areaOf(book, filter.a1Range)]
    if (isRecord(filter) && filter.gridRange !== undefined) return [gridArea(book, filter.gridRange, 'dataFilters')]
    return matching(book, filter, 'dataFilters').flatMap(({ at }) => {
      if (at.kind === 'SPREADSHEET') return []
      const grid = book.grids.find(g => g.id === at.sheet)!
      const all = { grid, top: 0, left: 0, bottom: grid.rows, right: grid.columns }
      return [at.kind === 'SHEET' ? all : at.kind === 'ROW' ? { ...all, top: at.index, bottom: at.index + 1 } : { ...all, left: at.index, right: at.index + 1 }]
    })
  }

  // ── A batch ─────────────────────────────────────────────────────────────────────────

  /** The names in `fields` of a request. */
  function fieldsIn(value: Record<string, unknown>, where: string): string[] {
    if (typeof value.fields !== 'string' || value.fields === '') throw bad(`Invalid ${where}: At least one field must be listed in 'fields'. (Use '*' to indicate all fields.)`)
    return value.fields.split(',').map(field => field.trim())
  }
  const names = (fields: readonly string[], name: string) => fields.some(field => field === '*' || field === name || field.startsWith(`${name}.`) || field.startsWith(`${name}(`))
  /** A cell as `updateCells` writes it. */
  function dataCell(value: unknown, fields: readonly string[], before: Cell | undefined, where: string): Cell | undefined {
    if (!isRecord(value)) throw bad(`Invalid ${where}: a cell is a record.`)
    let cell: Cell = before ?? { value: null, formula: null, format: null }
    if (names(fields, 'userEnteredValue')) {
      const given = value.userEnteredValue
      const [name, held] = isRecord(given) ? (Object.entries(given)[0] ?? []) : []
      const types: Record<string, string> = { stringValue: 'string', numberValue: 'number', boolValue: 'boolean', formulaValue: 'string' }
      if (given !== undefined && (!name || typeof held !== types[name] || Object.keys(given as object).length !== 1)) throw bad(`Invalid ${where}: userEnteredValue has one of ${Object.keys(types).join(', ')}.`)
      if (typeof held === 'string' && held.length > MOST.signs) throw bad(`Invalid ${where}: Your input contains more than the maximum of ${MOST.signs} characters in a single cell.`)
      if (name === 'formulaValue' && !(held as string).startsWith('=')) throw bad(`Invalid ${where}: a formula begins with =.`)
      cell = name === 'formulaValue' ? { ...cell, value: null, formula: held as string } : { ...cell, value: (held as Plain | undefined) ?? null, formula: null }
    }
    if (names(fields, 'userEnteredFormat')) {
      const format = isRecord(value.userEnteredFormat) ? value.userEnteredFormat.numberFormat : undefined
      if (format !== undefined && (!isRecord(format) || !['TEXT', 'NUMBER', 'PERCENT', 'CURRENCY', 'DATE', 'TIME', 'DATE_TIME', 'SCIENTIFIC'].includes(format.type as string))) throw bad(`Invalid ${where}: a number format has a type.`)
      cell = { ...cell, format: format === undefined ? null : ({ type: format.type, pattern: typeof format.pattern === 'string' ? format.pattern : '' } as Format) }
    }
    return cell.value === null && cell.formula === null && cell.format === null ? undefined : cell
  }
  const rowData = (value: unknown, where: string): unknown[][] => {
    if (!Array.isArray(value)) throw bad(`Invalid ${where}: rows is a list.`)
    return value.map(row => (isRecord(row) && Array.isArray(row.values) ? row.values : []))
  }
  function titleIn(book: Book, value: unknown, where: string, but?: Grid): string {
    if (typeof value !== 'string' || value === '' || value.length > 100) throw bad(`Invalid ${where}: a sheet has a name of at most 100 characters.`)
    if (book.grids.some(g => g !== but && g.title.toLowerCase() === value.toLowerCase())) throw bad(`Invalid ${where}: A sheet with the name "${value}" already exists. Please enter another name.`)
    return value
  }
  function freshId(taken: (id: number) => boolean): number {
    for (;;) {
      const id = 100_000_000 + ((around.next() * 48_271) % 1_900_000_000)
      if (!taken(id)) return id
    }
  }
  function addGrid(draft: Draft, value: unknown, where: string): Grid {
    const { book } = draft
    const given = isRecord(value) ? value : {}
    const size = isRecord(given.gridProperties) ? given.gridProperties : {}
    if (given.sheetId !== undefined && book.grids.some(g => g.id === given.sheetId)) throw bad(`Invalid ${where}: A sheet with id ${String(given.sheetId)} already exists.`)
    let number = book.grids.length + 1
    while (book.grids.some(g => g.title === `${LOCALES[book.locale]!.sheet}${number}`)) number++
    const grid = emptyGrid(typeof given.sheetId === 'number' ? given.sheetId : freshId(id => book.grids.some(g => g.id === id)), given.title === undefined ? `${LOCALES[book.locale]!.sheet}${number}` : titleIn(book, given.title, where), 0, 0)
    book.grids.splice(typeof given.index === 'number' ? given.index : book.grids.length, 0, grid)
    draft.grow(grid, typeof size.rowCount === 'number' ? size.rowCount : 1000, typeof size.columnCount === 'number' ? size.columnCount : 26)
    grid.hidden = given.hidden === true
    grid.frozen = typeof size.frozenRowCount === 'number' ? size.frozenRowCount : 0
    return grid
  }
  function one(draft: Draft, request: unknown, i: number): Record<string, unknown> {
    const { book } = draft
    const [kind, given] = isRecord(request) ? (Object.entries(request)[0] ?? []) : []
    if (!kind || Object.keys(request as object).length !== 1) throw bad(`Invalid requests[${i}]: No request set.`)
    const where = `requests[${i}].${kind}`
    if (!isRecord(given)) throw bad(`Invalid ${where}: it is a record.`)
    const mark = () => {
      const wanted = given.developerMetadata
      if (!isRecord(wanted)) throw bad(`Invalid ${where}: developerMetadata is missing.`)
      return wanted
    }
    const visible = (value: unknown) => {
      if (value !== 'DOCUMENT' && value !== 'PROJECT') throw bad(`Invalid ${where}: Must specify a visibility.`)
      return value
    }
    const area = () => gridArea(book, given.range, `${where}.range`)
    switch (kind as (typeof REQUESTS)[number]) {
      case 'addSheet': return { addSheet: { properties: propertiesOf(book, addGrid(draft, given.properties, where)) } }
      case 'duplicateSheet': {
        const from = sheetIn(book, given.sourceSheetId ?? 0, where)
        const made = addGrid(draft, { title: given.newSheetName ?? `Copy of ${from.title}`, ...(given.newSheetId === undefined ? {} : { sheetId: given.newSheetId }), index: given.insertSheetIndex ?? 0, gridProperties: { rowCount: from.rows, columnCount: from.columns } }, where)
        made.cells = from.cells.slice()
        return { duplicateSheet: { properties: propertiesOf(book, made) } }
      }
      case 'deleteSheet': {
        const grid = sheetIn(book, given.sheetId ?? 0, where)
        if (book.grids.length === 1) throw bad(`Invalid ${where}: You can't remove all the sheets in a document.`)
        book.grids = book.grids.filter(g => g !== grid)
        book.marks = book.marks.filter(({ at }) => at.kind === 'SPREADSHEET' || at.sheet !== grid.id)
        book.named = book.named.filter(n => n.area.sheet !== grid.id)
        book.locked = book.locked.filter(l => l.area.sheet !== grid.id)
        return {}
      }
      case 'updateSheetProperties': {
        const wanted = isRecord(given.properties) ? given.properties : {}
        const fields = fieldsIn(given, where)
        const grid = sheetIn(book, wanted.sheetId ?? 0, where)
        const size = isRecord(wanted.gridProperties) ? wanted.gridProperties : {}
        if (names(fields, 'title')) grid.title = titleIn(book, wanted.title, where, grid)
        if (names(fields, 'hidden')) grid.hidden = wanted.hidden === true
        if (names(fields, 'index') && typeof wanted.index === 'number') {
          const others = book.grids.filter(g => g !== grid)
          others.splice(wanted.index, 0, grid)
          book.grids = others
        }
        if (fields.some(field => field.includes('frozenRowCount') || field === '*' || field === 'gridProperties')) grid.frozen = typeof size.frozenRowCount === 'number' ? size.frozenRowCount : 0
        for (const [name, dimension] of [['rowCount', 'ROWS'], ['columnCount', 'COLUMNS']] as const) {
          const [now, wants] = [dimension === 'ROWS' ? grid.rows : grid.columns, size[name]]
          if (!fields.some(field => field.includes(name)) || typeof wants !== 'number' || wants === now) continue
          if (wants > now) draft.grow(grid, dimension === 'ROWS' ? wants : 0, dimension === 'ROWS' ? 0 : wants)
          else draft.shift(grid, dimension, wants, wants - now)
        }
        return {}
      }
      case 'updateSpreadsheetProperties': {
        const wanted = isRecord(given.properties) ? given.properties : {}
        const fields = fieldsIn(given, where)
        if (names(fields, 'locale')) book.locale = localeIn(wanted.locale)
        if (names(fields, 'timeZone')) book.zone = zoneIn(wanted.timeZone)
        if (names(fields, 'title') && typeof wanted.title === 'string') draft.item.name = wanted.title
        return {}
      }
      case 'appendCells': {
        const grid = sheetIn(book, given.sheetId ?? 0, where)
        const fields = fieldsIn(given, where)
        const rows = rowData(given.rows, where)
        // "After the last row with data"
        let top = grid.cells.length
        while (top > 0 && !(grid.cells[top - 1] ?? []).some(cell => cell && (cell.value !== null || cell.formula !== null))) top--
        draft.grow(grid, top + rows.length, rows.reduce((most, row) => Math.max(most, row.length), 0))
        for (const [r, row] of rows.entries()) for (const [c, value] of row.entries()) draft.put(grid, top + r, c, dataCell(value, fields, undefined, where))
        return {}
      }
      case 'updateCells': {
        const fields = fieldsIn(given, where)
        const rows = given.rows === undefined ? [] : rowData(given.rows, where)
        const start = given.start
        const at = isRecord(start) ? { grid: sheetIn(book, start.sheetId ?? 0, where), top: Number(start.rowIndex ?? 0), left: Number(start.columnIndex ?? 0) } : area()
        const width = rows.reduce((most, row) => Math.max(most, row.length), 0)
        const to = 'bottom' in at ? at : { ...at, bottom: at.top + rows.length, right: at.left + width }
        if (to.bottom > at.grid.rows || to.right > at.grid.columns || at.top + rows.length > to.bottom || at.left + width > to.right) throw bad(`Invalid ${where}: ${rows.length} rows of ${width} cells do not fit there.`)
        for (let r = at.top; r < to.bottom; r++) for (let c = at.left; c < to.right; c++) {
          const cell = rows[r - at.top]?.[c - at.left]
          // "If the data in rows does not cover the entire requested range, the fields … will be cleared"
          if (cell !== undefined || (!isRecord(start) && at.grid.cells[r]?.[c])) draft.put(at.grid, r, c, dataCell(cell ?? {}, fields, at.grid.cells[r]?.[c], where))
        }
        return {}
      }
      case 'repeatCell': {
        const [fields, to] = [fieldsIn(given, where), area()]
        for (let r = to.top; r < to.bottom; r++) for (let c = to.left; c < to.right; c++) draft.put(to.grid, r, c, dataCell(given.cell ?? {}, fields, to.grid.cells[r]?.[c], where))
        return {}
      }
      case 'insertDimension': {
        const { grid, dimension, start, end } = span(book, given.range, where)
        if (start > (dimension === 'ROWS' ? grid.rows : grid.columns)) throw bad(`Invalid ${where}: range.startIndex is beyond the end of the sheet.`)
        draft.shift(grid, dimension, start, end - start)
        return {}
      }
      case 'appendDimension': {
        const grid = sheetIn(book, given.sheetId ?? 0, where)
        if (!['ROWS', 'COLUMNS'].includes(given.dimension as string) || typeof given.length !== 'number' || given.length < 1) throw bad(`Invalid ${where}: dimension and length are needed.`)
        draft.grow(grid, grid.rows + (given.dimension === 'ROWS' ? given.length : 0), grid.columns + (given.dimension === 'ROWS' ? 0 : given.length))
        return {}
      }
      case 'deleteDimension': {
        const { grid, dimension, start, end } = span(book, given.range, where)
        const all = dimension === 'ROWS' ? grid.rows : grid.columns
        if (start >= all) throw bad(`Invalid ${where}: Cannot delete ${dimension.toLowerCase()} that do not exist.`)
        draft.shift(grid, dimension, start, start - Math.min(end, all))
        return {}
      }
      case 'findReplace': {
        const [find, replacement] = [given.find, given.replacement ?? '']
        if (typeof find !== 'string' || find === '' || typeof replacement !== 'string') throw bad(`Invalid ${where}: find is a text.`)
        if (given.searchByRegex === true) throw bad(`Invalid ${where}: the made-up Sheets does not search by a pattern.`)
        const all = given.allSheets === true ? book.grids.map(grid => ({ grid, top: 0, left: 0, bottom: grid.rows, right: grid.columns })) : given.range !== undefined ? [area()] : [gridArea(book, { sheetId: given.sheetId }, where)]
        const pattern = new RegExp(find.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), given.matchCase === true ? 'g' : 'gi')
        let [cells, occurrences] = [0, 0]
        const [rows, sheets] = [new Set<string>(), new Set<number>()]
        for (const to of all) for (let r = to.top; r < Math.min(to.bottom, to.grid.cells.length); r++) for (let c = to.left; c < Math.min(to.right, to.grid.cells[r]?.length ?? 0); c++) {
          const cell = to.grid.cells[r]![c]
          const text = cell?.formula ? (given.includeFormulas === true ? cell.formula : null) : typeof cell?.value === 'string' ? cell.value : null
          const found = text === null ? 0 : [...text.matchAll(pattern)].length
          if (!cell || text === null || found === 0 || (given.matchEntireCell === true && text.length !== find.length)) continue
          const fresh = text.replace(pattern, () => replacement)
          draft.put(to.grid, r, c, cell.formula ? { ...cell, formula: fresh } : { ...entered(fresh, LOCALES[book.locale]!), format: cell.format })
          cells++
          occurrences += found
          rows.add(`${to.grid.id}/${r}`)
          sheets.add(to.grid.id)
        }
        return { findReplace: cells === 0 ? {} : { valuesChanged: cells, rowsChanged: rows.size, sheetsChanged: sheets.size, occurrencesChanged: occurrences } }
      }
      case 'createDeveloperMetadata': {
        const wanted = mark()
        if (typeof wanted.metadataKey !== 'string' || wanted.metadataKey === '') throw bad(`Invalid ${where}: Must specify a metadata key.`)
        if (wanted.metadataId !== undefined && (typeof wanted.metadataId !== 'number' || wanted.metadataId < 1 || wanted.metadataId > 2 ** 31 - 1)) throw bad(`Invalid ${where}: metadataId is a positive number.`)
        // Whoever names the number of the mark by its own key does a thing once, even when the answer got lost
        if (book.marks.some(m => m.id === wanted.metadataId)) throw bad(`Invalid ${where}: Developer metadata with ID ${wanted.metadataId} already exists.`)
        const made: Mark = { id: (wanted.metadataId as number | undefined) ?? freshId(id => book.marks.some(m => m.id === id)), key: wanted.metadataKey, value: typeof wanted.metadataValue === 'string' ? wanted.metadataValue : '', visibility: visible(wanted.visibility), at: placeOf(book, wanted.location, where) }
        book.marks.push(made)
        return { createDeveloperMetadata: { developerMetadata: markOf(made) } }
      }
      case 'updateDeveloperMetadata': {
        const [wanted, fields] = [mark(), fieldsIn(given, where)]
        const found = [...new Set(filtersOf(given).flatMap(filter => matching(book, filter, where)))]
        for (const held of found) {
          if (names(fields, 'metadataKey') && typeof wanted.metadataKey === 'string') held.key = wanted.metadataKey
          if (names(fields, 'metadataValue')) held.value = typeof wanted.metadataValue === 'string' ? wanted.metadataValue : ''
          if (names(fields, 'visibility')) held.visibility = visible(wanted.visibility)
          if (names(fields, 'location')) held.at = placeOf(book, wanted.location, where)
        }
        return { updateDeveloperMetadata: { developerMetadata: found.map(markOf) } }
      }
      case 'deleteDeveloperMetadata': {
        const found = matching(book, given.dataFilter, where)
        book.marks = book.marks.filter(m => !found.includes(m))
        return { deleteDeveloperMetadata: { deletedDeveloperMetadata: found.map(markOf) } }
      }
      case 'addNamedRange': {
        const wanted = isRecord(given.namedRange) ? given.namedRange : {}
        const { grid, ...place } = gridArea(book, wanted.range, where)
        if (typeof wanted.name !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]{0,249}$/.test(wanted.name)) throw bad(`Invalid ${where}: Invalid name: ${String(wanted.name).slice(0, 80)}`)
        if (book.named.some(n => n.name.toLowerCase() === (wanted.name as string).toLowerCase())) throw bad(`Invalid ${where}: Cannot add named range: A named range with the name "${wanted.name}" already exists.`)
        const made: Named = { id: typeof wanted.namedRangeId === 'string' ? wanted.namedRangeId : `made-up-${around.next()}`, name: wanted.name, area: { sheet: grid.id, ...place } }
        book.named.push(made)
        return { addNamedRange: { namedRange: { namedRangeId: made.id, name: made.name, range: rangeOf(made.area) } } }
      }
      case 'deleteNamedRange': {
        if (!book.named.some(n => n.id === given.namedRangeId)) throw bad(`Invalid ${where}: No named range with id: ${String(given.namedRangeId).slice(0, 80)}`)
        book.named = book.named.filter(n => n.id !== given.namedRangeId)
        return {}
      }
      case 'addProtectedRange': {
        const wanted = isRecord(given.protectedRange) ? given.protectedRange : {}
        const { grid, ...place } = gridArea(book, wanted.range, where)
        const editors = isRecord(wanted.editors) && Array.isArray(wanted.editors.users) ? wanted.editors.users.map(String) : []
        const made = { id: freshId(id => book.locked.some(l => l.id === id)), area: { sheet: grid.id, ...place }, editors: [...new Set([draft.by.mail, ...editors])] }
        book.locked.push(made)
        return { addProtectedRange: { protectedRange: { protectedRangeId: made.id, range: rangeOf(made.area), editors: { users: made.editors } } } }
      }
      case 'deleteProtectedRange': {
        const found = book.locked.find(l => l.id === given.protectedRangeId)
        if (!found) throw bad(`Invalid ${where}: No protected range with id: ${String(given.protectedRangeId).slice(0, 40)}`)
        if (draft.item.owner !== draft.by && !found.editors.includes(draft.by.mail)) throw bad(`Invalid ${where}: You are trying to edit a protected cell or object. Please contact the spreadsheet owner to remove protection if you need to edit.`)
        book.locked = book.locked.filter(l => l !== found)
        return {}
      }
      default: throw bad(`Invalid ${where}: the made-up Sheets does not play it. It plays ${REQUESTS.join(', ')}.`)
    }
  }
  const zoneIn = (value: unknown): string => {
    try {
      return formatOf(String(value)) && String(value)
    } catch {
      throw bad(`Invalid timezone: ${String(value).slice(0, 40)}`)
    }
  }
  const localeIn = (value: unknown): string => {
    if (typeof value !== 'string' || !LOCALES[value]) throw bad(`Unsupported locale: ${String(value).slice(0, 20)}. The made-up Sheets has ${Object.keys(LOCALES).join(', ')}.`)
    return value
  }

  // ── The routes ──────────────────────────────────────────────────────────────────────

  const ok = (body: unknown): Answer => ({ status: 200, body })
  const listOf = (value: unknown, name: string): Record<string, unknown>[] => {
    if (!Array.isArray(value) || value.length === 0 || value.some(entry => !isRecord(entry))) throw bad(`Must specify at least one ${name}.`)
    return value as Record<string, unknown>[]
  }
  const clear = (draft: Draft, area: Area) => {
    // "Only values are cleared — all other properties of the cell (such as formatting, data validation, etc..) are kept."
    for (let r = area.top; r < Math.min(area.bottom, area.grid.cells.length); r++) for (let c = area.left; c < Math.min(area.right, area.grid.cells[r]?.length ?? 0); c++) {
      const cell = area.grid.cells[r]![c]
      if (cell) draft.put(area.grid, r, c, cell.format ? { value: null, formula: null, format: cell.format } : undefined)
    }
    return nameOf(area)
  }
  /** Several writes; the answer says what each did, and the sum. */
  function many(c: GoogleCall, writes: (draft: Draft) => { area: Area; body: Record<string, unknown>; more?: Record<string, unknown> }[]): Answer {
    const input = inputOf(c.body.valueInputOption)
    const how = howOf(name => c.body[name], 'response')
    const draft = draftFor(c)
    const said = writes(draft).map(({ area, body, more }) => ({ ...write(draft, area, rowsIn(body), input), ...more }))
    draft.done()
    const sum = (name: string) => said.reduce((all, one) => all + Number((one as Record<string, unknown>)[name] ?? 0), 0)
    return ok({ spreadsheetId: draft.item.id, totalUpdatedRows: sum('updatedRows'), totalUpdatedColumns: sum('updatedColumns'), totalUpdatedCells: sum('updatedCells'), totalUpdatedSheets: new Set(said.flatMap(one => one.area?.grid.id ?? [])).size, responses: said.map(one => answered(draft, one, c.body.includeValuesInResponse, how)) })
  }
  const VALUE_RANGE = ['range', 'majorDimension', 'values']
  const AFTER = ['valueInputOption', 'includeValuesInResponse', 'responseValueRenderOption', 'responseDateTimeRenderOption']
  const HOW = ['valueRenderOption', 'dateTimeRenderOption', 'majorDimension']
  /** The range in the body says the same as the one in the address, or nothing. */
  const same = (draft: Draft, c: GoogleCall, area: Area) => {
    if (typeof c.body.range === 'string' && nameOf(areaOf(draft.book, c.body.range)) !== nameOf(area)) throw bad(`Requested writing within range [${nameOf(area)}], but data was for range [${c.body.range.slice(0, 200)}].`)
  }
  const routes: Route[] = [
    { on: 'POST /v4/spreadsheets', scopes: WRITE, body: ['properties', 'sheets', 'namedRanges', 'developerMetadata', 'spreadsheetId', 'spreadsheetUrl'], run: c => {
      const properties = isRecord(c.body.properties) ? c.body.properties : {}
      const locale = localeIn(properties.locale ?? 'en_US')
      const item = drive.create(c, SHEET, typeof properties.title === 'string' && properties.title !== '' ? properties.title : 'Untitled spreadsheet')
      try {
        item.content = emptyBook(locale)
        const draft = new Draft(item, c.account)
        if (properties.timeZone !== undefined) draft.book.zone = zoneIn(properties.timeZone)
        if (Array.isArray(c.body.sheets) && c.body.sheets.length > 0) {
          draft.book.grids = []
          for (const [i, sheet] of c.body.sheets.entries()) {
            const wanted = isRecord(sheet) && isRecord(sheet.properties) ? sheet.properties : {}
            addGrid(draft, { ...wanted, sheetId: wanted.sheetId ?? (i === 0 ? 0 : undefined) }, `sheets[${i}]`)
          }
        }
        if (Array.isArray(c.body.developerMetadata)) for (const [i, developerMetadata] of c.body.developerMetadata.entries()) one(draft, { createDeveloperMetadata: { developerMetadata } }, i)
        item.content = draft.book
      } catch (error) {
        drive.store.remove(item, c.account)
        throw error
      }
      return ok(whole(item, null, false))
    } },
    { on: 'GET /v4/spreadsheets/{id}', scopes: READ, query: ['ranges', 'includeGridData', 'excludeTablesInBandedRanges', 'commentsViewMode'], run: c => {
      const item = openRead(c)
      const ranges = c.query.getAll('ranges')
      // "This parameter is ignored if a field mask was set": then the mask says whether the cells come along
      const data = c.query.get('fields') ? /\bdata\b|^\*$/.test(c.query.get('fields')!) : c.query.get('includeGridData') === 'true'
      return ok(whole(item, ranges.length === 0 ? null : ranges.map(range => areaOf(bookOf(item), range)), data))
    } },
    { on: 'POST /v4/spreadsheets/{id}:batchUpdate', scopes: WRITE, body: ['requests', 'includeSpreadsheetInResponse', 'responseRanges', 'responseIncludeGridData', 'commentsViewMode'], run: c => {
      const draft = draftFor(c)
      const [before, fetched] = [draft.item.name, fetches.length]
      let replies: Record<string, unknown>[]
      try {
        replies = listOf(c.body.requests, 'request').map((request, i) => one(draft, request, i))
      } catch (error) {
        // "If any request is not valid, no requests will be applied"
        draft.item.name = before
        fetches = fetches.slice(0, fetched)
        throw error
      }
      draft.done()
      return ok({ spreadsheetId: draft.item.id, replies, ...(c.body.includeSpreadsheetInResponse === true ? { updatedSpreadsheet: whole(draft.item, Array.isArray(c.body.responseRanges) ? c.body.responseRanges.map(range => areaOf(draft.book, String(range))) : null, c.body.responseIncludeGridData === true) } : {}) })
    } },
    { on: 'GET /v4/spreadsheets/{id}/values:batchGet', scopes: READ, query: ['ranges', ...HOW], run: c => {
      const item = openRead(c)
      const [book, how] = [bookOf(item), howOf(name => c.query.get(name))]
      const ranges = c.query.getAll('ranges')
      if (ranges.length === 0) throw bad('Must specify at least one range.')
      const look = lookIn(book)
      return ok({ spreadsheetId: item.id, valueRanges: ranges.map(range => valuesOf(book, look, areaOf(book, range), how)) })
    } },
    { on: 'POST /v4/spreadsheets/{id}/values:batchGetByDataFilter', scopes: WRITE, body: ['dataFilters', ...HOW], run: c => {
      const item = openRead(c)
      const [book, how] = [bookOf(item), howOf(name => c.body[name])]
      const look = lookIn(book)
      return ok({ spreadsheetId: item.id, valueRanges: filtersOf(c.body).flatMap(filter => areasOf(book, filter).map(area => ({ valueRange: valuesOf(book, look, area, how), dataFilters: [filter] }))) })
    } },
    { on: 'POST /v4/spreadsheets/{id}/values:batchUpdate', scopes: WRITE, body: ['data', ...AFTER], run: c => many(c, draft => listOf(c.body.data, 'range').map((body, i) => {
      if (typeof body.range !== 'string') throw bad(`Invalid data[${i}]: a range is needed.`)
      return { area: areaOf(draft.book, body.range, `range at data[${i}]`), body }
    })) },
    { on: 'POST /v4/spreadsheets/{id}/values:batchUpdateByDataFilter', scopes: WRITE, body: ['data', ...AFTER], run: c => many(c, draft => listOf(c.body.data, 'range').flatMap(body => areasOf(draft.book, body.dataFilter).map(area => ({ area, body, more: { dataFilter: body.dataFilter } })))) },
    { on: 'POST /v4/spreadsheets/{id}/values:batchClear', scopes: WRITE, body: ['ranges'], run: c => {
      const draft = draftFor(c)
      if (!Array.isArray(c.body.ranges) || c.body.ranges.length === 0) throw bad('Must specify at least one range.')
      const clearedRanges = c.body.ranges.map(range => clear(draft, areaOf(draft.book, String(range))))
      draft.done()
      return ok({ spreadsheetId: draft.item.id, clearedRanges })
    } },
    { on: 'POST /v4/spreadsheets/{id}/values/{+range}:append', scopes: WRITE, query: ['insertDataOption', ...AFTER], body: VALUE_RANGE, run: append },
    { on: 'POST /v4/spreadsheets/{id}/values/{+range}:clear', scopes: WRITE, body: [], run: c => {
      const draft = draftFor(c)
      const clearedRange = clear(draft, areaOf(draft.book, c.at.range!))
      draft.done()
      return ok({ spreadsheetId: draft.item.id, clearedRange })
    } },
    { on: 'GET /v4/spreadsheets/{id}/values/{+range}', scopes: READ, query: HOW, run: c => {
      const book = bookOf(openRead(c))
      return ok(valuesOf(book, lookIn(book), areaOf(book, c.at.range!), howOf(name => c.query.get(name))))
    } },
    { on: 'PUT /v4/spreadsheets/{id}/values/{+range}', scopes: WRITE, query: AFTER, body: VALUE_RANGE, run: c => {
      const input = inputOf(c.query.get('valueInputOption') ?? undefined)
      const draft = draftFor(c)
      const area = areaOf(draft.book, c.at.range!)
      same(draft, c, area)
      const said = write(draft, area, rowsIn(c.body), input)
      draft.done()
      return ok(answered(draft, said, c.query.get('includeValuesInResponse') === 'true', howOf(name => c.query.get(name), 'response')))
    } },
    { on: 'GET /v4/spreadsheets/{id}/developerMetadata/{mark}', scopes: WRITE, run: c => {
      const found = bookOf(openRead(c)).marks.find(mark => String(mark.id) === c.at.mark)
      if (!found) throw new GoogleError(404, 'notFound', `No developer metadata with id: ${c.at.mark!.slice(0, 40)}`)
      return ok(markOf(found))
    } },
    { on: 'POST /v4/spreadsheets/{id}/developerMetadata:search', scopes: WRITE, body: ['dataFilters'], run: c => {
      const book = bookOf(openRead(c))
      const found = new Map<Mark, unknown[]>()
      for (const filter of filtersOf(c.body)) for (const mark of matching(book, filter, 'dataFilters')) found.set(mark, [...(found.get(mark) ?? []), filter])
      return ok(found.size === 0 ? {} : { matchedDeveloperMetadata: [...found].map(([mark, dataFilters]) => ({ developerMetadata: markOf(mark), dataFilters })) })
    } },
  ]

  // ── What a test orders ───────────────────────────────────────────────────────────────────

  function sheetFile(value: unknown): Item {
    const all = [...drive.store.items.values()].filter(item => item.mime === SHEET)
    const found = all.find(item => item.id === value) ?? all.find(item => item.name === value)
    if (!found) throw new BadCommand(`there is no spreadsheet ${JSON.stringify(String(value).slice(0, 80))}: give its id or its name, and make one with the command file`)
    return found
  }
  const said = <T>(run: () => T): T => {
    try {
      return run()
    } catch (error) {
      if (error instanceof GoogleError) throw new BadCommand(error.message)
      throw error
    }
  }
  const commands: Record<string, Command> = {
    sheet: {
      takes: '{ "file": "<id or name>", "range"?: "Sheet1!A1", "values"?: [["Name", 12, "=A1&\\"x\\""]], "add_sheet"?: "Orders", "rename_sheet"?: { "Sheet1": "Orders" }, "delete_rows"?: { "sheet": "Sheet1", "from": 2, "count": 1 }, "lock"?: "Sheet1!A1:C1", "locale"?: "de_DE", "zone"?: "America/New_York", "by"?: "eddie" }: a person writes into a spreadsheet as if they typed it, renames a sheet, deletes rows, locks cells for everybody else, or takes another language',
      run(input) {
        onlyFields(input, 'file', 'range', 'values', 'add_sheet', 'rename_sheet', 'delete_rows', 'lock', 'locale', 'zone', 'by')
        const item = sheetFile(input.file)
        const draft = new Draft(item, input.by === undefined ? (item.owner ?? accountIn('mia')) : accountIn(input.by))
        return said(() => {
          const { book } = draft
          if (input.locale !== undefined) book.locale = localeIn(input.locale)
          if (input.zone !== undefined) book.zone = zoneIn(input.zone)
          if (input.add_sheet !== undefined) addGrid(draft, { title: input.add_sheet }, 'add_sheet')
          if (isRecord(input.rename_sheet)) for (const [from, to] of Object.entries(input.rename_sheet)) {
            const { grid } = areaOf(book, `'${from}'`)
            grid.title = titleIn(book, to, 'rename_sheet', grid)
          }
          if (isRecord(input.delete_rows)) draft.shift(areaOf(book, `'${String(input.delete_rows.sheet)}'`).grid, 'ROWS', Number(input.delete_rows.from) - 1, -Number(input.delete_rows.count ?? 1))
          if (input.lock !== undefined) {
            const { grid, open: _open, ...place } = areaOf(book, textIn(input, 'lock'))
            book.locked.push({ id: freshId(id => book.locked.some(l => l.id === id)), area: { sheet: grid.id, ...place }, editors: [draft.by.mail] })
          }
          if (input.values !== undefined) {
            const area = areaOf(book, textIn(input, 'range', 'A1'))
            const rows = rowsIn({ values: input.values })
            draft.grow(area.grid, area.top + rows.length, area.left + rows.reduce((most, row) => Math.max(most, row.length), 0))
            write(draft, { ...area, bottom: area.grid.rows, right: area.grid.columns }, rows, 'USER_ENTERED')
          }
          draft.done()
          return { file: item.id, sheets: book.grids.map(grid => ({ title: grid.title, id: grid.id, rows: grid.rows, columns: grid.columns })) }
        })
      },
    },
    fill_sheet: {
      takes: '{ "file": "<id or name>", "sheet"?: "Sheet1", "rows": 100000, "columns"?: 5 }: a large sheet: numbers, texts, dates and amounts below a line with names, up to 10 million cells',
      run(input) {
        onlyFields(input, 'file', 'sheet', 'rows', 'columns')
        const item = sheetFile(input.file)
        const draft = new Draft(item, item.owner ?? accountIn('mia'))
        return said(() => {
          const [rows, columns] = [Number(input.rows), Number(input.columns ?? 5)]
          if (!Number.isInteger(rows) || rows < 1 || !Number.isInteger(columns) || columns < 1) throw new BadCommand('rows and columns are numbers from 1')
          const grid = input.sheet === undefined ? draft.book.grids[0]! : areaOf(draft.book, `'${textIn(input, 'sheet')}'`).grid
          draft.grow(grid, rows, columns)
          const date: Format = { type: 'DATE', pattern: LOCALES[draft.book.locale]!.date }
          const cell = (value: Plain, format: Format | null = null): Cell => ({ value, formula: null, format })
          const kinds = [(r: number) => cell(r), (r: number) => cell(`Customer ${r}`), (r: number) => cell(46_000 + (r % 700), date), (r: number) => cell(r * 1.25), (r: number) => cell(r % 2 === 0)]
          grid.cells = Array.from({ length: rows }, (_, r) => Array.from({ length: columns }, (_x, c) => (r === 0 ? cell(['Number', 'Name', 'Date', 'Amount', 'Paid'][c % 5]! + (c < 5 ? '' : c)) : kinds[c % 5]!(r))))
          draft.done()
          return { file: item.id, cells: rows * columns }
        })
      },
    },
  }

  return {
    name: 'sheets',
    hosts: [SHEETS_HOST],
    errors: 'state',
    routes,
    commands,
    limit(c, route) {
      const reads = route.on.startsWith('GET ') || /ByDataFilter$|:search$/.test(route.on) && !route.on.includes('batchUpdate')
      const what = reads ? 'Read requests' : 'Write requests'
      const who = base.pay(`sheets/${what}`, c, 1, LIMIT)
      return who === null ? null : quotaGone(`${what} per minute${who === 'person' ? ' per user' : ''}`)
    },
    state: () => ({
      spreadsheets: [...drive.store.items.values()].filter(item => item.mime === SHEET).map(item => {
        const book = bookOf(item)
        const look = lookIn(book)
        // The first rows are enough to look at
        return { id: item.id, name: item.name, locale: book.locale, sheets: book.grids.map(grid => ({ title: grid.title, id: grid.id, rows: grid.rows, columns: grid.columns, values: valuesOf(book, look, { grid, top: 0, left: 0, bottom: Math.min(grid.rows, 50), right: grid.columns }, { render: 'FORMATTED_VALUE', dates: 'SERIAL_NUMBER', dimension: 'ROWS' }).values ?? [] })), marks: book.marks.map(markOf) }
      }),
      formulas_that_fetch: fetches,
    }),
    reset() {
      fetches = []
    },
  }
}

export const SHEETS_FOLLOWS = ['reference/rest', 'guides/values', 'guides/batchupdate', 'guides/metadata', 'guides/formats', 'limits'].map(page => `${DOCS}/${page}`)
export const SHEETS_REFUSALS: readonly Refusal[] = [
  { what: 'A spreadsheet that is not there, one that the person does not see, and an Excel file that lies in Drive', answer: '404 NOT_FOUND, 403 PERMISSION_DENIED, 400 FAILED_PRECONDITION', document: `${DOCS}/guides/concepts` },
  { what: 'A sheet that is not there, a range that nobody can read, one that begins beyond the end', answer: '400 INVALID_ARGUMENT: Unable to parse range, exceeds grid limits', document: `${DOCS}/guides/concepts#cell` },
  { what: 'Writing without `valueInputOption`', answer: '400 INVALID_ARGUMENT', document: `${DOCS}/reference/rest/v4/ValueInputOption` },
  { what: 'More rows or columns than the range has, a list or a record as a value, more than 50,000 signs in a cell, more than 10 million cells', answer: '400 INVALID_ARGUMENT', document: `${DOCS}/guides/values` },
  { what: '`append` without `insertDataOption=INSERT_ROWS`: what stands below the table is overwritten', answer: '200', document: `${DOCS}/guides/values#append-values` },
  { what: '`USER_ENTERED`: a text that begins with = becomes a formula, 1/2/2026 a date, in the language of the spreadsheet', answer: '200; formulas that fetch something stand in `state`', document: `${DOCS}/reference/rest/v4/ValueInputOption` },
  { what: 'A batch in which one request is wrong', answer: '400 INVALID_ARGUMENT, and nothing of it is done', document: `${DOCS}/guides/batchupdate` },
  { what: 'A mark (developer metadata) with a number that is there already', answer: '400 INVALID_ARGUMENT', document: `${DOCS}/guides/metadata` },
  { what: 'Cells that somebody else locked', answer: '400 INVALID_ARGUMENT', document: `${DOCS}/samples/ranges` },
  { what: 'More than 60 reads or 60 writes a minute for one person, 300 for the project', answer: '429 RESOURCE_EXHAUSTED', document: `${DOCS}/limits` },
]
