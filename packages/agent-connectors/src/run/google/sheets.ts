/**
 * Google Sheets: https://developers.google.com/workspace/sheets/api/reference/rest
 *
 * A cell holds a text, a number or true and false. A date is a number of days with a format, so both are read and written together. A text that
 * begins with "=" stays a text here: what an agent writes never calculates and never fetches anything.
 *
 * Sheets knows no key against repeats, but it makes no second mark with the same number. So new rows come together with such a mark, and either
 * both are there or none (https://developers.google.com/workspace/sheets/api/guides/metadata).
 */
import { BadInput } from '../../calls/fill.ts'
import type { Json, JsonObject } from '../../json.ts'
import type { AppFunction } from '../index.ts'
import { DAY, dateOf, dayAt, dayOf, minuteAt, momentAt, written } from '../clock.ts'
import { type Asks, got, sent, timeIn } from '../asking.ts'
import { isText } from '../common.ts'

interface Format { type?: string; pattern?: string }
interface Value { numberValue?: number; stringValue?: string; boolValue?: boolean; formulaValue?: string; errorValue?: { type?: string } }
interface Cell { userEnteredValue?: Value; effectiveValue?: Value; formattedValue?: string; userEnteredFormat?: { numberFormat?: Format }; effectiveFormat?: { numberFormat?: Format } }
interface Tab { properties: { sheetId: number; title: string; hidden?: boolean; sheetType?: string; gridProperties?: { rowCount?: number; columnCount?: number } }; data?: Array<{ rowData?: Array<{ values?: Cell[] }> }> }
interface Book { properties?: { title?: string; timeZone?: string }; spreadsheetUrl?: string; sheets?: Tab[]; developerMetadata?: Array<{ metadataId: number; metadataKey?: string; metadataValue?: string }> }

const TABS = 'properties(title,timeZone),spreadsheetUrl,sheets(properties(sheetId,title,hidden,sheetType,gridProperties(rowCount,columnCount)))'
const MARK = 'nexgile_call'

/** `B` is 1. Null: this is no name of a column. */
export function columnNumber(name: string): number | null {
  if (!/^[A-Z]{1,3}$/i.test(name)) return null
  return [...name.toUpperCase()].reduce((sum, sign) => sum * 26 + sign.charCodeAt(0) - 64, 0) - 1
}
export const columnName = (column: number): string => (column >= 26 ? columnName(Math.floor(column / 26) - 1) : '') + String.fromCharCode(65 + (column % 26))
/** The name of a tab can hold every sign. */
const inTab = (tab: Tab, area: string): string => `'${tab.properties.title.replaceAll("'", "''")}'!${area}`

const bookOf = async (parts: Asks, file: Json | undefined, query: Record<string, string | string[]>): Promise<Book> => (await got(parts, '/spreadsheets/{file}', { at: 'sheets', values: { file: file ?? null }, query })) as unknown as Book
const gridsIn = ({ sheets = [] }: Book): Tab[] => sheets.filter(({ properties: { sheetType = 'GRID' } }) => sheetType === 'GRID')
function tabIn(book: Book, name: Json | undefined): Tab {
  const all = gridsIn(book)
  const found = isText(name) ? (all.find(({ properties: { title } }) => title === name) ?? all.find(({ properties: { title } }) => title.toLowerCase() === name.trim().toLowerCase())) : all[0]
  if (!found) throw new BadInput(`This spreadsheet has no tab "${String(name).slice(0, 100)}". It has ${all.slice(0, 20).map(({ properties: { title } }) => `"${title}"`).join(', ')}.`)
  return found
}

// ── Reading ───────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Days since 1899-12-30, and the time as a part of the day: https://developers.google.com/workspace/sheets/api/guides/formats#about_date_time_values */
const FIRST_DAY = 25_569
const two = (value: number): string => String(value).padStart(2, '0')
const clockOf = (seconds: number): string => `${two(Math.floor(seconds / 3600))}:${two(Math.floor(seconds / 60) % 60)}:${two(seconds % 60)}`
/** A sheet shows fifteen digits. The rest comes only from counting with halves. */
const numberOf = (value: number): string => {
  const plain = Number(value.toPrecision(MOST_DIGITS))
  return Math.abs(plain) >= 1e21 || (plain !== 0 && Math.abs(plain) < 1e-6) ? plain.toLocaleString('en', { useGrouping: false, maximumFractionDigits: 20 }) : String(plain)
}

/** The same text in every language of the sheet: `1234.5`, `2027-03-30`, `true`. */
export function textOf({ effectiveValue: value = {}, effectiveFormat, formattedValue }: Cell): string {
  if (value.numberValue === undefined) return value.stringValue ?? (value.boolValue === undefined ? (value.errorValue ? (formattedValue ?? '#ERROR!') : '') : String(value.boolValue))
  const { type } = effectiveFormat?.numberFormat ?? {}
  const seconds = Math.round((value.numberValue - Math.floor(value.numberValue)) * 86_400)
  const day = Math.floor(value.numberValue) + (seconds === 86_400 ? 1 : 0)
  if (type === 'DATE') return dateOf(day - FIRST_DAY)
  if (type === 'DATE_TIME') return `${dateOf(day - FIRST_DAY)}T${clockOf(seconds % 86_400)}`
  if (type === 'TIME') return clockOf(Math.round(value.numberValue * 86_400))
  return numberOf(value.numberValue)
}

const listTabs: AppFunction = async (parts) => {
  const book = await bookOf(parts, parts.input.file, { fields: TABS })
  return { tabs: gridsIn(book).map(({ properties: { title, hidden, gridProperties = {} } }) => ({ tab: title, rows: gridProperties.rowCount ?? 0, columns: gridProperties.columnCount ?? 0, isHidden: hidden === true })) }
}

const SHOWN = 'sheets(data(rowData(values(effectiveValue,formattedValue,effectiveFormat(numberFormat(type))))))'
/** So many cells fit well into one answer. */
const MOST_CELLS = 20_000
const MOST_LOOKS = 10
const readRows: AppFunction = async (parts) => {
  const { input, limit } = parts
  const book = await bookOf(parts, input.file, { fields: TABS })
  const tab = tabIn(book, input.tab)
  const { rowCount = 1000, columnCount = 26 } = tab.properties.gridProperties ?? {}
  const [first, last] = columnsIn(input.columns, columnCount)
  const width = last - first + 1
  const start = Math.max(1, Number(input.fromRow ?? 1))
  const rows: JsonObject[] = []
  let next = start
  for (let look = 0, size = limit + 1; next <= rowCount && rows.length <= limit && look < MOST_LOOKS; look++, size *= 2) {
    const end = Math.min(rowCount, next + Math.max(1, Math.min(size, Math.floor(MOST_CELLS / width))) - 1)
    const { sheets: [seen] = [] } = await bookOf(parts, input.file, { ranges: [inTab(tab, `${columnName(first)}${next}:${columnName(last)}${end}`)], fields: SHOWN })
    for (const [i, { values = [] }] of (seen?.data?.[0]?.rowData ?? []).entries()) {
      const texts = values.map(textOf)
      while (texts.at(-1) === '') texts.pop()
      if (texts.length > 0) rows.push({ row: next + i, values: texts })
    }
    next = end + 1
  }
  if (next <= rowCount && rows.length <= limit) parts.note(`Up to row ${next - 1} this was looked through. Read on with "fromRow": ${next}.`)
  return { rows }
}
function columnsIn(value: Json | undefined, count: number): [number, number] {
  if (!isText(value)) return [0, count - 1]
  const [, one = '', other = one] = /^\s*([A-Za-z]{1,3})\s*(?::\s*([A-Za-z]{1,3})\s*)?$/.exec(value) ?? []
  const [first, last] = [columnNumber(one), columnNumber(other)]
  if (first === null || last === null || last < first) throw new BadInput('"columns" is such as "A:F".')
  if (first >= count) throw new BadInput(`This tab ends with column ${columnName(count - 1)}.`)
  return [first, Math.min(last, count - 1)]
}

// ── Writing ───────────────────────────────────────────────────────────────────────────────────────────────────────────

type Kind = 'text' | 'number' | 'date' | 'moment' | 'yesNo'
const KINDS: readonly Kind[] = ['text', 'number', 'date', 'moment', 'yesNo']
const IS_DATE = ['DATE', 'DATE_TIME', 'TIME']
/** https://developers.google.com/workspace/sheets/api/limits and https://support.google.com/drive/answer/37603 */
const MOST_SIGNS = 50_000
/** What it counts with holds no more, and an amount that loses its cents is worse than none. */
const MOST_DIGITS = 15

function valueIn(cell: JsonObject, where: string, zone: string): { kind: Kind | null; value: Value } {
  const given = KINDS.filter((kind) => cell[kind] !== undefined && cell[kind] !== null)
  if (given.length > 1) throw new BadInput(`${where} has more than one value: ${given.join(' and ')}.`)
  const [kind = null] = given
  switch (kind) {
    case null: return { kind, value: {} }
    case 'text': {
      const text = String(cell.text)
      if (text.length > MOST_SIGNS) throw new BadInput(`${where} has ${text.length} signs, and a cell takes ${MOST_SIGNS}.`)
      return { kind, value: { stringValue: text } }
    }
    case 'number': {
      const text = String(cell.number).trim()
      if (!/^-?\d+(\.\d+)?$/.test(text)) throw new BadInput(`${where} has no number. Write it with a point and nothing else, such as "1234.5".`)
      if (text.replace(/^-?0*\.?0*|\./g, '').length > MOST_DIGITS) throw new BadInput(`${where} has more than ${MOST_DIGITS} digits, and a spreadsheet keeps no more. Write it as "text".`)
      return { kind, value: { numberValue: Number(text) } }
    }
    case 'yesNo': return { kind, value: { boolValue: cell.yesNo === true } }
    case 'date': return { kind, value: { numberValue: dayOf(String(cell.date)) + FIRST_DAY } }
    case 'moment': {
      // a cell knows no place, so it is what the clock of the spreadsheet shows then
      const at = timeIn(cell.moment, where)
      return { kind, value: { numberValue: dayAt(at, zone) + FIRST_DAY + minuteAt(at, zone) / (24 * 60) } }
    }
  }
}
/** A date without a format would be shown as a number, and a number with the format of a date as a day. Everything else stays as somebody has set it. */
function formatFor(kind: Kind | null, before: Format | undefined): Format | undefined {
  const isDate = IS_DATE.includes(before?.type ?? '')
  if (kind === 'date') return before?.type === 'DATE' ? before : { type: 'DATE', pattern: 'yyyy-mm-dd' }
  if (kind === 'moment') return before?.type === 'DATE_TIME' ? before : { type: 'DATE_TIME', pattern: 'yyyy-mm-dd hh:mm' }
  return kind === 'number' && isDate && before?.type !== 'TIME' ? { type: 'NUMBER' } : before
}

interface Table { book: Book; tab: Tab; zone: string; columnOf(name: string): number; formats: Array<Format | undefined>; width: number }
/** The tab with the names over its columns, and how the numbers below them are shown. */
async function tableIn(parts: Asks, input: JsonObject): Promise<Table> {
  const book = await bookOf(parts, input.file, { fields: `${TABS},developerMetadata(metadataId,metadataKey,metadataValue)` })
  const tab = tabIn(book, input.tab)
  const { columnCount: width = 26, rowCount = 1000 } = tab.properties.gridProperties ?? {}
  const head = Math.min(Math.max(1, Number(input.headRow ?? 1)), rowCount)
  const { sheets: [seen] = [] } = await bookOf(parts, input.file, { ranges: [inTab(tab, `A${head}:${columnName(width - 1)}${Math.min(head + 1, rowCount)}`)], fields: 'sheets(data(rowData(values(effectiveValue,formattedValue,effectiveFormat(numberFormat),userEnteredFormat(numberFormat)))))' })
  const [names = {}, below = {}] = seen?.data?.[0]?.rowData ?? []
  const titles = (names.values ?? []).map((cell) => textOf(cell).trim().toLowerCase())
  const columnOf = (name: string): number => {
    const wanted = name.trim().toLowerCase()
    const found = titles.flatMap((title, at) => (title === wanted && wanted !== '' ? [at] : []))
    if (found.length > 1) throw new BadInput(`Several columns have the name "${name}": ${found.map(columnName).join(', ')}. Write the letter of the one that is meant.`)
    const column = found[0] ?? columnNumber(name.trim())
    if (column === null || column >= width) throw new BadInput(`The tab "${tab.properties.title}" has no column "${name.slice(0, 100)}". Row ${head} has the names ${(names.values ?? []).map((cell) => `"${textOf(cell)}"`).filter((one) => one !== '""').slice(0, 40).join(', ') || 'of no column'}.`)
    return column
  }
  return { book, tab, zone: book.properties?.timeZone ?? 'UTC', columnOf, formats: (below.values ?? []).map((cell) => cell.userEnteredFormat?.numberFormat), width }
}

const objects = (value: Json | undefined): JsonObject[] => (Array.isArray(value) ? (value as JsonObject[]) : [])
/** A positive number of 31 bits out of a text. */
function sumOf(text: string): number {
  let sum = 7
  for (const sign of text) sum = (Math.imul(sum, 31) + sign.codePointAt(0)!) | 0
  return (sum & 0x7fffffff) || 1
}
/** A spreadsheet holds 30,000 signs of such marks, and after two days nobody asks for one any more. */
const KEPT = 2 * DAY
/** When this try began: its number begins with it (UUID, version 7). */
const beganAt = (attempt: string): number => Number.parseInt(attempt.replaceAll('-', '').slice(0, 12), 16)

const addRows: AppFunction = async (parts) => {
  const { input, run, known } = parts
  const rows = objects(input.rows)
  const { book, tab, zone, columnOf, formats, width } = await tableIn(parts, input)
  const answer = { rows: rows.length, tab: tab.properties.title, link: book.spreadsheetUrl === undefined ? null : `${book.spreadsheetUrl.split('?')[0]}#gid=${tab.properties.sheetId}` }
  const marks = (book.developerMetadata ?? []).filter(({ metadataKey }) => metadataKey === MARK)
  const isOurs = ({ metadataValue = '' }: { metadataValue?: string }): boolean => metadataValue.startsWith(`${run.uuid!} `)
  if (marks.some(isOurs)) return answer
  const written = rows.map((row, at) => {
    const cells: Json[] = []
    for (const cell of objects(row.cells)) {
      const column = columnOf(String(cell.column))
      const where = `Column "${String(cell.column)}" of row ${at + 1}`
      if (cells[column] !== undefined) throw new BadInput(`${where} is there twice.`)
      const { kind, value } = valueIn(cell, where, zone)
      cells[column] = { ...(kind !== null && { userEnteredValue: value as JsonObject }), ...withFormat(formatFor(kind, formats[column])) }
    }
    // the others keep how the rows above are shown
    return Array.from({ length: Math.min(width, Math.max(cells.length, formats.length)) }, (_, column) => cells[column] ?? withFormat(formats[column]))
  })
  if (written.every((cells) => cells.every((cell) => (cell as JsonObject).userEnteredValue === undefined))) throw new BadInput('These rows are empty.')
  if (known === null) await parts.writeDown({ begun: true })
  const now = beganAt(run.attempt!)
  const old = marks.filter(({ metadataValue = '' }) => !(now - Date.parse(metadataValue.split(' ')[1] ?? '') < KEPT))
  // two of our numbers could give the same mark, so the next one is taken then
  for (let mark = sumOf(run.uuid!), tries = 1; ; mark = (mark % 0x7ffffffe) + 1, tries++) {
    const { status } = await sent(parts, 'POST', '/spreadsheets/{file}:batchUpdate', {
      at: 'sheets', values: { file: input.file! }, body: {
        requests: [
          ...old.map(({ metadataId }) => ({ deleteDeveloperMetadata: { dataFilter: { developerMetadataLookup: { metadataId } } } })),
          { createDeveloperMetadata: { developerMetadata: { metadataId: mark, metadataKey: MARK, metadataValue: `${run.uuid!} ${new Date(now).toISOString()}`, location: { spreadsheet: true }, visibility: 'PROJECT' } } },
          { appendCells: { sheetId: tab.properties.sheetId, rows: written.map((values) => ({ values })), fields: 'userEnteredValue,userEnteredFormat.numberFormat' } },
        ],
      }, how: { mayRepeat: true, takes: [400] },
    })
    if (status !== 400) return answer
    const { developerMetadata = [] } = await bookOf(parts, input.file, { fields: 'developerMetadata(metadataId,metadataKey,metadataValue)' })
    if (developerMetadata.some(isOurs)) return answer
    const isTaken = developerMetadata.some(({ metadataId }) => metadataId === mark)
    if (!isTaken || tries === 3) throw new BadInput('Google Sheets does not take these rows. The tab or a part of it can be locked, or the spreadsheet has more than ten million cells.')
  }
}
const withFormat = (format: Format | undefined): JsonObject => (format === undefined ? {} : { userEnteredFormat: { numberFormat: format as JsonObject } })

const MOST_CHANGED = 200
/** What stood there before comes back in the words of the input, so the same action puts it back. */
const changeCells: AppFunction = async (parts) => {
  const { input, known, writeDown } = parts
  const { tab, zone, columnOf } = await tableIn(parts, input)
  const wanted = objects(input.cells).map((cell) => ({ cell, row: Number(cell.row), column: columnOf(String(cell.column)), ...valueIn(cell, `${String(cell.column)}${String(cell.row)}`, zone) }))
  if (wanted.length > MOST_CHANGED) throw new BadInput(`At most ${MOST_CHANGED} cells at once.`)
  const names = wanted.map(({ row, column }) => `${columnName(column)}${row}`)
  const twice = names.find((name, at) => names.indexOf(name) !== at)
  if (twice !== undefined) throw new BadInput(`${twice} is there twice.`)
  const { rowCount = 1000 } = tab.properties.gridProperties ?? {}
  const below = wanted.find(({ row }) => row > rowCount)
  if (below) throw new BadInput(`This tab has ${rowCount} rows, and no row ${below.row}.`)
  const { sheets: [seen] = [] } = await bookOf(parts, input.file, { ranges: names.map((name) => inTab(tab, name)), fields: 'sheets(data(rowData(values(userEnteredValue,effectiveValue,formattedValue,effectiveFormat(numberFormat),userEnteredFormat(numberFormat)))))' })
  const there = names.map((_, at): Cell => seen?.data?.[at]?.rowData?.[0]?.values?.[0] ?? {})
  const isThere = wanted.every(({ kind, value }, at) => sameValue(kind === null ? {} : value, there[at]!.userEnteredValue ?? {}))
  if (known !== null && isThere) return { ...(Array.isArray(known.cells) && { cells: known.cells }) }
  for (const [at, { cell }] of wanted.entries()) {
    if (there[at]!.userEnteredValue?.formulaValue !== undefined) throw new BadInput(`${names[at]} calculates its value. An agent does not write over a formula.`)
    if (typeof cell.was === 'string' && cell.was.trim() !== textOf(there[at]!).trim()) throw new BadInput(`${names[at]} does not hold what is expected there. Read the row again.`)
  }
  const before = wanted.map(({ row, column }, at): JsonObject => ({ row, column: columnName(column), ...asInput(there[at]!, zone) }))
  const stood = sumOf(JSON.stringify(before))
  // the number of signs that can be written down has an end. Without it, only the way back is missing
  if (known === null) await writeDown({ stood, ...(JSON.stringify(before).length < 3_500 && { cells: before }) })
  // the try before this one can have done it, and a colleague has written something else since
  else if (known.stood !== stood) throw new BadInput('Somebody has changed these cells in the meantime. Read the rows again.')
  await sent(parts, 'POST', '/spreadsheets/{file}:batchUpdate', {
    at: 'sheets', values: { file: input.file! }, body: {
      requests: wanted.map(({ row, column, kind, value }, at) => {
        const format = formatFor(kind, there[at]!.userEnteredFormat?.numberFormat)
        return { updateCells: { start: { sheetId: tab.properties.sheetId, rowIndex: row - 1, columnIndex: column }, rows: [{ values: [{ ...(kind !== null && { userEnteredValue: value as JsonObject }), ...withFormat(format) }] }], fields: 'userEnteredValue,userEnteredFormat.numberFormat' } }
      }),
    }, how: { mayRepeat: true },
  })
  return { cells: known !== null && Array.isArray(known.cells) ? known.cells : before }
}
const sameValue = (one: Value, other: Value): boolean => one.stringValue === other.stringValue && one.boolValue === other.boolValue && other.formulaValue === undefined && (one.numberValue === undefined ? other.numberValue === undefined : Math.abs(one.numberValue - (other.numberValue ?? Number.NaN)) < 1e-9)
function asInput({ userEnteredValue: value = {}, effectiveFormat }: Cell, zone: string): JsonObject {
  if (value.stringValue !== undefined) return { text: value.stringValue }
  if (value.boolValue !== undefined) return { yesNo: value.boolValue }
  if (value.numberValue === undefined) return {}
  const { type } = effectiveFormat?.numberFormat ?? {}
  const day = Math.floor(value.numberValue)
  if (type === 'DATE' && day === value.numberValue) return { date: dateOf(day - FIRST_DAY) }
  if (type === 'DATE_TIME') return { moment: written(momentAt(day - FIRST_DAY, Math.round((value.numberValue - day) * 86_400) / 60, zone), zone) }
  return { number: numberOf(value.numberValue) }
}

export const RUN: Readonly<Record<string, AppFunction>> = { 'list-tabs': listTabs, 'read-rows': readRows, 'add-rows': addRows, 'change-cells': changeCells }
