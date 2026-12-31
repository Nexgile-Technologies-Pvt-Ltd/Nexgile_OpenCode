/** A workbook for a test of the made-up Excel (ACT-1, #2135), as the command `workbook` takes it. */
import { randomUUID } from 'node:crypto'
import { BadCommand, isRecord } from '../core.ts'
import { CHART_KINDS, NO_AXIS, seriesOf, sheetInAddress, withSheet, type Chart } from './xlsx-chart.ts'
import { addressOf, cellKey, placeOf, PROTECTED, type Cell, type Sheet, type Value, type Workbook } from './xlsx.ts'

export const TAKES = [
  '`{ in: "mia" \\| "Finance", path: "Payments.xlsx", tables: { "Payments": [["Invoice", "Amount"], ["4711", 120]] } }` a person puts a workbook there, with one sheet and one table for each name; the first row holds the names of the columns.',
  'In place of `tables`: `sheets: { "April": { rows: [["Item", "Plan"], ["Rent", 1200]], cells: { "D1": "=SUM(B2:B9)" }, formats: { "B2:B9": "#,##0.00" }, tables: { "Costs": "A1:B2" }, totals: ["Costs"], merged: ["D3:E3"], hidden: true, protected: true \\| "password", allows: ["sort"], charts: { "Costs in April": { kind: "ColumnClustered", data: "A1:B2", title: "Costs" } } } }`,',
  '`names: { "Rate": "April!$G$1", "April!Head": "April!$A$1:$C$1" }` (the second one counts only in its sheet), `comments: [{ sheet: "April", at: "B2", by: "Nora Nord", text: "Too high?", replies: ["No"] }]`',
].join(' ')

const texts = (value: unknown, what: string): string[] => {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.some(one => typeof one !== 'string')) throw new BadCommand(`${what} is a list of texts`)
  return value as string[]
}
const place = (address: string) => {
  const found = placeOf(address)
  if (!found) throw new BadCommand(`${JSON.stringify(address.slice(0, 40))} is no address`)
  return found
}
const cellOf = (value: unknown): Cell | null => (typeof value === 'string' && value.startsWith('=') ? { value: null, formula: value, format: null } : ['string', 'number', 'boolean'].includes(typeof value) ? { value: value as Value, formula: null, format: null } : null)

export function madeUp(input: Record<string, unknown>, now: () => string): Workbook {
  const book: Workbook = { sheets: [], tables: [] }
  let id = 0
  const rowsIn = (sheet: Sheet, rows: unknown) => {
    for (const [r, row] of (Array.isArray(rows) ? rows : []).entries()) for (const [n, value] of (Array.isArray(row) ? row : []).entries()) {
      const cell = cellOf(value)
      if (cell) sheet.cells.set(cellKey(r, n), cell)
    }
  }
  const tables = Object.entries(isRecord(input.tables) ? input.tables : {})
  const sheets = Object.entries(isRecord(input.sheets) ? input.sheets : {})
  if (tables.length === 0 && sheets.length === 0) throw new BadCommand('tables is a record such as { "Payments": [["Invoice", "Amount"], ["4711", 120]] }')
  for (const [i, [name, rows]] of tables.entries()) {
    if (!/^[A-Za-z_]\w*$/.test(name) || !Array.isArray(rows) || !Array.isArray(rows[0]) || rows[0].length === 0) throw new BadCommand(`${JSON.stringify(name.slice(0, 40))}: a table has a name of letters and digits, and rows`)
    const sheet: Sheet = { name: tables.length === 1 ? 'Sheet1' : `Sheet${i + 1}`, hidden: false, cells: new Map() }
    rowsIn(sheet, rows)
    book.sheets.push(sheet)
    book.tables.push({ id: i + 1, name, sheet, place: { top: 0, left: 0, bottom: Math.max(1, rows.length - 1), right: rows[0].length - 1 }, header: true, totals: false })
  }
  for (const [name, said] of sheets) {
    if (!isRecord(said)) throw new BadCommand(`${JSON.stringify(name.slice(0, 40))} is a record`)
    const sheet: Sheet = { name, hidden: said.hidden === true, cells: new Map() }
    book.sheets.push(sheet)
    rowsIn(sheet, said.rows)
    for (const [address, value] of Object.entries(isRecord(said.cells) ? said.cells : {})) {
      const { top, left } = place(address)
      const cell = cellOf(value)
      if (cell) sheet.cells.set(cellKey(top, left), cell)
    }
    for (const [address, format] of Object.entries(isRecord(said.formats) ? said.formats : {})) {
      const { top, left, bottom, right } = place(address)
      for (let row = top; row <= bottom; row++) for (let column = left; column <= right; column++) sheet.cells.set(cellKey(row, column), { ...(sheet.cells.get(cellKey(row, column)) ?? { value: null, formula: null }), format: String(format) })
    }
    const totals = texts(said.totals, 'totals')
    for (const [table, address] of Object.entries(isRecord(said.tables) ? said.tables : {})) {
      const at = place(String(address))
      // Excel keeps a place for one row in a table that has none
      book.tables.push({ id: book.tables.length + 1, name: table, sheet, place: { ...at, bottom: Math.max(at.top + 1, at.bottom) }, header: true, totals: totals.includes(table) })
    }
    const merged = texts(said.merged, 'merged').map(place)
    if (merged.length > 0) sheet.merged = merged
    const allows = texts(said.allows, 'allows')
    if (allows.some(one => !PROTECTED.includes(one))) throw new BadCommand(`allows is a list of ${PROTECTED.join(', ')}`)
    // a chart may show cells of a sheet that comes later, so it is only looked at when all are there
    const charts = Object.entries(isRecord(said.charts) ? said.charts : {})
    if (charts.length > 0) sheet.charts = charts.map(([its, one]) => {
      if (!isRecord(one) || !CHART_KINDS.includes(String(one.kind ?? 'ColumnClustered'))) throw new BadCommand(`${JSON.stringify(its.slice(0, 40))}: a chart is { kind: "${CHART_KINDS.join('" | "')}", data: "A1:B2" }`)
      const { name: of, rest } = sheetInAddress(String(one.data ?? 'A1:B2'))
      const at = place(rest)
      id++
      return {
        id, name: its, kind: String(one.kind ?? 'ColumnClustered'), source: withSheet(of ?? name, addressOf(at)), by: at.right - at.left > at.bottom - at.top ? 'Rows' : 'Columns', names: new Map(),
        title: { text: String(one.title ?? 'Chart Title'), visible: one.title !== null, overlay: false }, legend: { visible: true, position: 'Bottom', overlay: false }, value: { ...NO_AXIS }, category: { ...NO_AXIS }, top: 75, left: 192, width: 360, height: 216,
      } satisfies Chart
    })
    if (said.protected) sheet.protection = { hash: typeof said.protected === 'string' ? 'CC1A' : null, allows }
  }
  for (const chart of book.sheets.flatMap(one => one.charts ?? [])) if (seriesOf(chart, book).sheet === null) throw new BadCommand(`${JSON.stringify(chart.name.slice(0, 40))}: there is no sheet of its data`)
  const names = Object.entries(isRecord(input.names) ? input.names : {})
  if (names.length > 0) book.names = names.map(([full, value]) => {
    // "April!Rate" counts only in this sheet, and Excel hides the names that it makes itself
    const [name, of] = [full.slice(full.indexOf('!') + 1), full.includes('!') ? full.slice(0, full.indexOf('!')) : null]
    const sheet = of === null ? null : (book.sheets.find(one => one.name === of) ?? null)
    if (of !== null && sheet === null) throw new BadCommand(`names: there is no sheet ${JSON.stringify(of)}`)
    return { name, sheet, value: `=${String(value).replace(/^=/, '')}`, comment: '', hidden: name.startsWith('_xl') }
  })
  if (Array.isArray(input.comments)) book.comments = input.comments.map(one => {
    if (!isRecord(one)) throw new BadCommand('comments is a list of records')
    const sheet = book.sheets.find(other => other.name === (one.sheet ?? book.sheets[0]!.name))
    if (!sheet) throw new BadCommand(`${JSON.stringify(one.sheet)} is no sheet`)
    const id = () => `{${randomUUID().toUpperCase()}}`
    return { id: id(), sheet, at: addressOf(place(sheetInAddress(String(one.at ?? 'A1')).rest)), author: String(one.by ?? 'Nora Nord'), text: String(one.text ?? ''), time: now(), replies: texts(one.replies, 'replies').map(text => ({ id: id(), author: 'Mia Member', text, time: now() })) }
  })
  return book
}
