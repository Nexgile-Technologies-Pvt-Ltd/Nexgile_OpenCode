/**
 * Workbooks of Excel in OneDrive and SharePoint: https://learn.microsoft.com/en-us/graph/api/resources/excel
 *
 * Only a person can do it: Excel takes no program, for reading neither. It wants `Files.ReadWrite` for every question, and in a library the yes of the
 * site beside it.
 *
 * Excel reads what is written as if somebody had typed it: "0042" becomes 42, "3/4" a day, and "=…" a formula. An apostrophe in front keeps a text as
 * it is, so what an agent writes never calculates and never fetches anything.
 *
 * It knows no key against repeats. So the number of rows is written down before new ones come, and the next try looks for them behind that place.
 */
import { BadInput } from '../../calls/fill.ts'
import type { Json, JsonObject } from '../../json.ts'
import type { AppFunction, FunctionParts } from '../index.ts'
import { type Asks, each, jsonIn, refusalIn, sent } from '../asking.ts'
import { columnFinder, columnName, columnNumber, columnsIn, givenIn, type Kind, numberShown, type ShownAs } from '../cells.ts'
import { zoneIn } from '../clock.ts'
import { isText } from '../common.ts'
import { listed } from './common.ts'
import { below, type Place, placeIn } from './files.ts'

type Value = string | number | boolean
interface Table { name: string; showTotals?: boolean; showHeaders?: boolean }
/** Rows and columns from 0, both ends with it. */
interface Area { sheet: string; top: number; left: number; bottom: number; right: number }

const MB = 1024 * 1024
/** "The maximum … payload size limit of 5 MB": https://learn.microsoft.com/en-us/graph/workbook-best-practice */
const MOST_BYTES = 5 * MB
/** So many cells fit well into one answer. */
const MOST_CELLS = 20_000
const MOST_LOOKS = 10
/** https://support.microsoft.com/en-us/office/excel-specifications-and-limits-1672b34d-7043-467e-8e27-269d656771c3 */
const MOST_SIGNS = 32_767

/** The workbook, and one question to it. */
interface Book extends Asks { place: Place }
function bookIn(parts: FunctionParts): Book {
  const { input } = parts
  return { ask: parts.ask, place: placeIn(input, input.file) }
}
async function asked<Answer>({ ask, place }: Book, path: string, values: JsonObject, select: string): Promise<Answer> {
  return jsonIn(await ask({ method: 'GET', path: below(place, `/workbook${path}`), query: { $select: select } }, { ...place.values, ...values }, { asFile: 4 * MOST_BYTES })) as Answer
}
const tablesOf = async (book: Book): Promise<Table[]> => (await listed<Table>(book, below(book.place, '/workbook/tables'), 1_000, { values: book.place.values, query: { $select: 'name,showHeaders,showTotals' }, page: null })).all
const sheetsOf = async (book: Book): Promise<string[]> =>
  (await listed<{ name: string; visibility?: string }>(book, below(book.place, '/workbook/worksheets'), 1_000, { values: book.place.values, query: { $select: 'name,visibility' }, page: null })).all.map(({ name }) => name)

/** `'My sheet'!A1:D10` */
export function areaOf(address: string): Area {
  const [, quoted, plain, one = '', first = '', two = one, last = first] = /^(?:'((?:[^']|'')+)'|([^'!]+))!\$?([A-Z]{1,3})\$?(\d+)(?::\$?([A-Z]{1,3})\$?(\d+))?$/.exec(address) ?? []
  const [left, right] = [columnNumber(one), columnNumber(two)]
  if (left === null || right === null) throw new TypeError('Excel gave no place in a sheet.')
  return { sheet: quoted?.replaceAll("''", "'") ?? plain!, top: Number(first) - 1, left, bottom: Number(last) - 1, right }
}
const cellsOf = ({ top, left, bottom, right }: Area): string => `${columnName(left)}${top + 1}:${columnName(right)}${bottom + 1}`

const areaOfTable = async (book: Book, table: string): Promise<Area> => areaOf((await asked<{ address: string }>(book, '/tables/{table}/range', { table }, 'address')).address)
const areaOfSheet = async (book: Book, sheet: string): Promise<Area> => areaOf((await asked<{ address: string }>(book, '/worksheets/{sheet}/usedRange(valuesOnly=true)', { sheet }, 'address')).address)
interface Cells { values: Value[][]; numberFormat: string[][]; formulas?: Value[][] }
const cellsIn = (book: Book, area: Area, select = 'values,numberFormat'): Promise<Cells> => asked<Cells>(book, "/worksheets/{sheet}/range(address='{cells}')", { sheet: area.sheet, cells: cellsOf(area) }, select)

const sameName = (one: string, other: string): boolean => one.toLowerCase() === other.trim().toLowerCase()
const named = (names: readonly string[]): string => names.slice(0, 20).map((name) => `"${name}"`).join(', ')
function tableNamed(all: readonly Table[], name: Json | undefined): Table {
  if (all.length === 0) throw new BadInput('This workbook has no table. In Excel, "Insert" and then "Table" makes one out of a list.')
  const found = isText(name) ? all.find((one) => sameName(one.name, name)) : all[0]
  if (!found) throw new BadInput(`This workbook has no table "${String(name).slice(0, 100)}". It has ${named(all.map((one) => one.name))}.`)
  return found
}

// ── Reading ───────────────────────────────────────────────────────────────────────────

const SPAN = /\[(h+|m+|s+)\]/i
/** What a number shows by its format, such as `dd.mm.yyyy hh:mm`: https://support.microsoft.com/en-us/office/number-format-codes-5026bbd6-04bc-48cd-bf33-80f18b4eae68 */
export function shownAs(format: string): ShownAs {
  // words in it and what stands in brackets say nothing about the kind of number
  const code = format.replace(/"[^"]*"|\\.|[_*]./g, '').replace(/\[[^\]]*\]/g, '').split(';')[0]!.toLowerCase()
  if (SPAN.test(format)) return 'time'
  if (/general|[#?]|e\+/.test(code)) return 'number'
  const [hasTime, hasDay] = [/[hs]/.test(code), /[yd]/.test(code) || (code.includes('m') && !/[hs]/.test(code))]
  return hasTime && hasDay ? 'moment' : hasTime ? 'time' : hasDay ? 'date' : 'number'
}
/** Excel counts a 29 February 1900 that never was, so the days before it are one too few. */
const LEAP = 60
/** The same text in every language of the workbook: `1234.5`, `2027-03-30`, `true`. */
export function textOf(value: Value | null | undefined, format = 'General'): string {
  if (typeof value === 'number') {
    const as = shownAs(format)
    if (value < 0) return numberShown(value, 'number')
    // a clock shows only the hours of the day, and a span all of them
    if (as === 'time' && !SPAN.test(format)) return numberShown(value - Math.floor(value), as)
    return numberShown((as === 'date' || as === 'moment') && value > 0 && value < LEAP ? value + 1 : value, as)
  }
  return value === null || value === undefined ? '' : String(value)
}

const listTables: AppFunction = async (parts) => {
  const book = bookIn(parts)
  const tables = await each((await tablesOf(book)).slice(0, parts.limit + 1), async ({ name }) => {
    const area = await areaOfTable(book, name)
    const { value } = await asked<{ value: Array<{ name: string }> }>(book, '/tables/{table}/columns', { table: name }, 'name')
    return { table: name, area, columns: value.map((column) => column.name) }
  }, 4)
  const sheets = await each((await sheetsOf(book)).slice(0, parts.limit + 1), async (sheet) => ({ sheet, area: tables.some(({ area }) => area.sheet === sheet) ? null : await areaOfSheet(book, sheet) }), 4)
  return {
    tables: [
      ...tables.map(({ table, area, columns }) => ({ table, sheet: area.sheet, columns, firstRow: area.top + 1, lastRow: area.bottom + 1 })),
      // a list that nobody has made a table is still there to be read
      ...sheets.flatMap(({ sheet, area }) => (area === null ? [] : [{ table: null, sheet, columns: [], firstRow: area.top + 1, lastRow: area.bottom + 1 }])),
    ],
  }
}

/** What is to be read: the table or the sheet that is named, and else the first table, or the first sheet when there is none. */
async function areaIn(book: Book, input: JsonObject): Promise<Area> {
  if (isText(input.table) && isText(input.sheet)) throw new BadInput('Name a table or a sheet, not both.')
  if (!isText(input.sheet)) {
    const tables = await tablesOf(book)
    if (tables.length > 0 || isText(input.table)) return areaOfTable(book, tableNamed(tables, input.table).name)
  }
  const sheets = await sheetsOf(book)
  const sheet = isText(input.sheet) ? sheets.find((one) => sameName(one, input.sheet as string)) : sheets[0]
  if (sheet === undefined) throw new BadInput(`This workbook has no sheet "${String(input.sheet).slice(0, 100)}". It has ${named(sheets)}.`)
  return areaOfSheet(book, sheet)
}

const readRows: AppFunction = async (parts) => {
  const { input, limit } = parts
  const book = bookIn(parts)
  const area = await areaIn(book, input)
  const [left, right] = columnsIn(input.columns, area.right - area.left + 1, area.left)
  const rows: JsonObject[] = []
  let next = Math.max(area.top, Number(input.fromRow ?? 1) - 1)
  for (let look = 0, size = limit + 1; next <= area.bottom && rows.length <= limit && look < MOST_LOOKS; look++, size *= 2) {
    const bottom = Math.min(area.bottom, next + Math.max(1, Math.min(size, Math.floor(MOST_CELLS / (right - left + 1)))) - 1)
    const { values, numberFormat } = await cellsIn(book, { sheet: area.sheet, top: next, left, bottom, right })
    for (const [at, row] of values.entries()) {
      const texts = row.map((value, column) => textOf(value, numberFormat[at]?.[column]))
      while (texts.at(-1) === '') texts.pop()
      if (texts.length > 0) rows.push({ row: next + at + 1, values: texts })
    }
    next = bottom + 1
  }
  if (next <= area.bottom && rows.length <= limit) parts.note(`Up to row ${next} this was looked through. Read on with "fromRow": ${next + 1}.`)
  return { rows }
}

// ── Writing ───────────────────────────────────────────────────────────────────────────

interface Cell { kind: Kind; value: Value }
/** Null leaves a cell to Excel, which fills in the formula of its column. */
const asTyped = (cell: Cell | null): Json => (cell === null ? null : cell.kind === 'text' ? `'${cell.value}` : cell.value)
const isSame = (cell: Cell | null, there: Value | undefined): boolean => cell === null || (typeof cell.value === 'number' ? typeof there === 'number' && Math.abs(cell.value - there) < 1e-6 * Math.max(1, Math.abs(cell.value)) : cell.value === there)
const DAY_FORMAT = 'yyyy-mm-dd'
const MOMENT_FORMAT = 'yyyy-mm-dd hh:mm'
const isDay = (cell: Cell | null): boolean => cell?.kind === 'date' || cell?.kind === 'moment'

const addRows: AppFunction = async (parts) => {
  const { input, known, writeDown } = parts
  const book = bookIn(parts)
  const table = tableNamed(await tablesOf(book), input.table)
  const [area, { value: columns }] = await Promise.all([areaOfTable(book, table.name), asked<{ value: Array<{ name: string }> }>(book, '/tables/{table}/columns', { table: table.name }, 'name')])
  const width = area.right - area.left + 1
  const data: Area = { ...area, top: area.top + (table.showHeaders === false ? 0 : 1), bottom: area.bottom - (table.showTotals === true ? 1 : 0) }
  const { wanted, isEmpty } = await rowsIn(parts, book, { ...data, top: Math.max(data.top, data.bottom - 1) }, columnFinder(columns.map(({ name }) => name), { width, from: area.left, what: `The table "${table.name}"`, where: 'It' }))
  const count = isEmpty ? 0 : data.bottom - data.top + 1
  const answer = { rows: wanted.length, table: table.name, sheet: area.sheet }
  const before = known === null ? count : Number(known.rows)
  // somebody can have taken rows out in the meantime, and then ours stand further up
  const ours = (now: Area) => rowsThere(book, { ...now, top: now.top + Math.max(0, Math.min(before, now.bottom - now.top + 1 - wanted.length)) }, wanted)
  if (known === null) await writeDown({ rows: count })
  else {
    const there = await ours(data)
    if (there !== null) {
      await showDays(parts, book, data, wanted, there)
      return answer
    }
  }
  const values = wanted.map((row) => row.map(asTyped))
  const size = new TextEncoder().encode(JSON.stringify(values)).length
  if (size > MOST_BYTES - 100_000) throw new BadInput(`These rows have ${Math.ceil(size / 100_000) / 10} MB, and Excel takes less than 5 MB at once. Add fewer of them.`)
  const { status } = await sent(parts, 'POST', below(book.place, '/workbook/tables/{table}/rows'), { values: { ...book.place.values, table: table.name }, body: { index: null, values }, how: { takes: [409, 423] } })
  if (status === 409 || status === 423) throw new BadInput('Excel does not take these rows now. Somebody can have the workbook open alone, or something stands right below the table. Try it again later.')
  if (wanted.some((row) => row.some(isDay))) {
    const now = await areaOfTable(book, table.name)
    const there = await ours({ ...data, bottom: now.bottom - (table.showTotals === true ? 1 : 0) })
    if (there !== null) await showDays(parts, book, data, wanted, there)
  }
  return answer
}

const objects = (value: Json | undefined): JsonObject[] => (Array.isArray(value) ? (value as JsonObject[]) : [])
/** The rows of the input, with one place for each column of the table. `last`: the last rows that are there. They say which columns calculate. */
async function rowsIn({ input }: Pick<FunctionParts, 'input'>, book: Book, last: Area, columnOf: (name: string) => number): Promise<{ wanted: Array<Array<Cell | null>>; isEmpty: boolean }> {
  const zone = zoneIn(input.zone) ?? 'UTC'
  const { formulas = [] } = await cellsIn(book, { ...last, bottom: Math.max(last.top, last.bottom) }, 'formulas')
  const calculates = (column: number): boolean => formulas.every((row) => String(row[column] ?? '').startsWith('='))
  const wanted = objects(input.rows).map((row, at) => {
    const cells: Array<Cell | null> = Array.from({ length: last.right - last.left + 1 }, () => null)
    for (const cell of objects(row.cells)) {
      const column = columnOf(String(cell.column))
      const where = `Column "${String(cell.column)}" of row ${at + 1}`
      if (cells[column] !== null) throw new BadInput(`${where} is there twice.`)
      const given = givenIn(cell, where, zone, MOST_SIGNS)
      if (given.kind === null || given.value === '') continue
      if (calculates(column)) throw new BadInput(`${where} calculates its value. Leave it out, and Excel fills it in.`)
      if (isDay(given) && Number(given.value) <= LEAP) throw new BadInput(`${where} is before March 1900, and Excel counts no days before that. Write it as "text".`)
      cells[column] = given
    }
    if (cells.every((cell) => cell === null)) throw new BadInput(`Row ${at + 1} is empty.`)
    return cells
  })
  // Excel shows a table without anything in it with one empty row
  return { wanted, isEmpty: formulas.length === 1 && formulas[0]!.every((value) => value === '') }
}

/** Which rows of the sheet are ours, by what is in them. Null: they are not all there. */
async function rowsThere(book: Book, area: Area, wanted: ReadonlyArray<ReadonlyArray<Cell | null>>): Promise<Array<{ row: number; formats: string[] }> | null> {
  const found: Array<{ row: number; formats: string[] }> = []
  const left = new Set(wanted.keys())
  const step = Math.max(1, Math.floor(MOST_CELLS / (area.right - area.left + 1)))
  for (let top = area.top; top <= area.bottom && left.size > 0; top += step) {
    const { values, numberFormat } = await cellsIn(book, { ...area, top, bottom: Math.min(area.bottom, top + step - 1) })
    for (const [at, row] of values.entries()) {
      const ours = [...left].find((one) => wanted[one]!.every((cell, column) => isSame(cell, row[column])))
      if (ours === undefined) continue
      left.delete(ours)
      found[ours] = { row: top + at, formats: numberFormat[at] ?? [] }
    }
  }
  return left.size === 0 ? found : null
}
/** A day without a format would be shown as a number. Excel takes the format of the row above, and it is only written where that is another one. */
async function showDays(parts: FunctionParts, book: Book, data: Area, wanted: ReadonlyArray<ReadonlyArray<Cell | null>>, there: ReadonlyArray<{ row: number; formats: string[] }>): Promise<void> {
  const [first, last] = [Math.min(...there.map(({ row }) => row)), Math.max(...there.map(({ row }) => row))]
  for (let column = 0; column <= data.right - data.left; column++) {
    const some = wanted.flatMap((row, at) => (isDay(row[column]!) && !['date', 'moment'].includes(shownAs(there[at]!.formats[column] ?? '')) ? [{ at, kind: row[column]!.kind }] : []))
    if (some.length === 0) continue
    // null leaves the format of a cell as it is
    const formats = Array.from({ length: last - first + 1 }, (_, at): Json => {
      const one = some.find((cell) => there[cell.at]!.row === first + at)
      return [one === undefined ? null : one.kind === 'moment' ? MOMENT_FORMAT : DAY_FORMAT]
    })
    // the rows are there, whatever Excel says about their looks
    const { status } = await sent(parts, 'PATCH', below(book.place, "/workbook/worksheets/{sheet}/range(address='{cells}')"), {
      values: { ...book.place.values, sheet: data.sheet, cells: cellsOf({ ...data, top: first, bottom: last, left: data.left + column, right: data.left + column }) }, body: { numberFormat: formats }, how: { mayRepeat: true, takes: [400, 403, 404, 409, 423] },
    })
    if (status >= 400) parts.note(`The rows are there. Column ${columnName(data.left + column)} shows its days as numbers, because Excel did not take their format.`)
  }
}

export const RUN: Readonly<Record<string, AppFunction>> = { 'list-tables': listTables, 'read-rows': readRows, 'add-rows': addRows }
