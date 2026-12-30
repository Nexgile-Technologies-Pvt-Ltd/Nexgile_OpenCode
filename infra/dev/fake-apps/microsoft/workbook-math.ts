/**
 * Values in the made-up Excel (ACT-1, #2135): what a formula gives, what a typed text becomes, and what a cell shows in the language of the workbook.
 *
 * - https://support.microsoft.com/en-us/office/using-structured-references-with-excel-tables-f5ed2452-2337-4f71-bed3-c8ae6d2b276e
 * - https://support.microsoft.com/en-us/office/remove-or-allow-a-circular-reference-in-excel-8540bd0f-6e97-4483-bcf7-1b49cd50d123 (it shows 0)
 * - https://support.microsoft.com/en-us/office/number-format-codes-in-excel-for-mac-5026bbd6-04bc-48cd-bf33-80f18b4eae68
 * - https://support.microsoft.com/en-us/office/stop-automatically-changing-numbers-to-dates-452bd2db-cc96-47d1-81e4-72cec11c4ed8 ("3/4" is a day)
 */
import { entered, LOCALES, serialOf, shown, type Grid, type Locale, type Plain } from '../google/sheet-cells.ts'
import { calculator, CellError, type Result } from '../google/sheet-formulas.ts'
import { functionNamed } from '../google/sheet-functions.ts'
import { isRecord } from '../core.ts'
import { sheetInAddress, withSheet } from './xlsx-chart.ts'
import { at, COLUMNS, isSame, rewritten, ROWS } from './workbook-moves.ts'
import { addressOf, bodyOf, columnName, columnsOf, hiddenRows, placeOf, type Sheet, type Table, type Value, type Workbook } from './xlsx.ts'

export type Language = 'en' | 'de'
const locale = (language: Language): Locale => LOCALES[language === 'de' ? 'de_DE' : 'en_US']!
const EN = locale('en')

/** The functions that the calculator has by itself. */
const KNOWN = /^(SUM|AVERAGE|MIN|MAX|COUNT|COUNTA|COUNTIF|SUMIF|IF|IFERROR|AND|OR|NOT|ROUND|ABS|LEN|UPPER|LOWER|TRIM|CONCATENATE|TODAY|NOW|DATE|YEAR|MONTH|DAY|HYPERLINK|VLOOKUP|TRUE|FALSE)$/
const isPlayed = (formula: string) => [...formula.replace(/"(?:[^"]|"")*"/g, '').matchAll(/([A-Za-z_][\w.]*)\s*\(/g)].every(([, name]) => KNOWN.test(name!.toUpperCase()) || functionNamed(name!.toUpperCase().replace(/^_XLFN\./, '')) !== undefined)

/** `Payments[Amount]`, `[@Amount]`, `Payments[[#Totals],[Amount]]` as an address. */
function inTable(book: Workbook, written: string, home: Sheet, row: number, column: number): string {
  const cut = written.indexOf('[')
  const name = written.slice(0, cut)
  const table = name === '' ? book.tables.find(one => one.sheet === home && row >= one.place.top && row <= one.place.bottom && column >= one.place.left && column <= one.place.right) : book.tables.find(one => isSame(one.name, name))
  if (!table) return '#REF!'
  const parts = written.slice(cut + 1, -1)
  const said = parts.startsWith('[') || parts.startsWith('@[') ? [...parts.matchAll(/\[((?:'.|[^\]'])*)\]/g)].map(([, one]) => one!) : [parts]
  const isRow = parts.startsWith('@') || said.some(one => /^#this row$/i.test(one))
  const areas = said.map(one => one.replace(/^@/, '')).filter(one => /^#(?!this row)/i.test(one)).map(one => one.toLowerCase())
  const names = said.map(one => one.replace(/^@/, '')).filter(one => one !== '' && !one.startsWith('#')).map(one => one.replace(/'(.)/g, '$1'))
  const all = columnsOf(table)
  const found = names.map(one => all.findIndex(other => isSame(other, one)))
  if (found.includes(-1)) return '#REF!'
  const body = bodyOf(table)
  const rows = isRow ? { top: row, bottom: row } : areas.includes('#all') ? table.place : areas.includes('#totals') ? { top: table.place.bottom, bottom: table.place.bottom } : areas.includes('#headers') ? { top: table.place.top, bottom: areas.includes('#data') ? body.bottom : table.place.top } : body
  if ((areas.includes('#totals') && !table.totals) || (isRow && (row < body.top || row > body.bottom))) return '#REF!'
  const [left, right] = found.length === 0 ? [table.place.left, table.place.right] : [table.place.left + Math.min(...found), table.place.left + Math.max(...found)]
  return withSheet(table.sheet.name, addressOf({ top: rows.top, bottom: rows.bottom, left, right }))
}
/** A formula with addresses only, as the calculator reads it. */
function resolved(book: Workbook, formula: string, home: Sheet, row: number, column: number, deep = 0): string {
  return rewritten(formula.replace(/_xlfn\./gi, ''), {
    table: written => inTable(book, written, home, row, column),
    name(sheet, name) {
      const of = sheet === '' ? home : book.sheets.find(one => isSame(one.name, sheetInAddress(`${sheet}A1`).name!))
      const found = book.names?.find(one => one.sheet === of && isSame(one.name, name)) ?? book.names?.find(one => one.sheet === null && isSame(one.name, name))
      if (!found) {
        const table = book.tables.find(one => isSame(one.name, name))
        return table ? withSheet(table.sheet.name, addressOf(bodyOf(table))) : sheet + name
      }
      const value = found.value.replace(/^=/, '')
      return deep > 5 ? '#REF!' : placeOf(sheetInAddress(value).rest) ? value : `(${resolved(book, `=${value}`, home, row, column, deep + 1).slice(1)})`
    },
  })
}
/** The table goes: what asked for its columns asks for the cells now, or finds nothing when they go too. */
export function withoutTable(book: Workbook, table: Table, isGone: boolean): void {
  for (const sheet of book.sheets) for (const [key, cell] of sheet.cells) {
    if (cell.formula === null) continue
    const [row, column] = at(key)
    const formula = rewritten(cell.formula, { table: written => {
      const name = written.slice(0, written.indexOf('['))
      const isOurs = name === '' ? sheet === table.sheet && row >= table.place.top && row <= table.place.bottom && column >= table.place.left && column <= table.place.right : isSame(name, table.name)
      if (!isOurs) return written
      const address = isGone ? '#REF!' : inTable(book, written, sheet, row, column)
      return isSame(sheetInAddress(address).name ?? '', sheet.name) ? sheetInAddress(address).rest : address
    } })
    if (formula !== cell.formula) sheet.cells.set(key, { ...cell, formula })
  }
}
const isBroken = (formula: string) => /#REF!/.test(formula.replace(/"(?:[^"]|"")*"/g, ''))

function gridsOf(book: Workbook): Grid[] {
  return book.sheets.map((sheet, id): Grid => {
    const cells: Grid['cells'] = []
    for (const [key, { value, formula }] of sheet.cells) {
      const [row, column] = at(key)
      const isOurs = formula !== null && isPlayed(formula)
      ;(cells[row] ??= [])[column] = { value: isOurs ? null : value, formula: isOurs ? resolved(book, formula, sheet, row, column) : null, format: null }
    }
    const filtered = new Set(book.tables.filter(one => one.sheet === sheet).flatMap(hiddenRows))
    return { id, title: sheet.name, hidden: sheet.hidden, rows: ROWS, columns: COLUMNS, frozen: 0, cells, ...(filtered.size > 0 && { filtered }) }
  })
}
const plain = (value: Result): Plain => (value instanceof CellError ? (value.code === '#ERROR!' ? '#NAME?' : value.code) : value)

/** Gives every formula its value of now. One with a function that is not played keeps the value that the file brought along. */
export function calculate(book: Workbook, now: () => number): void {
  if (!book.sheets.some(sheet => [...sheet.cells.values()].some(({ formula }) => formula !== null))) return
  const grids = gridsOf(book)
  const look = calculator(grids, EN, now, { circle: 0 })
  for (const [i, sheet] of book.sheets.entries()) for (const [key, cell] of sheet.cells) {
    if (cell.formula === null) continue
    const [row, column] = at(key)
    if (!isPlayed(cell.formula)) {
      if (cell.value === null) sheet.cells.set(key, { ...cell, value: '#NAME?' })
      continue
    }
    if (isBroken(grids[i]!.cells[row]![column]!.formula!)) {
      sheet.cells.set(key, { ...cell, value: '#REF!' })
      continue
    }
    const { value, format } = look(grids[i]!, row, column)
    // a day that was calculated is shown as one
    sheet.cells.set(key, { ...cell, value: plain(value) ?? 0, format: cell.format ?? (format ? format.pattern.replace(/[A-Z]/g, letter => letter.toLowerCase()) : null) })
  }
}

/** `POST /workbook/functions/{name}`: the arguments in the order of the function. Null: this function is not played. */
export function resultOf(book: Workbook, name: string, args: readonly unknown[], now: () => number): { value: Plain; error: string | null } | null {
  // a list among the arguments stands in cells of its own
  const lists = args.filter(arg => Array.isArray(arg)).map(list => (list as unknown[]).flat().map((value): { value: Plain; formula: null; format: null } => ({ value: value as Plain, formula: null, format: null })))
  let row = 1
  const formula = `=${name}(${args.map(arg => (Array.isArray(arg) ? `A${++row}:${columnName(Math.max(0, arg.flat().length - 1))}${row}` : written(arg))).join(',')})`
  if (!isPlayed(formula)) return null
  const grid: Grid = { id: -1, title: '\u0000', hidden: true, rows: ROWS, columns: COLUMNS, frozen: 0, cells: [[{ value: null, formula, format: null }], ...lists] }
  const { value } = calculator([...gridsOf(book), grid], EN, now, { circle: 0 })(grid, 0, 0)
  return value instanceof CellError ? { value: null, error: String(plain(value)) } : { value: value ?? 0, error: null }
}
function written(value: unknown): string {
  if (isRecord(value) && typeof value.Address === 'string') return value.Address
  if (typeof value === 'number') return value < 0 ? `(${value})` : String(value)
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE'
  return `"${String(value ?? '').replaceAll('"', '""')}"`
}

/** What a person gets who types this into a cell: a number, a day, a percentage, or the text itself. */
export function typedIn(text: string, language: Language, now: () => number): { value: Plain; format: string | null } {
  const short = /^\s*(\d{1,2})([/.-])(\d{1,2})\.?\s*$/.exec(text)
  // a day without its year is one of this year; in English a point makes a number
  if (short && !(language === 'en' && short[2] === '.')) {
    const [day, month] = language === 'de' ? [Number(short[1]), Number(short[3])] : [Number(short[3]), Number(short[1])]
    const year = new Date(Date.UTC(1899, 11, 30) + now() * 86_400_000).getUTCFullYear()
    if (month >= 1 && month <= 12 && day >= 1 && day <= new Date(Date.UTC(year, month, 0)).getUTCDate()) return { value: serialOf(year, month, day), format: 'd-mmm' }
  }
  const { value, format } = entered(text, locale(language))
  return { value: typeof value === 'string' ? text : value, format: format?.pattern.replace(/[A-Z]/g, letter => letter.toLowerCase()) ?? null }
}

const MONTHS = { en: 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec', de: 'Jan Feb Mrz Apr Mai Jun Jul Aug Sep Okt Nov Dez' }
const ERRORS: Record<string, string> = { '#VALUE!': '#WERT!', '#REF!': '#BEZUG!', '#N/A': '#NV' }
/** The text of a cell as the person sees it. */
export function textOf(value: Value, format: string | null, language: Language): string {
  if (value === null || value === '') return ''
  const words = locale(language)
  if (typeof value === 'string') return language === 'de' ? (ERRORS[value] ?? value) : value
  if (typeof value === 'boolean') return value ? words.yes : words.no
  if (format === null || format === 'General' || format === '@') return String(Number(value.toPrecision(11))).replace('.', words.decimal)
  const code = format.replace(/"[^"]*"|\\./g, '')
  const span = /\[(h+|m+|s+)\]/i.exec(code)
  if (span) {
    const seconds = Math.round(value * 86_400)
    const [hours, minutes, rest] = [Math.floor(seconds / 3600), Math.floor(seconds / 60), seconds % 60]
    const two = (n: number) => String(n).padStart(2, '0')
    return span[1]!.startsWith('h') ? `${hours}:${two(minutes % 60)}${/s/.test(code) ? `:${two(rest)}` : ''}` : span[1]!.startsWith('m') ? `${minutes}:${two(rest)}` : String(seconds)
  }
  if (/[ymdhs]/i.test(code.replace(/\[[^\]]*\]|e\+/gi, '')) && !/[#?]|0(?!\.0*$)/.test(code)) {
    const month = /m{3,}/i.exec(code) ? MONTHS[language].split(' ')[new Date(Date.UTC(1899, 11, 30) + Math.round(value * 86_400_000)).getUTCMonth()]! : ''
    return shown(value, { type: 'DATE', pattern: format.replace(/\[[^\]]*\]|;@$/g, '').replace(/m{3,}/gi, `"${month}"`).replace(/AM\/PM/i, 'am/pm') }, words)
  }
  if (/general/i.test(code)) return format.replace(/general/i, String(value).replace('.', words.decimal)).replace(/"/g, '')
  return shown(value, { type: 'NUMBER', pattern: format.replace(/\[[^\]]*\]|_./g, '') }, words)
}
