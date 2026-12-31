/**
 * A file with tables that somebody adds to a project (DAT-6, docs/agents/questions.md, "Tables from files"): each of its sheets with the columns that were
 * found in it, and its rows as the files of the package have them. The file is read in the browser, and only what somebody takes in is sent. Nothing here
 * draws, and it runs in a worker (`table-file-worker.ts`).
 */
import { isShortCode, looksPersonal, mayHoldAnything, rightInFile, saysWho } from '@nexgile/agent-ontology/columns'
import type { PackageFiles } from '@nexgile/agent-spec/files'
import { isJsonName, linkUp, readJsonTable, tableIn, tablesOfJson, writeTable, type DayOrder, type FoundColumn, type FoundTable, type JsonRead, type JsonTable, type Point, type TableNote, type TableProblem, type TableRead, type TableReading } from '@nexgile/agent-spec/own-tables'
import { PACKAGE_LIMITS, type ColumnType } from '@nexgile/agent-spec/schema'
import { decodeText } from '@nexgile/file-readers/encoding'
import { eachRowOfText, eachRowOfWorkbook, TooManyTexts, type SheetRow } from '@nexgile/file-readers/table-rows'
import { openWorkbook } from '@nexgile/file-readers/xlsx-workbook'

/** So many sheets of a workbook are looked at. */
export const MOST_SHEETS = 30
/** So many rows stand on the page, for somebody to see that the file was read as they meant it. */
const SHOWN_ROWS = 4
/** The key of a table is looked for among so many columns at the most when it takes several of them. */
const KEY_COLUMNS = 6

/** How a person said that a sheet is meant, where the file does not say it itself. */
export interface HowMeant {
  /** What a column holds, by its letter. */
  types?: Readonly<Record<string, ColumnType>>
  point?: Point
  order?: DayOrder
  /** A column with a value that does not fit the others holds texts. */
  oddAsText?: true
  /** The letters of the columns that have to tell the rows apart: those of the table whose place the sheet takes. */
  key?: readonly string[]
}
export interface SheetToWrite {
  at: number
  how: HowMeant
  /** What stands above each column in the file of the package. */
  names: readonly string[]
}
export type TableFileQuestion =
  /** `how`: by the number of the sheet, the first one is 1. */
  | { do: 'look'; name: string; zone: string; how: Readonly<Record<number, HowMeant>> }
  | { do: 'write'; name: string; zone: string; sheets: readonly SheetToWrite[] }

export interface SeenColumn extends FoundColumn {
  /** It seems to say something about a person. Somebody looks at it and decides. */
  isPersonal: boolean
  /** People write in it what they want, also about others. */
  isFreeText: boolean
  /** Its values are a short list of words that a model may know. */
  examples: string[] | null
}
export interface SeenTable {
  columns: SeenColumn[]
  count: number
  notes: TableNote[]
  /** The names of the columns that tell its rows apart. Empty: nothing does. */
  key: string[]
  /** Only with a key that somebody asked for: where it does not hold. `lines`: the row, and the one before it with the same values. */
  keyProblem: { code: 'same' | 'empty'; lines: number[] } | null
  rows: Array<Array<string | null>>
}
/** Each row of this list belongs to one of the list around it: `column` has the value here that `of` has there. Both are names of columns. */
export interface Within { at: number; column: string; of: string }
/** `sheet`: of JSON the place of its list in the file, `orders.lines`. Null: it is the file itself. */
export type SeenSheet = { at: number; sheet: string | null; within?: Within; isExtra?: true } & ({ ok: true; table: SeenTable } | { ok: false; problem: TableProblem })
export type WhyNoTables = 'password' | 'too_much' | 'damaged'
export type TableFileAnswer =
  /** `more`: further sheets, which nobody has looked at. */
  | { do: 'look'; sheets: SeenSheet[]; more: number }
  /** The texts of the files, in the order of the sheets that were asked for. */
  | { do: 'write'; texts: string[][] }
  | { do: 'failed'; why: WhyNoTables }

/** The only file that the worker has. */
export const THE_FILE = 'file'

const isWorkbook = (name: string): boolean => /\.xls[xm]$/i.test(name)
/** With a password, a workbook stands in a file of another kind. */
const isLocked = (bytes: Uint8Array): boolean => bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0

/** The lists of a file of JSON. It is read once, whatever somebody says about its columns. */
const lists = new WeakMap<Uint8Array, JsonRead>()
function listsOf(bytes: Uint8Array, name: string): JsonRead {
  const known = lists.get(bytes) ?? tablesOfJson(decodeText(bytes).text, name)
  lists.set(bytes, known)
  return known
}

/** What was read last of each sheet: a person changes one of twelve, and the others stay as they are. */
const read = new WeakMap<Uint8Array, Map<number, { by: string; table: TableRead }>>()

function sheetOf(bytes: Uint8Array, name: string, at: number, zone: string, { types, point, order, oddAsText }: HowMeant): TableRead {
  const known = read.get(bytes) ?? new Map<number, { by: string; table: TableRead }>()
  read.set(bytes, known)
  const by = JSON.stringify([zone, types, point, order, oddAsText])
  const before = known.get(at)
  if (before?.by === by) return before.table
  const reading: TableReading = { zone, whenOdd: oddAsText ? 'text' : 'refuse', ...(types && { types }), ...(point && { point }), ...(order && { order }) }
  const keep = (table: TableRead): TableRead => { known.set(at, { by, table }); return table }
  if (isJsonName(name)) {
    const all = listsOf(bytes, name)
    return keep(all.ok ? readJsonTable(all.tables[at - 1]!, reading) : { ok: false, problem: all.problem })
  }
  let separator: string | null = null
  let each = (take: (row: SheetRow) => void): void => eachRowOfWorkbook(bytes, at, take)
  if (!isWorkbook(name)) {
    // the sign between the cells is known only behind the last row, and says how numbers are written
    const rows: SheetRow[] = []
    separator = eachRowOfText(bytes, (row) => rows.push(row))
    each = (take) => { for (const row of rows) take(row) }
  }
  return keep(tableIn(each, { ...reading, separator }))
}

/** Of JSON: which row of another table each row belongs to. */
function withinOf(table: JsonTable, own: TableRead, readOf: (at: number) => TableRead): Within | null {
  const above = table.within && own.ok ? readOf(table.within.table + 1) : null
  const columns = above?.ok && own.ok ? linkUp(table, own.table, above.table) : null
  return columns && { at: table.within!.table + 1, ...columns }
}

/** Where these columns do not tell the rows apart. */
function problemOfKey({ columns, rows, lines }: FoundTable, letters: readonly string[]): SeenTable['keyProblem'] {
  const of = letters.map((letter) => columns.findIndex((column) => column.letter === letter))
  const seen = new Map<string, number>()
  for (const [at, row] of rows.entries()) {
    if (of.some((index) => row[index] === null)) return { code: 'empty', lines: [lines[at]!] }
    const own = JSON.stringify(of.map((index) => row[index]))
    const before = seen.get(own)
    if (before !== undefined) return { code: 'same', lines: [before, lines[at]!] }
    seen.set(own, lines[at]!)
  }
  return null
}

/** Which columns make a row different from all others: one of them, or two or three together. Empty: none do. */
export function keyOf({ columns, rows }: Pick<FoundTable, 'columns' | 'rows'>, isPersonal: (index: number) => boolean = () => false): string[] {
  const whole = columns.flatMap(({ hasGaps, type }, index) => (hasGaps || type === 'decimal' || type === 'boolean' ? [] : [index]))
  // numbers that count something differ by chance
  const isAmount = (index: number): boolean => rightInFile({ name: columns[index]!.heading ?? '', type: columns[index]!.type }, false).includes('add_up')
  const isDay = (index: number): boolean => columns[index]!.type === 'date' || columns[index]!.type === 'time'
  // the address of a person is as good as a number to tell them apart, but nobody may ask about it
  const usable = whole.filter((index) => !isAmount(index)).sort((a, b) => Number(isPersonal(a)) - Number(isPersonal(b)) || a - b)
  const areDifferent = (of: readonly number[]): boolean => {
    const seen = new Set<string>()
    for (const row of rows) {
      const own = of.length === 1 ? row[of[0]!]! : JSON.stringify(of.map((index) => row[index]))
      if (seen.has(own)) return false
      seen.add(own)
    }
    return true
  }
  const named = (of: readonly number[]): string[] => of.toSorted((a, b) => a - b).map((index) => columns[index]!.name)
  // days differ by chance in a short table, so they come behind what a row is about
  for (const those of [usable.filter((index) => !isDay(index)), usable]) {
    for (const one of those) if (areDifferent([one])) return named([one])
    const few = those.slice(0, KEY_COLUMNS)
    const pairs = few.flatMap((one, at) => few.slice(at + 1).map((other) => [one, other]))
    for (const pair of pairs) if (areDifferent(pair)) return named(pair)
    for (const pair of pairs) for (const third of few.slice(few.indexOf(pair[1]!) + 1)) if (areDifferent([...pair, third])) return named([...pair, third])
  }
  const last = whole.find((index) => isAmount(index) && areDifferent([index]))
  return last === undefined ? [] : named([last])
}

function seen(table: FoundTable, about: string, key: readonly string[] | undefined): SeenTable {
  const { rows, notes } = table
  const columns = table.columns.map((column, index): SeenColumn => {
    const isPersonal = looksPersonal({ name: about }, { name: column.heading ?? column.name, ...(column.type === 'text' && { kind: 'text' }) })
      || (column.type === 'text' && rows.some((row) => row[index] !== null && saysWho(row[index]!)))
    const { values } = column
    const isFreeText = !isPersonal && column.type === 'text' && mayHoldAnything(column.heading ?? '')
    return { ...column, isPersonal, isFreeText, examples: !isPersonal && !isFreeText && column.type === 'text' && values !== null && values.length > 0 && values.length <= PACKAGE_LIMITS.exampleValues && values.every(isShortCode) ? values : null }
  })
  return {
    columns, count: rows.length, notes, rows: rows.slice(0, SHOWN_ROWS),
    key: key ? columns.filter(({ letter }) => key.includes(letter)).map(({ name }) => name) : keyOf(table, (index) => columns[index]!.isPersonal || columns[index]!.isFreeText),
    keyProblem: key ? problemOfKey(table, key) : null,
  }
}

export function answerTableFile(files: PackageFiles, question: TableFileQuestion): TableFileAnswer {
  const bytes = files.get(THE_FILE)!
  const { name, zone } = question
  try {
    if (question.do === 'look') {
      const json = isJsonName(name) ? listsOf(bytes, name) : null
      const tables = json?.ok ? json.tables : []
      const all = json ? (json.ok ? tables.map(({ path }) => path) : [null]) : isWorkbook(name) ? openWorkbook(bytes).sheets.filter(({ hidden }) => !hidden).map((one) => one.name) : [null]
      const readOf = (at: number): TableRead => sheetOf(bytes, name, at, zone, question.how[at] ?? {})
      const sheets = all.slice(0, MOST_SHEETS).map((sheet, index): SeenSheet => {
        const how = question.how[index + 1] ?? {}
        const found = readOf(index + 1)
        const table = tables[index]
        const within = table ? withinOf(table, found, readOf) : null
        // what stands beside the lists of a file, such as the day of the export, is a row that hardly anybody means
        return { at: index + 1, sheet, ...(within && { within }), ...(table?.isSingle && tables.length > 1 && { isExtra: true }), ...(found.ok ? { ok: true, table: seen(found.table, `${sheet ?? ''} ${name.replace(/\.\w+$/, '')}`, how.key) } : found) }
      })
      // the rows of another list name their row in this one by it, so it is what tells these rows apart
      for (const { within } of sheets) {
        const above = within && sheets[within.at - 1]
        if (above?.ok && !question.how[above.at]?.key) above.table.key = [within!.of]
      }
      return { do: 'look', sheets, more: all.length - sheets.length }
    }
    return {
      do: 'write',
      texts: question.sheets.map(({ at, how, names }) => {
        const found = sheetOf(bytes, name, at, zone, how)
        if (!found.ok) throw new Error('This sheet gives no table.')
        return writeTable(names, found.table.rows, PACKAGE_LIMITS.fileBytes)
      }),
    }
  } catch (error) {
    return { do: 'failed', why: isLocked(bytes) ? 'password' : error instanceof TooManyTexts ? 'too_much' : 'damaged' }
  }
}
