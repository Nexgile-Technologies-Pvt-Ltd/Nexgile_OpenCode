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
import { BadInput, InUse } from '../../calls/fill.ts'
import type { Json, JsonObject } from '../../json.ts'
import type { AppFunction, FunctionParts } from '../index.ts'
import { each, refusalIn, sent } from '../asking.ts'
import { columnFinder, columnName, columnsIn, givenIn, type Kind, numberShown } from '../cells.ts'
import { zoneIn } from '../clock.ts'
import { isText, versionOf } from '../common.ts'
import { lineOf } from './excel-tables.ts'
import { below } from './files.ts'
import { ALONE, type Area, areaOfSheet, areaOfTable, type Book, bookIn, bookToChange, cellsIn, cellsOf, columnsOfTable, isOpenThere, LEAP, MOST_BYTES, MOST_CELLS, MOST_SIGNS, seenAll, sheetNamed, sheetsOf, shownAs, tableNamed, tablesOf, type Value } from './workbook.ts'

export { areaOf, shownAs } from './workbook.ts'

const MOST_LOOKS = 10

// ── Reading ───────────────────────────────────────────────────────────────────────────

const SPAN = /\[(h+|m+|s+)\]/i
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
  const book = await bookIn(parts)
  const tables = await each((await tablesOf(book)).slice(0, parts.limit + 1), async ({ name }) => {
    const area = await areaOfTable(book, name)
    return { table: name, area, columns: await columnsOfTable(book, name) }
  }, 4)
  const sheets = await each((await sheetsOf(book)).slice(0, parts.limit + 1), async ({ name: sheet }) => ({ sheet, area: tables.some(({ area }) => area.sheet === sheet) ? null : await areaOfSheet(book, sheet) }), 4)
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
  return areaOfSheet(book, (isText(input.sheet) || sheets.length === 0 ? sheetNamed(sheets, input.sheet) : sheets[0]!).name)
}

const readRows: AppFunction = async (parts) => {
  const { input, limit } = parts
  const book = await bookIn(parts)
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
  const book = await bookToChange(parts)
  const table = tableNamed(await tablesOf(book), input.table)
  const [area, columns] = await Promise.all([areaOfTable(book, table.name), columnsOfTable(book, table.name)])
  const width = area.right - area.left + 1
  const data: Area = { ...area, top: area.top + (table.showHeaders === false ? 0 : 1), bottom: area.bottom - (table.showTotals === true ? 1 : 0) }
  const { wanted, isEmpty } = await rowsIn(parts, book, { ...data, top: Math.max(data.top, data.bottom - 1) }, columnFinder(columns, { width, from: area.left, what: `The table "${table.name}"`, where: 'It' }))
  const count = isEmpty ? 0 : data.bottom - data.top + 1
  const answer = { rows: wanted.length, table: table.name, sheet: area.sheet }
  /** What "take-rows-away" needs to know them again: where each stands, and what is in it now. */
  const withPlaces = async (there: ReadonlyArray<{ row: number }>): Promise<JsonObject> => {
    const [top, bottom] = [Math.min(...there.map(({ row }) => row)), Math.max(...there.map(({ row }) => row))]
    const seen = await seenAll(book, { ...data, top, bottom })
    return { ...answer, added: await Promise.all(there.map(async ({ row }) => ({ row: row + 1, state: await versionOf(lineOf(seen[row - top]!)) }))) }
  }
  const before = known === null ? count : Number(known.rows)
  // somebody can have taken rows out in the meantime, and then ours stand further up
  const ours = (now: Area) => rowsThere(book, { ...now, top: now.top + Math.max(0, Math.min(before, now.bottom - now.top + 1 - wanted.length)) }, wanted)
  if (known === null) await writeDown({ rows: count })
  else {
    const there = await ours(data)
    if (there !== null) {
      await showDays(parts, book, data, wanted, there)
      return withPlaces(there)
    }
  }
  const values = wanted.map((row) => row.map(asTyped))
  const size = new TextEncoder().encode(JSON.stringify(values)).length
  if (size > MOST_BYTES - 100_000) throw new BadInput(`These rows have ${Math.ceil(size / 100_000) / 10} MB, and Excel takes less than 5 MB at once. Add fewer of them.`)
  const { status, value } = await sent(parts, 'POST', below(book.place, '/workbook/tables/{table}/rows'), { values: { ...book.place.values, table: table.name }, body: { index: null, values }, how: { takes: [409, 423] } })
  if (status >= 400 && isOpenThere(status, value)) throw new InUse(ALONE)
  if (status === 409) throw new BadInput('Excel does not take these rows. Something stands right below the table, so it has no room there.')
  const now = await areaOfTable(book, table.name)
  const there = await ours({ ...data, bottom: now.bottom - (table.showTotals === true ? 1 : 0) })
  if (there === null) {
    parts.note('Excel shows these rows otherwise than they were written, or somebody has changed one already. So nothing can take them away again by itself.')
    return answer
  }
  if (wanted.some((row) => row.some(isDay))) await showDays(parts, book, data, wanted, there)
  return withPlaces(there)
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
