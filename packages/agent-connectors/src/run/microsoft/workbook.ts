/**
 * What all actions for Excel share (ACT-1, #2135): the workbook and its session, places in it, and what a cell holds.
 *
 * Several requests of one action go through one session (https://learn.microsoft.com/en-us/graph/workbook-best-practice#work-with-sessions). It keeps
 * the workbook open over there, so each request is fast and sees what the one before has done. A session can end at any time, sometimes with what it
 * has changed. So each piece of work first finds out what is there already, and is done again in a new session.
 *
 * Excel takes one request after the other for a workbook, and `null` in a grid leaves a cell as it is. So two runs that write into other cells of the
 * same sheet lose nothing.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { BadInput, ChangedThere, InUse, NotAllowed } from '../../calls/fill.ts'
import type { Json, JsonObject } from '../../json.ts'
import type { AppRequest } from '../../schema/index.ts'
import { type Asks, each, jsonIn, sent } from '../asking.ts'
import { columnName, columnNumber, FIRST_DAY, givenIn, numberOf, type ShownAs } from '../cells.ts'
import { dateOf, dayAt, dayOf, minuteAt, momentAt, written } from '../clock.ts'
import { inAnswer, isText } from '../common.ts'
import type { AskedAnswer, AskHow, FunctionParts } from '../index.ts'
import type { ShowParts } from '../shown.ts'
import { listed } from './common.ts'
import { below, type Place, placeIn } from './files.ts'

export type Value = string | number | boolean
export interface Table { name: string; showTotals?: boolean; showHeaders?: boolean }
export interface Sheet { name: string; visibility?: string; position?: number }
/** Rows and columns from 0, both ends with it. */
export interface Area { sheet: string; top: number; left: number; bottom: number; right: number }

const MB = 1024 * 1024
/** "The maximum … payload size limit of 5 MB": https://learn.microsoft.com/en-us/graph/workbook-best-practice */
export const MOST_BYTES = 5 * MB
/** So many cells fit well into one answer. */
export const MOST_CELLS = 20_000
/** What stood in so many cells can be kept, so that somebody can put it back. */
export const MOST_KEPT = 10_000
/** Excel answers a change with everything that the cells hold, so more of them would be an answer that nobody reads. */
export const MOST_CHANGED = 50_000
/** https://support.microsoft.com/en-us/office/excel-specifications-and-limits-1672b34d-7043-467e-8e27-269d656771c3 */
export const MOST_SIGNS = 32_767
const [LAST_ROW, LAST_COLUMN] = [1_048_575, 16_383]
const MOST_SIGNS_OF_FORMULA = 8_192

// ── The workbook ──────────────────────────────────────────────────────────────────────

export interface Book extends Asks {
  place: Place
  /** What the try before this one has written down, or the session that was lost. */
  known: JsonObject | null
  writeDown: FunctionParts['writeDown']
}

/** Only these are workbooks for Excel over the internet: https://learn.microsoft.com/en-us/graph/api/resources/excel */
const OTHERS: Readonly<Record<string, string>> = {
  xls: 'This is a workbook of the old kind (.xls), and Excel opens only the new kind over the internet. Open it in Excel, save it as "Excel Workbook (.xlsx)", and name that file.',
  xlsb: 'This is a binary workbook (.xlsb), and Excel opens only .xlsx over the internet. Open it in Excel, save it as "Excel Workbook (.xlsx)", and name that file.',
  xltx: 'This is a template (.xltx). Open it in Excel, save it as "Excel Workbook (.xlsx)", and name that file. "make-workbook" makes a workbook from it too.',
  xltm: 'This is a template with macros (.xltm). Open it in Excel, save it as "Excel Workbook (.xlsx)", and name that file.',
  ods: 'This is a sheet of another program (.ods). Open it in Excel, save it as "Excel Workbook (.xlsx)", and name that file.',
  csv: 'This is a text with commas (.csv) and no workbook. Read it as a file, or open it in Excel and save it as "Excel Workbook (.xlsx)".',
}
const MACROS = 'This workbook has macros (.xlsm), and nothing is written into it from here: nobody would see what a macro makes of it. Open it in Excel, save it as "Excel Workbook (.xlsx)", and name that file.'
/** What cannot be opened, or not be written into, says it in a sentence. `name`: with its ending. */
export function isWorkbook(name: string, isWritten: boolean): void {
  const ending = /\.([a-z]{3,4})\s*$/i.exec(name)?.[1]?.toLowerCase() ?? ''
  if (Object.hasOwn(OTHERS, ending)) throw new BadInput(OTHERS[ending]!)
  if (isWritten && ending === 'xlsm') throw new BadInput(MACROS)
}

/** The workbook for a question. */
export async function bookIn(parts: Pick<FunctionParts, 'input' | 'ask' | 'known' | 'writeDown'>): Promise<Book> {
  const { input } = parts
  const place = placeIn(input, input.file)
  if (place.isPath) isWorkbook(String(input.file), false)
  return { ask: parts.ask, place, known: parts.known, writeDown: parts.writeDown }
}

/**
 * The workbook for a change. Excel writes into a cell whatever stands there now, so our own changes of one workbook go one after the other, as
 * Microsoft recommends too: https://learn.microsoft.com/en-us/graph/workbook-best-practice#throttling-and-concurrency
 */
export async function bookToChange(parts: FunctionParts): Promise<Book> {
  const { input } = parts
  const place = placeIn(input, input.file)
  let path = String(input.file)
  if (!place.isPath) {
    // a number says neither what kind of file it is nor its path, by which somebody else may name the same workbook
    const { value } = await parts.ask({ method: 'GET', path: place.path, query: { $select: 'name,parentReference' } }, place.values)
    const { name = '', parentReference } = (value ?? {}) as { name?: string; parentReference?: { path?: string } }
    const folder = parentReference?.path?.split(/root:\/?/)[1] ?? ''
    path = `${decoded(folder)}/${name}`
  }
  isWorkbook(path, true)
  await parts.turn(`workbook ${isText(input.library) ? input.library : ''} ${path.split('/').map((step) => step.trim()).filter((step) => step !== '').join('/').normalize('NFC').toLowerCase()}`, !isText(input.library))
  return { ask: parts.ask, place, known: parts.known, writeDown: parts.writeDown }
}
/** Microsoft writes the path of a folder as in an address. */
const decoded = (path: string): string => { try { return decodeURIComponent(path) } catch { return path } }

/** The workbook for what a person sees before they say yes. It is only read. */
export const bookShown = ({ input, ask }: Pick<ShowParts, 'input' | 'ask'>): Promise<Book> => bookIn({ input, ask, known: null, writeDown: () => Promise.reject(new TypeError('Nothing is written down here.')) })

const SESSION = 'workbook-session-id'
class SessionLost extends Error {}
const MOST_SESSIONS = 3
/** The code within the codes says what to do: https://learn.microsoft.com/en-us/graph/workbook-error-codes#error-code */
export function innerCodeOf(value: Json | undefined): string {
  let at = (value as JsonObject | undefined)?.error as JsonObject | undefined
  while (typeof at?.innerError === 'object' && at.innerError !== null) at = at.innerError as JsonObject
  return isText(at?.code) ? at.code : ''
}

/** Everything in it goes through one session. `work` begins again when Excel has lost that, so it looks first what is there. */
export async function inSession<Made>(parts: FunctionParts, work: (book: Book) => Promise<Made>): Promise<Made> {
  const book = await bookToChange(parts)
  let { known } = parts
  const writeDown: FunctionParts['writeDown'] = async (value, holds) => {
    await parts.writeDown(value, holds)
    known = value
  }
  for (let time = 1; ; time++) {
    const session = await begun(book)
    try {
      const made = await work({ ...book, ask: within(parts.ask, session), known, writeDown })
      await ended(book, session)
      return made
    } catch (error) {
      if (error instanceof BadInput || error instanceof ChangedThere || error instanceof NotAllowed) await ended(book, session)
      if (!(error instanceof SessionLost)) throw error
      if (time === MOST_SESSIONS) throw new BadInput(`Excel has ended its session ${MOST_SESSIONS} times in the middle of this. Try it again later, or with less at once.`)
    }
  }
}
/** Nobody sees a session, and one more does no harm: it ends by itself after some minutes. */
async function begun(book: Book): Promise<string> {
  const { status, value } = await sent(book, 'POST', below(book.place, '/workbook/createSession'), { values: book.place.values, body: { persistChanges: true }, how: { prepares: true, mayRepeat: true, takes: [409, 423] } })
  if (status === 409 || status === 423) throw new InUse(ALONE)
  const { id } = (value ?? {}) as { id?: string }
  if (!isText(id)) throw new TypeError('Excel gave no session.')
  return id
}
export const ALONE = 'Somebody has this workbook open alone, or has checked it out, so nobody else can change it now.'
async function ended(book: Book, session: string): Promise<void> {
  try {
    await within(book.ask, session)({ method: 'POST', path: below(book.place, '/workbook/closeSession') }, book.place.values, { prepares: true })
  } catch {
    // the work is done, or has its own refusal, and a session that nobody ends goes by itself
  }
}
const within = (ask: Asks['ask'], session: string): Asks['ask'] => async (request, values = {}, how = {}) => {
  const answer = await ask({ ...request, headers: { ...request.headers, [SESSION]: '${input.session}' } }, { ...values, session }, { ...how, takes: [...new Set([...(how.takes ?? []), 404])].sort() })
  if (answer.status !== 404) return answer
  if (innerCodeOf(answer.value).startsWith('invalidSession')) throw new SessionLost()
  // something else is not there. Without the session, the refusal comes as usual, and nothing was done
  return how.takes?.includes(404) ? answer : ask(request, values, how)
}

/** A question to the workbook, with an answer that may be long. */
export async function asked<Answer>({ ask, place }: Pick<Book, 'ask' | 'place'>, path: string, values: JsonObject, select?: string): Promise<Answer> {
  return jsonIn(await ask({ method: 'GET', path: below(place, `/workbook${path}`), ...(select !== undefined && { query: { $select: select } }) }, { ...place.values, ...values }, { asFile: 4 * MOST_BYTES })) as Answer
}
/** The same, and null when this is not there. */
export async function askedFor<Answer>({ ask, place }: Pick<Book, 'ask' | 'place'>, path: string, values: JsonObject, select?: string): Promise<Answer | null> {
  const answer = await ask({ method: 'GET', path: below(place, `/workbook${path}`), ...(select !== undefined && { query: { $select: select } }) }, { ...place.values, ...values }, { asFile: 4 * MOST_BYTES, takes: [404] })
  return answer.status === 404 ? null : (jsonIn(answer) as Answer)
}

const REFUSED = [403, 404, 409, 423]
/** Whether somebody has it open so that nobody else can write into it. */
export const isOpenThere = (status: number, answer: Json | undefined): boolean => status === 423 || innerCodeOf(answer) === 'accessConflict'
const SAID: Readonly<Record<string, string>> = {
  insertDeleteConflict: 'Excel cannot move the cells there: a table or merged cells are only partly in the way. Take whole rows or columns of the table, or another place.',
  filteredRangeConflict: 'A filter hides a part of these cells, and Excel changes nothing then. "clear-table-filter" shows them again.',
  itemAlreadyExists: 'This workbook has something with this name already. Take another name.',
}
export interface Changing {
  /** The sheet that it is in, to say whether a protection is in the way. */
  sheet: string | null
  values?: JsonObject
  body?: Json
  how?: AskHow
  /** Statuses that the caller understands itself, such as 404 for what is gone already. */
  takes?: readonly number[]
}
/** One change. What Excel says no to, comes with a sentence that says what to do. */
export async function change(book: Book, method: AppRequest['method'], path: string, { sheet, values = {}, body, how = {}, takes = [] }: Changing): Promise<AskedAnswer> {
  const request = (more: readonly number[]) => sent(book, method, below(book.place, `/workbook${path}`), { values: { ...book.place.values, ...values }, ...(body !== undefined && { body }), how: { ...how, ...(more.length > 0 && { takes: [...new Set([...more, ...takes])].sort() }) } })
  const answer = await request(REFUSED.filter((status) => status !== 404))
  const { status, value } = answer
  if (status < 400 || takes.includes(status)) return answer
  if (status === 403 && sheet !== null && (await protectionOf(book, sheet)) !== null) throw new BadInput(`The sheet "${sheet}" is protected, and this is not allowed there. "unprotect-sheet" opens it, when it has no password.`)
  if (status !== 403 && isOpenThere(status, value)) throw new InUse(ALONE)
  const said = status === 403 ? undefined : (SAID[innerCodeOf(value)] ?? 'Excel does not take this now. Something stands in the way.')
  if (said !== undefined) throw new BadInput(said)
  // it is the account that may not, and the usual refusal says which right is missing. Nothing was done, so asking again changes nothing
  return request([])
}
/** What somebody has allowed in a protected sheet. Null: it is not protected. */
export async function protectionOf(book: Book, sheet: string): Promise<JsonObject | null> {
  const found = await askedFor<{ protected?: boolean; options?: JsonObject | null }>(book, '/worksheets/{sheet}/protection', { sheet })
  return found?.protected === true ? (found.options ?? {}) : null
}

// ── Sheets and tables ─────────────────────────────────────────────────────────────────

export const tablesOf = async (book: Pick<Book, 'ask' | 'place'>): Promise<Table[]> => (await listed<Table>(book, below(book.place, '/workbook/tables'), 1_000, { values: book.place.values, query: { $select: 'name,showHeaders,showTotals' }, page: null })).all
export const sheetsOf = async (book: Pick<Book, 'ask' | 'place'>): Promise<Sheet[]> => (await listed<Sheet>(book, below(book.place, '/workbook/worksheets'), 1_000, { values: book.place.values, query: { $select: 'name,visibility' }, page: null })).all

export const sameName = (one: string, other: string): boolean => one.toLowerCase() === other.trim().toLowerCase()
export const named = (names: readonly string[]): string => names.slice(0, 20).map((name) => `"${name}"`).join(', ')
export const isShown = ({ visibility = 'Visible' }: Sheet): boolean => visibility === 'Visible'

export function sheetNamed(all: readonly Sheet[], name: Json | undefined): Sheet {
  const found = all.find((one) => sameName(one.name, String(name)))
  if (!found) throw new BadInput(`This workbook has no sheet "${startOf(String(name), 100)}". It has ${named(all.map((one) => one.name))}.`)
  return found
}
/** The sheet when nobody names one: the only one that can be seen. With several, nobody guesses where to write. */
export async function onlySheet(book: Book, all?: readonly Sheet[]): Promise<string> {
  const shown = (all ?? (await sheetsOf(book))).filter(isShown)
  if (shown.length !== 1) throw new BadInput(`This workbook has several sheets, so say which one is meant: ${named(shown.map((one) => one.name))}.`)
  return shown[0]!.name
}
export function tableNamed(all: readonly Table[], name: Json | undefined): Table {
  if (all.length === 0) throw new BadInput('This workbook has no table. In Excel, "Insert" and then "Table" makes one out of a list.')
  const found = isText(name) ? all.find((one) => sameName(one.name, name)) : all[0]
  if (!found) throw new BadInput(`This workbook has no table "${startOf(String(name), 100)}". It has ${named(all.map((one) => one.name))}.`)
  return found
}
export const areaOfTable = async (book: Pick<Book, 'ask' | 'place'>, table: string): Promise<Area> => areaOf((await asked<{ address: string }>(book, '/tables/{table}/range', { table: inAnswer(table, 'the name of a table') }, 'address')).address)
export const columnsOfTable = async (book: Pick<Book, 'ask' | 'place'>, table: string): Promise<string[]> => (await asked<{ value: Array<{ name: string }> }>(book, '/tables/{table}/columns', { table: inAnswer(table, 'the name of a table') }, 'name')).value.map(({ name }) => name)
export const areaOfSheet = async (book: Pick<Book, 'ask' | 'place'>, sheet: string): Promise<Area> => areaOf((await asked<{ address: string }>(book, '/worksheets/{sheet}/usedRange(valuesOnly=true)', { sheet: inAnswer(sheet, 'the name of a sheet') }, 'address')).address, true)

// ── Places ────────────────────────────────────────────────────────────────────────────

const PLACE = /^\$?([A-Z]{1,3})\$?(\d{1,7})(?::\$?([A-Z]{1,3})\$?(\d{1,7}))?$/i
const COLUMNS = /^\$?([A-Z]{1,3}):\$?([A-Z]{1,3})$/i
const ROWS = /^\$?(\d{1,7}):\$?(\d{1,7})$/
type Cells = Omit<Area, 'sheet'>
/** `C5`, `A1:D10`, `B:D` or `3:5`. Null: this is no place in a sheet. The corners can come in any order. */
export function cellsAt(text: string): Cells | null {
  const [, one, first, two = one, last = first] = PLACE.exec(text) ?? []
  const [, from, to] = COLUMNS.exec(text) ?? []
  const [, above, under] = ROWS.exec(text) ?? []
  const columns = one !== undefined ? [one, two!] : from !== undefined ? [from, to!] : null
  const rows = first !== undefined ? [first, last!] : above !== undefined ? [above, under!] : null
  if (columns === null && rows === null) return null
  const [left, right] = columns === null ? [0, LAST_COLUMN] : (columns.map((name) => columnNumber(name)!).sort((a, b) => a - b) as [number, number])
  const [top, bottom] = rows === null ? [0, LAST_ROW] : (rows.map((row) => Number(row) - 1).sort((a, b) => a - b) as [number, number])
  return top < 0 || bottom > LAST_ROW || right > LAST_COLUMN ? null : { top, left, bottom, right }
}
/** `'My sheet'!A1:D10`, as Excel writes it and as a person does. */
export function placeAt(text: string): { sheet: string; cells: Cells } | null {
  const [, quoted, plain, rest = ''] = /^(?:'((?:[^']|'')+)'|([^'!]+))!(.+)$/.exec(text.trim()) ?? []
  const cells = cellsAt(rest.trim())
  return cells === null ? null : { sheet: quoted?.replaceAll("''", "'") ?? plain!.trim(), cells }
}
export function areaOf(address: string, mayBeWhole = false): Area {
  const found = mayBeWhole || (/\d$/.test(address) && !/!\$?\d/.test(address)) ? placeAt(address) : null
  if (found === null) throw new TypeError('Excel gave no place in a sheet.')
  return { sheet: found.sheet, ...found.cells }
}
export const nameOfCell = (row: number, column: number): string => `${columnName(column)}${row + 1}`
/** Whole columns or rows. Excel gives nothing of their cells, and takes no values for them: https://learn.microsoft.com/en-us/graph/api/resources/excel#unbounded-range */
export const isWhole = ({ top, left, bottom, right }: Cells): boolean => (top === 0 && bottom === LAST_ROW) || (left === 0 && right === LAST_COLUMN)
export const cellsOf = ({ top, left, bottom, right }: Cells): string => (top === 0 && bottom === LAST_ROW ? `${columnName(left)}:${columnName(right)}` : left === 0 && right === LAST_COLUMN ? `${top + 1}:${bottom + 1}` : `${nameOfCell(top, left)}:${nameOfCell(bottom, right)}`)
/** As an input takes it again: `April!C5:C7`, `'Bob''s'!A1`. */
export const addressOf = (area: Area): string => `${/^[\p{L}_][\p{L}\p{N}_.]*$/u.test(area.sheet) && cellsAt(area.sheet) === null ? area.sheet : `'${area.sheet.replaceAll("'", "''")}'`}!${area.top === area.bottom && area.left === area.right ? nameOfCell(area.top, area.left) : cellsOf(area)}`
export const widthOf = ({ left, right }: Cells): number => right - left + 1
export const heightOf = ({ top, bottom }: Cells): number => bottom - top + 1
export const countOf = (area: Cells): number => widthOf(area) * heightOf(area)
/** What both have. Null: nothing. */
export function shared(one: Area, other: Cells): Area | null {
  const both = { sheet: one.sheet, top: Math.max(one.top, other.top), left: Math.max(one.left, other.left), bottom: Math.min(one.bottom, other.bottom), right: Math.min(one.right, other.right) }
  return both.top > both.bottom || both.left > both.right ? null : both
}

/**
 * The place that an input names: "April!C5:C7", a sheet alone for the part of it that is in use, a named range, or "C5:C7". `isWritten`: a place without
 * its sheet is meant only when there is no other sheet. `whole`: the place itself, and not only the part of it that is in use.
 */
export async function areaIn(book: Book, text: Json | undefined, { isWritten = false, whole = false }: { isWritten?: boolean; whole?: boolean } = {}): Promise<Area> {
  const wanted = isText(text) ? text.trim() : ''
  const found = placeAt(wanted)
  if (found !== null) return whole ? { sheet: found.sheet, ...found.cells } : inUse(book, { sheet: found.sheet, ...found.cells })
  if (wanted.includes('!')) throw new BadInput(`"${startOf(wanted, 100)}" is no place in a workbook. Write the sheet and its cells, such as "April!C5:C7", with '…' around a name that has blanks in it.`)
  const sheets = await sheetsOf(book)
  // "Q1" is the name of a sheet more often than a cell
  const sheet = wanted === '' ? undefined : sheets.find((one) => sameName(one.name, wanted))
  if (sheet !== undefined) return areaOfSheet(book, sheet.name)
  const cells = cellsAt(wanted)
  if (cells !== null || wanted === '') {
    const of = isWritten ? await onlySheet(book, sheets) : (sheets.find(isShown) ?? sheets[0])?.name
    if (of === undefined) throw new BadInput('This workbook has no sheet.')
    return cells === null ? areaOfSheet(book, of) : whole ? { sheet: of, ...cells } : inUse(book, { sheet: of, ...cells })
  }
  const range = await askedFor<{ address?: string }>(book, '/names/{name}/range', { name: inAnswer(wanted, 'the name of a range') }, 'address')
  if (!isText(range?.address)) throw new BadInput(`This workbook has no sheet and no named range "${startOf(wanted, 100)}". Its sheets are ${named(sheets.map((one) => one.name))}. Cells are written such as "April!C5:C7".`)
  const its = placeAt(range.address)
  if (its === null) throw new BadInput(`"${startOf(wanted, 100)}" names several places at once. Name one of them, such as "April!C5:C7".`)
  return whole ? { sheet: its.sheet, ...its.cells } : inUse(book, { sheet: its.sheet, ...its.cells })
}
/** A whole column has more than a million cells, and most of them are empty. So only the part in use is asked for. */
export async function inUse(book: Book, area: Area): Promise<Area> {
  if (countOf(area) <= MOST_KEPT && !isWhole(area)) return area
  const used = await areaOfSheet(book, area.sheet)
  return shared(area, used) ?? { ...area, bottom: area.top, right: area.left }
}

// ── What a cell holds ─────────────────────────────────────────────────────────────────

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
const isPercent = (format: string): boolean => shownAs(format) === 'number' && format.replace(/"[^"]*"|\\./g, '').includes('%')
/** Excel counts a 29 February 1900 that never was, so the days before it are one too few. */
export const LEAP = 60

export type CellKind = 'empty' | 'text' | 'number' | 'date' | 'moment' | 'time' | 'percent' | 'yesNo' | 'error' | 'formula'
/** What a cell holds as a text that says exactly this: `1234.5`, `2027-03-30`, `2027-03-30T14:00:00` as the clock in the sheet shows it, `true`. */
export interface Held { kind: CellKind; text: string }

const two = (value: number): string => String(value).padStart(2, '0')
/** `100` places a number two places further on without counting, which would lose the last digit. */
function moved(value: number, places: number): number {
  const [digits, power = '0'] = String(value).split('e')
  return Number(`${digits}e${Number(power) + places}`)
}
function clockText(value: number): string {
  const seconds = Math.round(value * 86_400)
  return `${two(Math.floor(seconds / 3600))}:${two(Math.floor(seconds / 60) % 60)}:${two(seconds % 60)}`
}
/** The number that Excel has for it: https://support.microsoft.com/en-us/office/date-systems-in-excel-e7fe7167-48a9-4b96-bb53-5612a800b487 */
export function numberFor({ kind, text }: Held): number {
  switch (kind) {
    case 'percent': return moved(Number(text), -2)
    case 'date': return leapt(dayOf(text) + FIRST_DAY)
    case 'moment': return leapt(dayOf(text.slice(0, 10)) + FIRST_DAY) + partOfDay(text.slice(11))
    case 'time': return partOfDay(text)
    default: return Number(text)
  }
}
const leapt = (day: number): number => (day > 0 && day <= LEAP ? day - 1 : day)
const partOfDay = (clock: string): number => {
  const [hours, minutes, seconds = 0] = clock.split(':').map(Number) as [number, number, number?]
  return (hours * 3600 + minutes * 60 + seconds) / 86_400
}
/** Days and times count in parts of a day, and the last digits of those say nothing. */
const isNear = (one: number, other: number, kind: CellKind): boolean => Math.abs(one - other) <= (kind === 'number' || kind === 'percent' ? 1e-14 * Math.max(Math.abs(one), Math.abs(other)) : 1e-9)

function heldNumber(value: number, format: string): Held {
  const plain: Held = { kind: 'number', text: numberOf(value) }
  const as = isPercent(format) ? 'percent' : shownAs(format)
  if (as === 'number' || value < 0) return as === 'percent' ? { kind: 'percent', text: numberOf(moved(Number(value.toPrecision(15)), 2)) } : plain
  const whole = Math.floor(value + 1e-9)
  const day = () => dateOf((value > 0 && value < LEAP ? whole + 1 : whole) - FIRST_DAY)
  const isDay = Math.abs(value - whole) <= 1e-9
  const held: Held = as === 'percent' ? { kind: 'percent', text: numberOf(moved(Number(value.toPrecision(15)), 2)) }
    : as === 'date' && isDay ? { kind: 'date', text: day() }
    // a clock shows only the hours of the day, and a span all of them
    : as === 'time' && (value < 1 || SPAN.test(format)) ? { kind: 'time', text: clockText(value) }
    : { kind: 'moment', text: `${day()}T${clockText(Math.max(0, value - whole))}` }
  // where a second is not fine enough, the number says all of it
  return whole <= 2_958_465 && isNear(numberFor(held), value, held.kind) ? held : plain
}
/** `type`: what Excel calls it, because "#N/A" can be a text too. */
export function heldIn(value: Value | null | undefined, format = 'General', type?: string): Held {
  if (value === null || value === undefined || value === '') return { kind: 'empty', text: '' }
  if (typeof value === 'boolean') return { kind: 'yesNo', text: String(value) }
  if (typeof value === 'number') return heldNumber(value, format)
  return { kind: type === 'Error' ? 'error' : 'text', text: value }
}
/** In a field with its kind, as the input of "change-cells" takes it. `zone`: whose clock a day with a time shows. */
export function fieldsOf({ kind, text }: Held, zone: string): JsonObject {
  if (kind === 'empty') return {}
  if (kind === 'yesNo') return { yesNo: text === 'true' }
  if (kind !== 'moment') return { [kind]: text }
  const [hours, minutes, seconds] = text.slice(11).split(':').map(Number) as [number, number, number]
  return { moment: written(momentAt(dayOf(text.slice(0, 10)), hours * 60 + minutes + seconds / 60, zone), zone) }
}
/** As Excel has to get it. An apostrophe in front keeps a text a text: "0042", "3/4" and "=A1" too. */
export const typed = (held: Held): Json => (held.kind === 'text' ? `'${held.text}` : held.kind === 'yesNo' ? held.text === 'true' : ['formula', 'error', 'empty'].includes(held.kind) ? held.text : numberFor(held))

export const FORMATS = { date: 'yyyy-mm-dd', moment: 'yyyy-mm-dd hh:mm:ss', time: 'hh:mm:ss', span: '[h]:mm:ss' } as const
/** The format without which the cell would show something else than was meant. Null: the one that it has is right. */
export function formatFor({ kind, text }: Held, current: string): string | null {
  // a cell for texts would keep a number as a text, and a formula too
  if (current === '@' && kind === 'formula') return 'General'
  const as = isPercent(current) ? 'percent' : current === '@' ? 'text' : shownAs(current)
  switch (kind) {
    case 'number': return as === 'number' || as === 'percent' ? null : 'General'
    case 'yesNo': return as === 'text' ? 'General' : null
    case 'percent': return as === 'percent' ? null : `0${/\.(\d+)/.test(text) ? `.${'0'.repeat(Math.min(10, /\.(\d+)/.exec(text)![1]!.length))}` : ''}%`
    case 'date': case 'moment': return as === kind ? null : FORMATS[kind]
    case 'time': return as === 'time' && (SPAN.test(current) || numberFor({ kind, text }) < 1) ? null : numberFor({ kind, text }) < 1 ? FORMATS.time : FORMATS.span
    default: return null
  }
}

/** Functions that fetch something or start something, and names for them in older workbooks. What an agent writes never does that. */
const FETCHES = /(?<![A-Z0-9_.])(WEBSERVICE|FILTERXML|IMAGE|RTD|HYPERLINK|CALL|REGISTER(\.ID)?|EXEC|EVALUATE|STOCKHISTORY|PY|CUBE[A-Z]+|SQL\.REQUEST|DDE)\s*\(/i
/** A formula of the input, written as in an English Excel. */
export function formulaIn(value: Json | undefined, where: string): string {
  const formula = String(value).trim()
  if (!/^=\s*\S/.test(formula)) throw new BadInput(`${where} has no formula. One begins with "=", such as "=SUM(B2:B9)".`)
  if (formula.length > MOST_SIGNS_OF_FORMULA) throw new BadInput(`${where} has a formula with ${formula.length} signs, and Excel takes ${MOST_SIGNS_OF_FORMULA}.`)
  // what stands between quotes is a text, and what stands between apostrophes a name
  const bare = formula.replace(/_xl\w*\./gi, '').replace(/"(?:[^"]|"")*"/g, '""').replace(/'(?:[^']|'')*'/g, (name) => (name.includes('[') ? '[]' : 'S'))
  if (FETCHES.test(bare)) throw new BadInput(`${where} has a formula that fetches something from elsewhere or starts something. Such a formula is not written from here.`)
  if (/\[[^\]]*\][^\]!,;()+*/^&=<>-]*!|\[\]/.test(bare) || /\|/.test(bare)) throw new BadInput(`${where} has a formula that reaches into another workbook or program. Copy what it needs into this workbook first.`)
  return formula
}

const KINDS = ['text', 'number', 'date', 'moment', 'time', 'percent', 'yesNo', 'formula'] as const
/** What a cell of the input is to hold. `formulas`: whether the action may write some. */
export function heldFrom(cell: JsonObject, where: string, zone: string, formulas: boolean): Held {
  const given = KINDS.filter((kind) => cell[kind] !== undefined && cell[kind] !== null)
  if (given.length > 1) throw new BadInput(`${where} has more than one value: ${given.join(' and ')}.`)
  const [kind] = given
  if (kind === undefined) throw new BadInput(`${where} says nothing to write. "clear-cells" makes cells empty.`)
  if (kind === 'formula') {
    if (!formulas) throw new BadInput(`${where} has a formula, and this call may write none. Say "formulas": true when formulas are meant, or write it as "text".`)
    return { kind, text: formulaIn(cell.formula, where) }
  }
  if (kind === 'time') {
    const text = String(cell.time).trim()
    const [, hours, minutes, seconds = '00'] = /^(\d{1,4}):([0-5]\d)(?::([0-5]\d))?$/.exec(text) ?? []
    if (hours === undefined) throw new BadInput(`${where} has no time. Write it such as "09:30", and a length such as "37:15".`)
    return { kind, text: `${hours.padStart(2, '0')}:${minutes}:${seconds}` }
  }
  if (kind === 'percent') {
    const number = givenIn({ number: cell.percent! }, where, zone, MOST_SIGNS)
    return { kind, text: numberOf(number.value as number) }
  }
  const { value } = givenIn({ [kind]: cell[kind]! }, where, zone, MOST_SIGNS)
  if (kind === 'date' || kind === 'moment') {
    if (Number(value) <= LEAP) throw new BadInput(`${where} is before March 1900, and Excel counts no days before that. Write it as "text".`)
    if (kind === 'date') return { kind, text: String(cell.date) }
    const at = Date.parse(String(cell.moment))
    return { kind, text: `${dateOf(dayAt(at, zone))}T${clockText(minuteAt(at, zone) / 1_440)}` }
  }
  if (kind === 'number') return { kind, text: numberOf(value as number) }
  return value === '' ? { kind: 'empty', text: '' } : { kind, text: String(value) }
}

// ── Reading and writing cells ─────────────────────────────────────────────────────────

export interface Grid { values: Value[][]; numberFormat: string[][]; formulas?: Value[][]; valueTypes?: string[][]; text?: string[][] }
const RANGE = "/worksheets/{sheet}/range(address='{cells}')"
export const cellsIn = (book: Pick<Book, 'ask' | 'place'>, area: Area, select = 'values,numberFormat'): Promise<Grid> => asked<Grid>(book, RANGE, { sheet: area.sheet, cells: cellsOf(area) }, select)

/** What is in one cell: `held` is the value, and `formula` what calculates it. */
export interface Seen { row: number; column: number; held: Held; formula: string | null; format: string; shown: string | null }
/** With a formula, a value of the same words is a text that only looks like one. */
const isFormula = (formula: Value | undefined, value: Value | undefined): formula is string => typeof formula === 'string' && formula.startsWith('=') && formula !== value
export function seenIn(area: Cells, { values, numberFormat, formulas, valueTypes, text }: Grid): Seen[][] {
  if (values?.length !== heightOf(area) || values.some((row) => row?.length !== widthOf(area))) throw new TypeError('Excel gave another range than was asked for.')
  return values.map((row, y) => row.map((value, x) => {
    const [format, formula] = [numberFormat?.[y]?.[x] ?? 'General', formulas?.[y]?.[x]]
    return { row: area.top + y, column: area.left + x, held: heldIn(value, format, valueTypes?.[y]?.[x]), formula: isFormula(formula, value) ? formula : null, format, shown: text?.[y]?.[x] ?? null }
  }))
}
/** Everything that is needed to put cells back. Null: there is no such sheet. */
export async function seenAt(book: Pick<Book, 'ask' | 'place'>, area: Area): Promise<Seen[][]> {
  const grid = await askedFor<Grid>(book, RANGE, { sheet: area.sheet, cells: cellsOf(area) }, 'values,formulas,numberFormat,valueTypes')
  if (grid === null) return Promise.reject(new BadInput(`This workbook has no sheet "${startOf(area.sheet, 100)}". It has ${named((await sheetsOf(book)).map(({ name }) => name))}.`))
  return seenIn(area, grid)
}
/** The same for a large area, some rows after the others. */
export async function seenAll(book: Pick<Book, 'ask' | 'place'>, area: Area): Promise<Seen[][]> {
  const step = Math.max(1, Math.floor(MOST_CELLS / widthOf(area)))
  const parts = Array.from({ length: Math.ceil(heightOf(area) / step) }, (_, at) => ({ ...area, top: area.top + at * step, bottom: Math.min(area.bottom, area.top + (at + 1) * step - 1) }))
  return (await each(parts, (part) => seenAt(book, part), 1)).flat()
}
/** What would have to be typed there so that the cell is as it is now. */
export const contentOf = ({ held, formula }: Pick<Seen, 'held' | 'formula'>): Held => (formula === null ? held : { kind: 'formula', text: formula })
/** Excel writes a formula in its own way: with capital letters, and without blanks that say nothing. */
const plainFormula = (text: string): string => text.replace(/("(?:[^"]|"")*"|'(?:[^']|'')*')|\s+/g, (_, kept: string | undefined) => kept ?? '').toUpperCase()
export function isHeld(wanted: Held, there: Held): boolean {
  if (wanted.kind === 'formula' || there.kind === 'formula') return wanted.kind === there.kind && plainFormula(wanted.text) === plainFormula(there.text)
  if (['text', 'yesNo', 'error', 'empty'].includes(wanted.kind) || ['text', 'yesNo', 'error', 'empty'].includes(there.kind)) return wanted.kind === there.kind && wanted.text === there.text
  return isNear(numberFor(wanted), numberFor(there), wanted.kind === 'number' || wanted.kind === 'percent' ? wanted.kind : there.kind)
}
