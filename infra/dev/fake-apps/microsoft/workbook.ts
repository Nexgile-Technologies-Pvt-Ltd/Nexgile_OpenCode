/**
 * Excel in the made-up Microsoft 365 (BAS-3, #1982): the workbook of a file in OneDrive or SharePoint, over Microsoft Graph.
 *
 * - https://learn.microsoft.com/en-us/graph/api/resources/excel (sessions, tables, ranges)
 * - https://learn.microsoft.com/en-us/graph/api/table-post-rows and the pages of the other methods
 * - https://learn.microsoft.com/en-us/graph/workbook-error-codes and https://learn.microsoft.com/en-us/graph/workbook-error-handling
 * - https://learn.microsoft.com/en-us/graph/workbook-best-practice and https://learn.microsoft.com/en-us/graph/throttling-limits#excel-service-limits
 * - https://learn.microsoft.com/en-us/javascript/api/excel/excel.range (what a value that begins with "=" becomes)
 *
 * The file that is read and written is a real `.xlsx`: what an app adds here, a program that opens the downloaded file sees.
 */
import { randomUUID } from 'node:crypto'
import { BadCommand, isRecord, onlyFields, partsOf, textIn, type Answer, type Refusal } from '../core.ts'
import type { FilesArea, Item } from './files.ts'
import { DOCS, GraphError, type Area, type GraphBase, type GraphCall } from './graph.ts'
import { addressOf, bodyOf, cellKey, columnsOf, placeOf, readWorkbook, writeWorkbook, type Place, type Sheet, type Table, type Value, type Workbook } from './xlsx.ts'

interface Session { id: string; item: Item; person: string; persist: boolean; book: Workbook | null; used: number }

/** The words of https://learn.microsoft.com/en-us/graph/workbook-error-codes: a code, and a second one that says what to do. */
const excel = (status: number, code: string, inner: string, message: string, headers: Record<string, string> = {}) => new GraphError(status, code, message, { code: inner, message }, headers)
const wrong = (message: string) => excel(400, 'badRequest', 'invalidArgument', message)
const missing = (what: string) => excel(404, 'notFound', 'itemNotFound', `The requested resource doesn't exist: ${what}.`)
const LARGEST = 5 * 1024 * 1024
/** Minutes without a call after which a session ends: with and without `persistChanges`. */
const ENDS = { kept: 5, lost: 7 }

export function createWorkbook(base: GraphBase, files: FilesArea): Area {
  const { around } = base
  const sessions = new Map<string, Session>()
  let timeouts = { left: 0, done: false }

  const bookOf = (item: Item): Workbook => {
    const book = item.bytes && /\.xlsx$/i.test(item.name) ? readWorkbook(item.bytes) : null
    if (!book) throw excel(400, 'badRequest', 'unsupportedWorkbook', 'The workbook contains unsupported features or is not a workbook of Excel (.xlsx).')
    return book
  }
  function sessionOf(c: GraphCall, item: Item): Session | null {
    const id = c.call.headers['workbook-session-id']
    if (id === undefined) return null
    const found = sessions.get(id)
    const ended = found && around.now().getTime() - found.used > (found.persist ? ENDS.kept : ENDS.lost) * 60_000
    // "If the session id has expired, a 404 HTTP error code is returned on the session"
    if (!found || ended || found.item !== item || found.person !== c.person!.key) {
      if (ended) sessions.delete(id)
      throw excel(404, 'notFound', 'invalidSessionReCreatable', 'The session specified in the request does not exist or is invalid due to a transient error.')
    }
    found.used = around.now().getTime()
    return found
  }

  // ── Values ────────────────────────────────────────────────────────────────────────────────────────────────────────

  /** As if a person typed it: "=…" is a formula, "0042" the number 42, and "'0042" the text 0042. */
  function typed(sheet: Sheet, row: number, column: number, value: unknown): void {
    if (value === null) return
    const key = cellKey(row, column)
    const format = sheet.cells.get(key)?.format ?? null
    if (value === '') {
      sheet.cells.delete(key)
      return
    }
    if (typeof value === 'number' || typeof value === 'boolean') sheet.cells.set(key, { value, formula: null, format })
    else if (typeof value === 'string') {
      const number = /^\s*[+-]?(\d+(\.\d*)?|\.\d+)(e[+-]?\d+)?\s*$/i.test(value) && format !== '@'
      if (number) sheet.cells.set(key, { value: Number(value), formula: null, format })
      else if (/^[=+-]./.test(value) && format !== '@') sheet.cells.set(key, { value: null, formula: value.startsWith('=') ? value : `=${value}`, format })
      else if (/^(true|false)$/i.test(value) && format !== '@') sheet.cells.set(key, { value: value.toLowerCase() === 'true', formula: null, format })
      else sheet.cells.set(key, { value: value.replace(/^'/, ''), formula: null, format })
    } else throw wrong('A value is a text, a number, true, false or null.')
  }
  /** A grid of the size of the place; one value alone fills all of it. */
  function gridIn(value: unknown, place: Place, what: string): unknown[][] {
    const [height, width] = [place.bottom - place.top + 1, place.right - place.left + 1]
    if (!Array.isArray(value)) return Array.from({ length: height }, () => Array(width).fill(value))
    if (value.length !== height || value.some(row => !Array.isArray(row) || row.length !== width)) throw wrong(`The number of rows or columns in the input array doesn't match the size or dimensions of the range: ${what} has ${height} rows and ${width} columns.`)
    return value as unknown[][]
  }
  const valuesAt = (sheet: Sheet, place: Place): Value[][] => Array.from({ length: place.bottom - place.top + 1 }, (_r, r) => Array.from({ length: place.right - place.left + 1 }, (_c, c) => {
    const cell = sheet.cells.get(cellKey(place.top + r, place.left + c))
    // It does not calculate: a formula has the value that the file brought along, or 0
    return cell ? (cell.value ?? (cell.formula ? 0 : '')) : ''
  }))
  const quoted = (name: string) => (/^[A-Za-z_]\w*$/.test(name) ? name : `'${name.replaceAll("'", "''")}'`)
  function rangeShown(sheet: Sheet, place: Place): Record<string, unknown> {
    const count = (place.bottom - place.top + 1) * (place.right - place.left + 1)
    if (count > 5_000_000) throw excel(400, 'badRequest', 'rangeExceedsLimit', 'The cell count in range has exceeded the maximum supported number.')
    const values = valuesAt(sheet, place)
    const each = (show: (row: number, column: number, value: Value) => unknown) => values.map((row, r) => row.map((value, c) => show(place.top + r, place.left + c, value)))
    const address = `${quoted(sheet.name)}!${addressOf(place)}`
    const formulas = each((r, c, value) => sheet.cells.get(cellKey(r, c))?.formula ?? value)
    return {
      '@odata.type': '#microsoft.graph.workbookRange', address, addressLocal: address, cellCount: count, columnCount: place.right - place.left + 1, columnHidden: false, columnIndex: place.left, formulas, formulasLocal: formulas,
      hidden: false, numberFormat: each((r, c) => sheet.cells.get(cellKey(r, c))?.format ?? 'General'), rowCount: place.bottom - place.top + 1, rowHidden: false, rowIndex: place.top, text: each((_r, _c, value) => (typeof value === 'boolean' ? String(value).toUpperCase() : String(value))),
      valueTypes: each((_r, _c, value) => (value === '' ? 'Empty' : typeof value === 'number' ? 'Double' : typeof value === 'boolean' ? 'Boolean' : /^#[A-Z/0!?]+$/.test(String(value)) ? 'Error' : 'String')), values,
    }
  }
  function usedIn(sheet: Sheet): Place {
    const at = [...sheet.cells.keys()].map(key => key.split(',').map(Number) as [number, number])
    if (at.length === 0) return { top: 0, left: 0, bottom: 0, right: 0 }
    return at.reduce((all, [row, column]) => ({ top: Math.min(all.top, row), left: Math.min(all.left, column), bottom: Math.max(all.bottom, row), right: Math.max(all.right, column) }), { top: Infinity, left: Infinity, bottom: 0, right: 0 })
  }

  // ── Tables ────────────────────────────────────────────────────────────────────────────────────────────────────────

  /** Rows of a table: none when the only one is empty, as in Excel. */
  function rowsOf(table: Table): number {
    const body = bodyOf(table)
    const count = body.bottom - body.top + 1
    return count === 1 && valuesAt(table.sheet, body)[0]!.every(value => value === '') ? 0 : count
  }
  /** Moves what stands in the columns of the table from this row on: `by` rows down, or up. */
  function shift(table: Table, from: number, by: number): void {
    const { cells } = table.sheet
    const moved = [...cells].filter(([key]) => {
      const [row, column] = key.split(',').map(Number) as [number, number]
      return row >= from && column >= table.place.left && column <= table.place.right
    })
    for (const [key] of moved) cells.delete(key)
    for (const [key, cell] of moved) {
      const [row, column] = key.split(',').map(Number) as [number, number]
      cells.set(cellKey(row + by, column), cell)
    }
  }
  function addRows(book: Workbook, table: Table, values: unknown, index: unknown): { index: number; values: Value[][] } {
    const width = table.place.right - table.place.left + 1
    // "values": a grid; one row may come as a list
    const rows = Array.isArray(values) && values.length > 0 && values.every(row => !Array.isArray(row)) ? [values] : values
    if (!Array.isArray(rows) || rows.length === 0 || rows.some(row => !Array.isArray(row) || row.length !== width)) throw wrong(`The number of rows or columns in the input array doesn't match the size or dimensions of the range: a row of ${table.name} has ${width} values.`)
    const has = rowsOf(table)
    const at = index === null || index === undefined ? has : Number(index)
    if (!Number.isInteger(at) || at < 0 || at > has) throw wrong(`The table has ${has} rows: index is from 0 to ${has}, or null for the end.`)
    const more = has === 0 ? rows.length - 1 : rows.length
    const top = bodyOf(table).top + at
    if (more > 0) {
      const below = book.tables.find(t => t !== table && t.sheet === table.sheet && t.place.top > table.place.bottom && t.place.left <= table.place.right && t.place.right >= table.place.left)
      if (below) throw excel(409, 'conflict', 'insertDeleteConflict', `The insert or delete operation attempted resulted in a conflict: the table ${below.name} is below.`)
      shift(table, top + (has === 0 ? 1 : 0), more)
      table.place.bottom += more
    }
    for (const [r, row] of (rows as unknown[][]).entries()) for (const [c, value] of row.entries()) typed(table.sheet, top + r, table.place.left + c, value)
    return { index: at, values: valuesAt(table.sheet, { ...table.place, top, bottom: top + rows.length - 1 }) }
  }
  function rowAt(table: Table, text: string): Place {
    const index = /^\d+$/.test(text) ? Number(text) : -1
    if (index < 0 || index >= rowsOf(table)) throw missing(`row ${text.slice(0, 40)}`)
    const top = bodyOf(table).top + index
    return { ...table.place, top, bottom: top }
  }
  const tableShown = (table: Table) => ({ id: `{${String(table.id).padStart(8, '0')}-0000-4000-8000-000000000000}`, legacyId: String(table.id), name: table.name, style: 'TableStyleMedium2', showHeaders: table.header, showTotals: table.totals, highlightFirstColumn: false, highlightLastColumn: false, showBandedColumns: false, showBandedRows: true, showFilterButton: table.header })
  const sheetShown = (book: Workbook, sheet: Sheet) => ({ id: `{00000000-0001-0000-${String(book.sheets.indexOf(sheet)).padStart(4, '0')}-000000000000}`, name: sheet.name, position: book.sheets.indexOf(sheet), visibility: sheet.hidden ? 'Hidden' : 'Visible' })
  const same = (a: unknown, b: string) => String(a).toLowerCase() === b.toLowerCase()
  function sheetIn(book: Workbook, name: string): Sheet {
    const found = book.sheets.find(s => same(s.name, name) || same(sheetShown(book, s).id, name))
    if (!found) throw missing(`the worksheet ${JSON.stringify(name.slice(0, 80))}`)
    return found
  }
  function tableIn(book: Workbook, name: string, sheet: Sheet | null): Table {
    const found = book.tables.find(t => (!sheet || t.sheet === sheet) && (same(t.name, name) || same(tableShown(t).id, name) || String(t.id) === name))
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
  function addTable(book: Workbook, address: unknown, headers: unknown, sheet: Sheet | null): Table {
    const at = rangeIn(book, String(address ?? ''), sheet)
    const crosses = (a: Place, b: Place) => a.top <= b.bottom && b.top <= a.bottom && a.left <= b.right && b.left <= a.right
    if (headers !== true) {
      // "Excel generates header shifting the data down by one row"
      shift({ place: at.place, sheet: at.sheet } as Table, at.place.top, 1)
      at.place.bottom++
      for (let c = at.place.left; c <= at.place.right; c++) at.sheet.cells.set(cellKey(at.place.top, c), { value: `Column${c - at.place.left + 1}`, formula: null, format: null })
    }
    if (book.tables.some(t => t.sheet === at.sheet && crosses(t.place, at.place))) throw excel(400, 'badRequest', 'invalidArgument', "A table can't overlap another table.")
    if (at.place.top === at.place.bottom) at.place.bottom++
    const id = Math.max(0, ...book.tables.map(t => t.id)) + 1
    let n = id
    while (book.tables.some(t => same(t.name, `Table${n}`))) n++
    const table: Table = { id, name: `Table${n}`, sheet: at.sheet, place: at.place, header: true, totals: false }
    book.tables.push(table)
    return table
  }

  // ── Calls ─────────────────────────────────────────────────────────────────────────────────────────────────────────

  const RIGHT = ['Files.ReadWrite', 'Files.ReadWrite.All', 'Sites.ReadWrite.All']
  const list = (c: GraphCall, items: Record<string, unknown>[]): Answer => {
    const page = base.list(c, items, { usual: Math.max(1, items.length), most: 1_000_000 })
    // Excel names no next page: "use the $top and $skip query parameters to page through the results"
    if (isRecord(page.body)) delete page.body['@odata.nextLink']
    return page
  }
  type Do = (book: Workbook, at: Record<string, string>, c: GraphCall) => Answer
  const range = (find: (book: Workbook, at: Record<string, string>) => { sheet: Sheet; place: Place }): [Do, Do] => [
    (book, at, c) => {
      const { sheet, place } = find(book, at)
      return base.one(c, rangeShown(sheet, place))
    },
    (book, at, c) => {
      const { sheet, place } = find(book, at)
      const { values, formulas, numberFormat } = c.body
      if (values === undefined && formulas === undefined && numberFormat === undefined) throw wrong('values, formulas or numberFormat is what can be changed here.')
      const grids = [numberFormat, values, formulas].map(value => (value === undefined ? null : gridIn(value, place, addressOf(place))))
      for (const [i, grid] of grids.entries()) for (const [r, row] of (grid ?? []).entries()) for (const [n, value] of row.entries()) {
        const [y, x] = [place.top + r, place.left + n]
        if (i > 0) typed(sheet, y, x, value)
        else if (value !== null) sheet.cells.set(cellKey(y, x), { ...(sheet.cells.get(cellKey(y, x)) ?? { value: null, formula: null }), format: String(value) })
      }
      return base.one(c, rangeShown(sheet, place))
    },
  ]
  const ofTable = (part: (table: Table) => Place) => range((book, at) => {
    const table = tableIn(book, at.table!, at.sheet === undefined ? null : sheetIn(book, at.sheet))
    return { sheet: table.sheet, place: part(table) }
  })
  const table = (work: (table: Table, book: Workbook, at: Record<string, string>, c: GraphCall) => Answer): Do => (book, at, c) => work(tableIn(book, at.table!, at.sheet === undefined ? null : sheetIn(book, at.sheet)), book, at, c)
  const column = (of: Table, name: string) => {
    const names = columnsOf(of)
    const index = names.findIndex((n, i) => same(n, name) || String(i + 1) === name)
    if (index < 0) throw missing(`the column ${JSON.stringify(name.slice(0, 80))}`)
    return { name: names[index]!, index }
  }
  const columnShown = (of: Table, index: number) => ({ id: String(index + 1), name: columnsOf(of)[index]!, index, values: valuesAt(of.sheet, { ...of.place, left: of.place.left + index, right: of.place.left + index }) })
  const rowShown = (of: Table, index: number) => {
    const row = rowAt(of, String(index))
    return { index, values: valuesAt(of.sheet, row) }
  }
  const newSheet: Do = (book, _at, c) => {
    let n = book.sheets.length + 1
    while (c.body.name === undefined && book.sheets.some(s => same(s.name, `Sheet${n}`))) n++
    const name = c.body.name === undefined ? `Sheet${n}` : String(c.body.name)
    if (name === '' || name.length > 31 || /[\\/?*[\]:]/.test(name)) throw wrong('A worksheet has a name of 1 to 31 characters without \\ / ? * [ ] :')
    if (book.sheets.some(s => same(s.name, name))) throw excel(409, 'conflict', 'itemAlreadyExists', 'The resource being created already exists.')
    const sheet: Sheet = { name, hidden: false, cells: new Map() }
    book.sheets.push(sheet)
    return { status: 201, body: sheetShown(book, sheet) }
  }
  const [readRange, writeRange] = range((book, at) => rangeIn(book, at.address!, sheetIn(book, at.sheet!)))
  const [readUsed] = range((book, at) => ({ sheet: sheetIn(book, at.sheet!), place: usedIn(sheetIn(book, at.sheet!)) }))
  const [readTable] = ofTable(t => t.place)
  const [readHead] = ofTable(t => {
    if (!t.header) throw missing('a row of names')
    return { ...t.place, bottom: t.place.top }
  })
  const [readBody] = ofTable(bodyOf)
  const [readColumn, writeColumn] = range((book, at) => {
    const t = tableIn(book, at.table!, at.sheet === undefined ? null : sheetIn(book, at.sheet))
    const { index } = column(t, at.column!)
    return { sheet: t.sheet, place: { ...t.place, left: t.place.left + index, right: t.place.left + index } }
  })
  const TABLES: Record<string, Do> = {
    'GET ': (book, at, c) => list(c, book.tables.filter(t => at.sheet === undefined || t.sheet === sheetIn(book, at.sheet)).map(tableShown)),
    // The page of the workbook says 200, the page of a worksheet 201
    'POST /add': (book, at, c) => ({ status: at.sheet === undefined ? 200 : 201, body: tableShown(addTable(book, c.body.address, c.body.hasHeaders, at.sheet === undefined ? null : sheetIn(book, at.sheet))) }),
    'GET /{table}': table((t, _book, _at, c) => base.one(c, tableShown(t))),
    'PATCH /{table}': table((t, book, _at, c) => {
      if (typeof c.body.name === 'string') {
        if (!/^[A-Za-z_\\][\w.]{0,254}$/.test(c.body.name)) throw wrong('A table has a name of letters, digits, points and _ that begins with a letter.')
        if (book.tables.some(other => other !== t && same(other.name, String(c.body.name)))) throw excel(409, 'conflict', 'itemAlreadyExists', 'The resource being created already exists.')
        t.name = c.body.name
      }
      return base.one(c, tableShown(t))
    }),
    'DELETE /{table}': table((t, book) => {
      book.tables.splice(book.tables.indexOf(t), 1)
      for (let r = t.place.top; r <= t.place.bottom; r++) for (let n = t.place.left; n <= t.place.right; n++) t.sheet.cells.delete(cellKey(r, n))
      return { status: 200 }
    }),
    'GET /{table}/columns': table((t, _book, _at, c) => list(c, columnsOf(t).map((_name, i) => columnShown(t, i)))),
    'GET /{table}/columns/{column}': table((t, _book, at, c) => base.one(c, columnShown(t, column(t, at.column!).index))),
    'GET /{table}/columns/{column}/range': readColumn,
    'PATCH /{table}/columns/{column}/range': writeColumn,
    'GET /{table}/rows': table((t, _book, _at, c) => list(c, Array.from({ length: rowsOf(t) }, (_x, i) => rowShown(t, i)))),
    'POST /{table}/rows': table((t, book, _at, c) => ({ status: 201, body: addRows(book, t, c.body.values, c.body.index) })),
    'POST /{table}/rows/add': table((t, book, _at, c) => ({ status: 200, body: addRows(book, t, c.body.values, c.body.index) })),
    'GET /{table}/rows/{row}': table((t, _book, at, c) => {
      rowAt(t, at.row!)
      return base.one(c, rowShown(t, Number(at.row)))
    }),
    'PATCH /{table}/rows/{row}': table((t, _book, at, c) => {
      const place = rowAt(t, at.row!)
      for (const [n, value] of gridIn(Array.isArray(c.body.values) && !Array.isArray(c.body.values[0]) ? [c.body.values] : c.body.values, place, 'a row')[0]!.entries()) typed(t.sheet, place.top, place.left + n, value)
      return base.one(c, rowShown(t, Number(at.row)))
    }),
    'DELETE /{table}/rows/{row}': table((t, _book, at) => {
      const place = rowAt(t, at.row!)
      for (let n = place.left; n <= place.right; n++) t.sheet.cells.delete(cellKey(place.top, n))
      if (rowsOf(t) > 1) {
        shift(t, place.top + 1, -1)
        t.place.bottom--
      }
      return { status: 200 }
    }),
    'GET /{table}/range': readTable,
    'GET /{table}/headerRowRange': readHead,
    'GET /{table}/dataBodyRange': readBody,
  }
  const WORK: Record<string, Do> = {
    'GET /worksheets': (book, _at, c) => list(c, book.sheets.map(s => sheetShown(book, s))),
    'POST /worksheets': newSheet,
    'POST /worksheets/add': newSheet,
    'GET /worksheets/{sheet}': (book, at, c) => base.one(c, sheetShown(book, sheetIn(book, at.sheet!))),
    'DELETE /worksheets/{sheet}': (book, at) => {
      const sheet = sheetIn(book, at.sheet!)
      if (book.sheets.length === 1) throw excel(400, 'badRequest', 'unsupportedOperation', 'A workbook has at least one worksheet.')
      book.sheets.splice(book.sheets.indexOf(sheet), 1)
      book.tables = book.tables.filter(t => t.sheet !== sheet)
      return { status: 204 }
    },
    "GET /worksheets/{sheet}/range(address='{+address}')": readRange,
    "PATCH /worksheets/{sheet}/range(address='{+address}')": writeRange,
    'GET /worksheets/{sheet}/usedRange': readUsed,
    'GET /worksheets/{sheet}/usedRange(valuesOnly=true)': readUsed,
    ...Object.fromEntries(['/tables', '/worksheets/{sheet}/tables'].flatMap(place => Object.entries(TABLES).map(([on, work]) => [on.replace(' ', ` ${place}`), work]))),
  }

  function run(c: GraphCall): Answer {
    // `rows/$/itemAt(index=5)` is `rows/5`
    const rest = `/${c.at.rest!}`.replace(/\/(?:\$\/)?itemAt\(index=(\d+)\)$/i, '/$1')
    const method = c.call.method
    if (c.call.body.byteLength > LARGEST) throw excel(413, 'payloadTooLarge', 'payloadTooLargeUncategorized', 'The request size exceeds the maximum limit.')
    const item = files.item(c, method === 'GET' ? 'read' : 'write')
    if (rest === '/createSession' && method === 'POST') {
      if (c.body.persistChanges !== undefined && typeof c.body.persistChanges !== 'boolean') throw wrong('persistChanges is true or false.')
      const persist = c.body.persistChanges !== false
      const book = bookOf(item)
      if (persist && item.locked) throw conflict()
      const session: Session = { id: `cluster=XX1&session=${randomUUID()}`, item, person: c.person!.key, persist, book: persist ? null : book, used: around.now().getTime() }
      sessions.set(session.id, session)
      return { status: 201, body: { '@odata.context': `${base.address('/$metadata')}#microsoft.graph.workbookSessionInfo`, id: session.id, persistChanges: persist } }
    }
    const session = sessionOf(c, item)
    if (/^\/(closeSession|refreshSession)$/i.test(rest) && method === 'POST') {
      if (!session) throw excel(400, 'badRequest', 'invalidArgument', 'The header workbook-session-id names the session.')
      if (/close/i.test(rest)) sessions.delete(session.id)
      return { status: 204 }
    }
    let other = false
    for (const [on, work] of Object.entries(WORK)) {
      const [verb, pattern] = [on.slice(0, on.indexOf(' ')), on.slice(on.indexOf(' ') + 1)]
      const at = partsOf(rest, pattern, true)
      if (!at) continue
      if (verb !== method) {
        other = true
        continue
      }
      if (method !== 'GET' && item.locked && session?.persist !== false) throw conflict()
      const late = timeouts.left > 0
      if (late) timeouts.left--
      const timeout = () => excel(504, 'gatewayTimeout', 'gatewayTimeoutUncategorized', "The server, while acting as a proxy, didn't receive a timely response from the upstream server in order to complete the request.")
      if (late && !timeouts.done) throw timeout()
      const book = session?.book ?? bookOf(item)
      const answer = work(book, at, c)
      if (method !== 'GET' && !session?.book) files.write(item, writeWorkbook(book), { person: c.person })
      if (late) throw timeout()
      return answer
    }
    throw other ? excel(405, 'methodNotAllowed', 'methodNotAllowed', "The HTTP method in the request isn't allowed on the resource.") : excel(501, 'notImplemented', 'notImplementedUncategorized', `The made-up Excel does not play ${rest.slice(0, 80)}.`)
  }
  const conflict = () => excel(409, 'conflict', 'accessConflict', 'The request conflicts with other clients accessing the workbook.')

  return {
    speaks: 'files',
    // "1500 requests per 10 seconds" for one app in one company
    limit: () => around.limits.take('excel/app', 1500, 150),
    routes: ['GET', 'POST', 'PATCH', 'DELETE'].flatMap(method => files.itemRoutes({ on: `${method} /workbook/{+rest}`, person: RIGHT, app: null, run })),
    commands: {
      workbook: {
        takes: '`{ in: "mia" \\| "Finance", path: "Payments.xlsx", tables: { "Payments": [["Invoice", "Amount"], ["4711", 120]] } }` a person puts a workbook there, with one sheet and one table for each name; the first row holds the names of the columns',
        run(input) {
          onlyFields(input, 'in', 'path', 'tables', 'by')
          const path = textIn(input, 'path')
          if (!/\.xlsx$/i.test(path)) throw new BadCommand('path ends in .xlsx')
          const tables = Object.entries(isRecord(input.tables) ? input.tables : {})
          if (tables.length === 0) throw new BadCommand('tables is a record such as { "Payments": [["Invoice", "Amount"], ["4711", 120]] }')
          const book: Workbook = { sheets: [], tables: [] }
          for (const [i, [name, rows]] of tables.entries()) {
            if (!/^[A-Za-z_]\w*$/.test(name) || !Array.isArray(rows) || !Array.isArray(rows[0]) || rows[0].length === 0) throw new BadCommand(`${JSON.stringify(name.slice(0, 40))}: a table has a name of letters and digits, and rows`)
            const sheet: Sheet = { name: tables.length === 1 ? 'Sheet1' : `Sheet${i + 1}`, hidden: false, cells: new Map() }
            for (const [r, row] of (rows as unknown[][]).entries()) for (const [n, value] of (Array.isArray(row) ? row : []).entries()) if (['string', 'number', 'boolean'].includes(typeof value)) sheet.cells.set(cellKey(r, n), { value: value as Value, formula: null, format: null })
            book.sheets.push(sheet)
            book.tables.push({ id: i + 1, name, sheet, place: { top: 0, left: 0, bottom: Math.max(1, rows.length - 1), right: rows[0].length - 1 }, header: true, totals: false })
          }
          return files.put({ in: input.in, path, by: input.by }, writeWorkbook(book))
        },
      },
      excel: {
        takes: '`{ timeouts: 1, done?: true }` the next calls get 504, before the work or (done) after it. Microsoft says to repeat them: with `done` a row is there twice then',
        run(input) {
          onlyFields(input, 'timeouts', 'done')
          if (!Number.isInteger(input.timeouts) || Number(input.timeouts) < 0) throw new BadCommand('timeouts is a number')
          timeouts = { left: Number(input.timeouts), done: input.done === true }
          return timeouts
        },
      },
    },
    state: () => ({ excel_sessions: [...sessions.values()].map(s => ({ file: s.item.name, person: s.person, persist: s.persist })) }),
    reset() {
      sessions.clear()
      timeouts = { left: 0, done: false }
    },
  }
}

export const WORKBOOK_FOLLOWS: readonly string[] = [`${DOCS}/api/resources/excel`, `${DOCS}/workbook-error-codes`, `${DOCS}/workbook-error-handling`, `${DOCS}/workbook-best-practice`]
export const WORKBOOK_REFUSALS: readonly Refusal[] = [
  { what: 'Excel with a token of the app in its own name, or without `Files.ReadWrite`, for reading too', answer: '403', document: `${DOCS}/api/table-list-rows` },
  { what: 'A row with too few or too many values, or a place that is not an address', answer: '400 badRequest, invalidArgument', document: `${DOCS}/workbook-error-handling` },
  { what: 'A sheet, table, column or row that is not there', answer: '404 notFound, itemNotFound', document: `${DOCS}/workbook-error-handling` },
  { what: 'A session that ended: 5 minutes without a call, 7 when it keeps nothing', answer: '404 notFound, invalidSessionReCreatable', document: `${DOCS}/api/resources/excel` },
  { what: 'A change while another person has locked the workbook', answer: '409 conflict, accessConflict', document: `${DOCS}/workbook-error-handling` },
  { what: 'A file that is no workbook', answer: '400 badRequest, unsupportedWorkbook', document: `${DOCS}/workbook-error-handling` },
  { what: 'A call that takes too long (command `excel`)', answer: '504 gatewayTimeout: "The appropriate response to this error is to repeat the request"', document: `${DOCS}/api/table-post-rows` },
  { what: 'A call of more than 5 MB, a new sheet with a name that is there, rows into a table that has another one below', answer: '413 payloadTooLarge, 409 itemAlreadyExists, 409 insertDeleteConflict', document: `${DOCS}/workbook-error-handling` },
  { what: 'More than 1,500 calls of Excel in 10 seconds', answer: '429 TooManyRequests with retry-after', document: `${DOCS}/throttling-limits#excel-service-limits` },
]
