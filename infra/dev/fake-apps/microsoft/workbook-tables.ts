/**
 * Tables in the made-up Excel (BAS-3, #1982; ACT-1, #2135).
 *
 * - https://learn.microsoft.com/en-us/graph/api/resources/table and the pages of its methods
 * - https://learn.microsoft.com/en-us/graph/api/resources/tablecolumn, https://learn.microsoft.com/en-us/graph/api/resources/filter
 * - https://learn.microsoft.com/en-us/graph/api/resources/tablesort, https://learn.microsoft.com/en-us/graph/api/resources/sortfield
 */
import { isRecord } from '../core.ts'
import { textOf, withoutTable } from './workbook-math.ts'
import { closeUp, copied, crosses, isSame, makeRoom, rewritten, tableNamed } from './workbook-moves.ts'
import { EMPTY, excel, hindered, missing, notPlayed, taken, wrong, type Do, type Kit } from './workbook-kit.ts'
import { sortRows } from './workbook-sort.ts'
import { bodyOf, cellKey, columnsOf, hiddenRows, type Filter, type Place, type Sheet, type Table, type Value, type Workbook } from './xlsx.ts'
import type { Answer } from '../core.ts'
import type { GraphCall } from './graph.ts'

export function tablesOf(kit: Kit): Record<string, Do> {
  const { base, open, set, typed, gridIn, valuesAt, sheetIn, tableIn, rangeIn, tableShown, range, headed, list, rowsOf } = kit

  /** The formula of a column that calculates: Excel puts it into each new row. */
  function calculatedIn(table: Table, column: number): { formula: string; row: number } | null {
    const body = bodyOf(table)
    const first = table.sheet.cells.get(cellKey(body.top, column))?.formula
    if (!first) return null
    for (let row = body.top + 1; row <= body.bottom; row++) if (table.sheet.cells.get(cellKey(row, column))?.formula !== copied(first, row - body.top, 0)) return null
    return { formula: first, row: body.top }
  }
  /** A formula or a chart over the whole column takes the new rows in. */
  function grown(book: Workbook, table: Table, before: Place, added: { top: number; bottom: number }): void {
    const { sheet } = table
    const body = bodyOf(table)
    if (body.bottom === before.bottom) return
    const wider = (written: string, home: Sheet) => rewritten(written, {
      reference(of, reference) {
        const found = /^(\$?[A-Z]{1,3}\$?)(\d+):(\$?[A-Z]{1,3}\$?)(\d+)$/i.exec(reference)
        const isHere = of === '' ? home === sheet : isSame(rangeSheet(of), sheet.name)
        if (!found || !isHere || Number(found[4]) !== before.bottom + 1 || Number(found[2]) < table.place.top + 1 || Number(found[2]) > before.top + 1) return of + reference
        const { place } = rangeIn(book, reference, sheet)
        return place.left < table.place.left || place.right > table.place.right ? of + reference : `${of}${found[1]}${found[2]}:${found[3]}${body.bottom + 1}`
      },
    })
    for (const one of book.sheets) {
      for (const [key, cell] of one.cells) if (cell.formula !== null && !(one === sheet && Number(key.split(',')[0]) >= added.top && Number(key.split(',')[0]) <= added.bottom)) one.cells.set(key, { ...cell, formula: wider(`=${cell.formula.slice(1)}`, one) })
      for (const chart of one.charts ?? []) if (chart.source) chart.source = wider(chart.source, one)
    }
  }
  const rangeSheet = (written: string) => written.replace(/!$/, '').replace(/^'(.*)'$/s, '$1').replaceAll("''", "'")

  function addRows(book: Workbook, table: Table, values: unknown, index: unknown): { index: number; values: Value[][] } {
    open(table.sheet)
    const width = table.place.right - table.place.left + 1
    // "values": a grid; one row may come as a list
    const rows = Array.isArray(values) && values.length > 0 && values.every(row => !Array.isArray(row)) ? [values] : values
    if (!Array.isArray(rows) || rows.length === 0 || rows.some(row => !Array.isArray(row) || row.length !== width)) throw wrong(`The number of rows or columns in the input array doesn't match the size or dimensions of the range: a row of ${table.name} has ${width} values.`)
    const has = rowsOf(table)
    const at = index === null || index === undefined ? has : Number(index)
    if (!Number.isInteger(at) || at < 0 || at > has) throw wrong(`The table has ${has} rows: index is from 0 to ${has}, or null for the end.`)
    const more = has === 0 ? rows.length - 1 : rows.length
    const before = bodyOf(table)
    const top = before.top + at
    const formulas = has === 0 ? [] : Array.from({ length: width }, (_x, i) => calculatedIn(table, table.place.left + i))
    const model = Array.from({ length: width }, (_x, i) => table.sheet.cells.get(cellKey(at > 0 ? top - 1 : before.top, table.place.left + i)))
    if (more > 0) {
      const from = top + (has === 0 ? 1 : 0)
      const below = book.tables.find(t => t !== table && t.sheet === table.sheet && t.place.top > table.place.bottom && t.place.left <= table.place.right && t.place.right >= table.place.left)
      if (below) throw excel(409, 'conflict', 'insertDeleteConflict', `The insert or delete operation attempted resulted in a conflict: the table ${below.name} is below.`)
      const isInside = from <= table.place.bottom
      hindered(makeRoom(book, table.sheet, { ...table.place, top: from, bottom: from + more - 1 }, 'Down'))
      if (!isInside) table.place.bottom += more
      // the first row of the body goes down with the rest, and the table begins where it did
      if (from === before.top && !table.header) table.place.top = before.top
    }
    for (const [r, row] of (rows as unknown[][]).entries()) for (const [n, value] of row.entries()) {
      const column = table.place.left + n
      // a new row looks like the one above it
      if (more > 0 && model[n] && (model[n].format || model[n].look)) set(table.sheet, top + r, column, { format: model[n].format, ...(model[n].look && { look: model[n].look }) })
      const calculated = formulas[n]
      if (value === null && calculated) set(table.sheet, top + r, column, { value: null, formula: copied(calculated.formula, top + r - calculated.row, 0) })
      else typed(table.sheet, top + r, column, value)
    }
    grown(book, table, before, { top, bottom: top + rows.length - 1 })
    return { index: at, values: valuesAt(table.sheet, { ...table.place, top, bottom: top + rows.length - 1 }) }
  }
  function rowAt(table: Table, text: string): Place {
    const index = /^\d+$/.test(text) ? Number(text) : -1
    if (index < 0 || index >= rowsOf(table)) throw missing(`row ${text.slice(0, 40)}`)
    const top = bodyOf(table).top + index
    return { ...table.place, top, bottom: top }
  }
  function addTable(book: Workbook, address: unknown, headers: unknown, sheet: Sheet | null): Table {
    const at = rangeIn(book, String(address ?? ''), sheet)
    open(at.sheet)
    if (headers !== undefined && typeof headers !== 'boolean') throw wrong('hasHeaders is true or false.')
    if (book.tables.some(t => t.sheet === at.sheet && crosses(t.place, at.place))) throw excel(400, 'badRequest', 'invalidArgument', "A table can't overlap another table.")
    if (at.sheet.merged?.some(one => crosses(one, at.place))) at.sheet.merged = at.sheet.merged.filter(one => !crosses(one, at.place))
    if (headers !== true) {
      // "Excel generates header shifting the data down by one row"
      hindered(makeRoom(book, at.sheet, { ...at.place, bottom: at.place.top }, 'Down'))
      at.place.bottom++
    }
    if (at.place.top === at.place.bottom) at.place.bottom++
    const id = Math.max(0, ...book.tables.map(t => t.id)) + 1
    let n = id
    while (book.tables.some(t => isSame(t.name, `Table${n}`))) n++
    const table: Table = { id, name: `Table${n}`, sheet: at.sheet, place: at.place, header: true, totals: false }
    headed(book, table, [])
    book.tables.push(table)
    return table
  }

  const table = (work: (table: Table, book: Workbook, at: Record<string, string>, c: GraphCall) => Answer): Do => (book, at, c) => work(tableIn(book, at.table!, at.sheet === undefined ? null : sheetIn(book, at.sheet)), book, at, c)
  const ofTable = (part: (table: Table) => Place) => range((book, at) => {
    const found = tableIn(book, at.table!, at.sheet === undefined ? null : sheetIn(book, at.sheet))
    return { sheet: found.sheet, place: part(found) }
  })
  const column = (of: Table, name: string) => {
    const names = columnsOf(of)
    const index = names.findIndex((n, i) => isSame(n, name) || String(i + 1) === name)
    if (index < 0) throw missing(`the column ${JSON.stringify(name.slice(0, 80))}`)
    return { name: names[index]!, index }
  }
  const columnPlace = (of: Table, index: number): Place => ({ ...of.place, left: of.place.left + index, right: of.place.left + index })
  const columnShown = (of: Table, index: number) => ({ id: String(index + 1), name: columnsOf(of)[index]!, index, values: valuesAt(of.sheet, columnPlace(of, index)) })
  const ofColumn = (part: (table: Table) => Place) => range((book, at) => {
    const t = tableIn(book, at.table!, at.sheet === undefined ? null : sheetIn(book, at.sheet))
    const { index } = column(t, at.column!)
    return { sheet: t.sheet, place: { ...part(t), left: t.place.left + index, right: t.place.left + index } }
  })
  const rowShown = (of: Table, index: number) => ({ index, values: valuesAt(of.sheet, rowAt(of, String(index))) })
  const [readTable] = ofTable(t => t.place)
  const readHeadOf = (t: Table) => {
    if (!t.header) throw missing('a row of names')
    return { ...t.place, bottom: t.place.top }
  }
  const totalsOf = (t: Table) => {
    if (!t.totals) throw missing('a row of totals')
    return { ...t.place, top: t.place.bottom }
  }
  const [readHead, writeHead] = ofTable(readHeadOf)
  const [readBody] = ofTable(bodyOf)
  const [readTotals, writeTotals] = ofTable(totalsOf)
  const [readColumn, writeColumn] = ofColumn(t => t.place)
  const [readColumnBody, writeColumnBody] = ofColumn(bodyOf)

  function changed(t: Table, book: Workbook, c: GraphCall): void {
    const { name, showHeaders, showTotals, style, showBandedRows } = c.body
    open(t.sheet)
    if (name !== undefined) {
      if (typeof name !== 'string' || !/^[\p{L}_\\][\p{L}\p{N}_.\\]{0,254}$/u.test(name) || /^[A-Z]{1,3}\d+$/i.test(name) || /^[rc]$/i.test(name)) throw wrong('A table has a name of letters, digits, points and _ that begins with a letter and is no address.')
      if (book.tables.some(other => other !== t && isSame(other.name, name)) || book.names?.some(one => isSame(one.name, name))) throw taken()
      tableNamed(book, t.name, { name })
      t.name = name
    }
    if (typeof style === 'string') {
      if (!/^TableStyle(Light([1-9]|1\d|2[01])|Medium([1-9]|1\d|2[0-8])|Dark([1-9]|1[01]))$/.test(style)) throw wrong('TableStyleLight1 to 21, TableStyleMedium1 to 28 or TableStyleDark1 to 11.')
      t.style = style
    }
    if (typeof showBandedRows === 'boolean') t.banded = showBandedRows
    if (showHeaders !== undefined && showHeaders !== t.header) throw notPlayed('a table without its row of names')
    if (typeof showTotals === 'boolean' && showTotals !== t.totals) {
      const { bottom, left, right } = t.place
      if (showTotals) {
        hindered(makeRoom(book, t.sheet, { top: bottom + 1, bottom: bottom + 1, left, right }, 'Down'))
        t.place.bottom++
        t.totals = true
        set(t.sheet, bottom + 1, left, { value: 'Total', formula: null })
        const numbers = valuesAt(t.sheet, { ...bodyOf(t), left: right }).flat().every(value => typeof value === 'number')
        if (right > left) set(t.sheet, bottom + 1, right, { value: null, formula: `=SUBTOTAL(${numbers ? 109 : 103},[${columnsOf(t).at(-1)!.replace(/['#[\]]/g, sign => `'${sign}`)}])` })
      } else {
        t.place.bottom--
        t.totals = false
        for (let n = left; n <= right; n++) t.sheet.cells.delete(cellKey(bottom, n))
      }
    }
  }
  function filterIn(t: Table, index: number, criteria: unknown): Filter {
    if (!isRecord(criteria)) throw wrong('criteria says what to show: filterOn with values, or with criterion1.')
    const { filterOn, values, criterion1, criterion2, operator } = criteria
    if (filterOn === 'Values') {
      if (!Array.isArray(values) || values.length === 0 || values.some(one => typeof one !== 'string')) throw wrong('values is a list of texts, as the cells show them.')
      // a filter compares with what the person sees: "1.234,50 €", not 1234.5
      const { top, bottom } = bodyOf(t)
      const cells = Array.from({ length: bottom - top + 1 }, (_x, i) => t.sheet.cells.get(cellKey(top + i, t.place.left + index)) ?? EMPTY)
      return { values: values.flatMap((one: string) => {
        const same = cells.filter(cell => isSame(textOf(cell.value, cell.format, kit.language()), one)).map(cell => String(cell.value ?? ''))
        return same.length > 0 ? [...new Set(same)] : [one]
      }) }
    }
    if (filterOn === 'Custom') {
      if (typeof criterion1 !== 'string' || (criterion2 !== undefined && criterion2 !== null && typeof criterion2 !== 'string') || (operator !== undefined && operator !== 'And' && operator !== 'Or')) throw wrong('criterion1 is a text such as ">5"; with criterion2 the operator is And or Or.')
      return { first: criterion1, ...(typeof criterion2 === 'string' && { second: criterion2, both: operator !== 'Or' }) }
    }
    throw ['BottomItems', 'BottomPercent', 'CellColor', 'Dynamic', 'FontColor', 'TopItems', 'TopPercent', 'Icon'].includes(String(filterOn)) ? notPlayed(`a filter on ${String(filterOn)}`) : wrong('filterOn is Values, Custom or another kind of filter.')
  }
  const filterShown = (filter: Filter | undefined) => (!filter ? null : filter.values ? { filterOn: 'Values', values: filter.values, criterion1: null, criterion2: null, operator: 'And' } : { filterOn: 'Custom', values: null, criterion1: filter.first, criterion2: filter.second ?? null, operator: filter.second !== undefined && !filter.both ? 'Or' : 'And' })

  return {
    'GET ': (book, at, c) => list(c, book.tables.filter(t => at.sheet === undefined || t.sheet === sheetIn(book, at.sheet)).map(tableShown)),
    // The page of the workbook says 200, the page of a worksheet 201
    'POST /add': (book, at, c) => ({ status: at.sheet === undefined ? 200 : 201, body: tableShown(addTable(book, c.body.address, c.body.hasHeaders, at.sheet === undefined ? null : sheetIn(book, at.sheet))) }),
    'GET /{table}': table((t, _book, _at, c) => base.one(c, tableShown(t))),
    'PATCH /{table}': table((t, book, _at, c) => {
      changed(t, book, c)
      return base.one(c, tableShown(t))
    }),
    'DELETE /{table}': table((t, book) => {
      open(t.sheet)
      withoutTable(book, t, true)
      book.tables.splice(book.tables.indexOf(t), 1)
      for (let r = t.place.top; r <= t.place.bottom; r++) for (let n = t.place.left; n <= t.place.right; n++) t.sheet.cells.delete(cellKey(r, n))
      return { status: 200 }
    }),
    'POST /{table}/convertToRange': table((t, book, _at, c) => {
      open(t.sheet)
      withoutTable(book, t, false)
      book.tables.splice(book.tables.indexOf(t), 1)
      return { status: 200, body: kit.rangeShown(book, t.sheet, t.place, c.query.get('$select')) }
    }),
    'POST /{table}/clearFilters': table(t => {
      open(t.sheet, 'autoFilter')
      delete t.filters
      return { status: 200 }
    }),
    'POST /{table}/reapplyFilters': table(t => {
      open(t.sheet, 'autoFilter')
      return { status: 200 }
    }),
    'GET /{table}/worksheet': table((t, book, _at, c) => base.one(c, kit.sheetShown(book, t.sheet))),
    'POST /{table}/sort/apply': table((t, _book, _at, c) => {
      open(t.sheet)
      sortRows(kit, t.sheet, bodyOf(t), { fields: c.body.fields, matchCase: c.body.matchCase }, new Set(hiddenRows(t)))
      return { status: 200 }
    }),
    'GET /{table}/columns': table((t, _book, _at, c) => list(c, columnsOf(t).map((_name, i) => columnShown(t, i)))),
    'POST /{table}/columns': table((t, book, _at, c) => {
      open(t.sheet)
      const { place } = t
      const width = place.right - place.left + 1
      const { index, values, name } = c.body
      const at = index === null || index === undefined ? width : Number(index)
      if (!Number.isInteger(at) || at < 0 || at > width) throw wrong(`The table has ${width} columns: index is from 0 to ${width}, or null for the end.`)
      const [left, right] = [place.left, place.right]
      const cells = { ...place, left: left + at, right: left + at }
      const held = values === undefined || values === null ? null : gridIn(Array.isArray(values) && values.every(one => !Array.isArray(one)) ? values.map(one => [one]) : values, cells, 'a column of this table')
      const before = columnsOf(t)
      hindered(makeRoom(book, t.sheet, cells, 'Right'))
      Object.assign(t.place, { left, right: right + 1 })
      if (t.filters) t.filters = new Map([...t.filters].map(([n, filter]) => [n >= at ? n + 1 : n, filter]))
      if (held) for (const [r, row] of held.entries()) typed(t.sheet, place.top + r, left + at, row[0])
      if (typeof name === 'string' && name !== '') set(t.sheet, place.top, left + at, { value: name, formula: null })
      headed(book, t, before.toSpliced(at, 0, columnsOf(t)[at]!))
      return { status: 201, body: columnShown(t, at) }
    }),
    'GET /{table}/columns/{column}': table((t, _book, at, c) => base.one(c, columnShown(t, column(t, at.column!).index))),
    'PATCH /{table}/columns/{column}': table((t, book, at, c) => {
      open(t.sheet)
      const { index } = column(t, at.column!)
      const before = columnsOf(t)
      if (c.body.values !== undefined) for (const [r, [value]] of gridIn(c.body.values, columnPlace(t, index), 'the column').entries()) typed(t.sheet, t.place.top + r, t.place.left + index, value)
      if (typeof c.body.name === 'string' && c.body.name !== '') {
        if (before.some((name, i) => i !== index && isSame(name, String(c.body.name)))) throw taken()
        set(t.sheet, t.place.top, t.place.left + index, { value: c.body.name, formula: null })
      }
      headed(book, t, before)
      return base.one(c, columnShown(t, index))
    }),
    'DELETE /{table}/columns/{column}': table((t, book, at) => {
      open(t.sheet)
      const { index } = column(t, at.column!)
      if (t.place.left === t.place.right) throw wrong('A table keeps its last column: delete the table.')
      hindered(closeUp(book, t.sheet, columnPlace(t, index), 'Left'))
      if (t.filters) t.filters = new Map([...t.filters].filter(([n]) => n !== index).map(([n, filter]) => [n > index ? n - 1 : n, filter]))
      return { status: 200 }
    }),
    'GET /{table}/columns/{column}/range': readColumn,
    'PATCH /{table}/columns/{column}/range': writeColumn,
    'GET /{table}/columns/{column}/dataBodyRange': readColumnBody,
    'PATCH /{table}/columns/{column}/dataBodyRange': writeColumnBody,
    'GET /{table}/columns/{column}/filter': table((t, _book, at, c) => base.one(c, { criteria: filterShown(t.filters?.get(column(t, at.column!).index)) })),
    'POST /{table}/columns/{column}/filter/apply': table((t, _book, at, c) => {
      open(t.sheet, 'autoFilter')
      const { index } = column(t, at.column!)
      const filter = filterIn(t, index, c.body.criteria)
      ;(t.filters ??= new Map()).set(index, filter)
      return { status: 200 }
    }),
    'POST /{table}/columns/{column}/filter/clear': table((t, _book, at) => {
      open(t.sheet, 'autoFilter')
      t.filters?.delete(column(t, at.column!).index)
      return { status: 200 }
    }),
    'GET /{table}/rows': table((t, _book, _at, c) => list(c, Array.from({ length: rowsOf(t) }, (_x, i) => rowShown(t, i)))),
    'POST /{table}/rows': table((t, book, _at, c) => ({ status: 201, body: addRows(book, t, c.body.values, c.body.index) })),
    'POST /{table}/rows/add': table((t, book, _at, c) => ({ status: 200, body: addRows(book, t, c.body.values, c.body.index) })),
    'GET /{table}/rows/{row}': table((t, _book, at, c) => {
      rowAt(t, at.row!)
      return base.one(c, rowShown(t, Number(at.row)))
    }),
    'PATCH /{table}/rows/{row}': table((t, _book, at, c) => {
      open(t.sheet)
      const place = rowAt(t, at.row!)
      for (const [n, value] of gridIn(Array.isArray(c.body.values) && !Array.isArray(c.body.values[0]) ? [c.body.values] : c.body.values, place, 'a row')[0]!.entries()) typed(t.sheet, place.top, place.left + n, value)
      return base.one(c, rowShown(t, Number(at.row)))
    }),
    'DELETE /{table}/rows/{row}': table((t, book, at) => {
      open(t.sheet)
      const place = rowAt(t, at.row!)
      if (rowsOf(t) > 1) hindered(closeUp(book, t.sheet, place, 'Up'))
      else for (let n = place.left; n <= place.right; n++) t.sheet.cells.delete(cellKey(place.top, n))
      return { status: 200 }
    }),
    'GET /{table}/range': readTable,
    'GET /{table}/headerRowRange': readHead,
    'PATCH /{table}/headerRowRange': writeHead,
    'GET /{table}/dataBodyRange': readBody,
    'GET /{table}/totalRowRange': readTotals,
    'PATCH /{table}/totalRowRange': writeTotals,
  }
}
