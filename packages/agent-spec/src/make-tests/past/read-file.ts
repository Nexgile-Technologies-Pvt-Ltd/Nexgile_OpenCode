/**
 * Reads a file of past cases, CSV or JSON, as other programs write them: another separator, another character set, a line break inside a
 * cell, a table that a spreadsheet saved. A row that cannot be read is named with its reason, and the others go on.
 */
import type { Json } from '../../schema/values.ts'

export const LARGEST_PAST_FILE = 20 * 1024 * 1024
export const MOST_PAST_ROWS = 10_000
const MOST_COLUMNS = 200
/** Behind it nobody looks for the end of a cell: a mark that is never closed would make every line read the whole file. */
const LONGEST_CELL = 200_000
/** Of the file that say which separator it has. */
const LOOKED_AT = 30

/** Character sets that a person can name when the text looks wrong. */
export const CHARACTER_SETS = ['utf-8', 'utf-16le', 'utf-16be', 'windows-1252', 'iso-8859-15', 'windows-1250', 'windows-1251', 'shift_jis', 'gb18030', 'euc-kr'] as const
export type CharacterSet = (typeof CHARACTER_SETS)[number]
export const SEPARATORS = [',', ';', '\t', '|'] as const
export type Separator = (typeof SEPARATORS)[number]

/** Why a row cannot be used. The sentence beside it says it for a person. */
export type UnusableCode =
  /** It has more or fewer cells than the head of the table, or a quotation mark that is never closed. */
  | 'broken'
  /** A field that is needed is empty. */
  | 'empty'
  /** A cell holds a formula or an error of a spreadsheet, and not a value. */
  | 'formula'
  /** A cell cannot be read as what its field needs: no amount, no date, a word that nobody explained. */
  | 'not_readable'
  /** All cells can be read, and together they do not fit the input. */
  | 'does_not_fit'
  /** It was decided when the rule was another one. */
  | 'older_rule'

export interface Unusable {
  /** The line of a CSV file or the number of the entry in a JSON file, from 1. */
  place: number
  code: UnusableCode
  message: string
  /** The column in which it is, when it is in one. */
  column?: string
}

export interface PastRow {
  place: number
  /** In the order of `columns`. What is missing in an entry of a JSON file is `undefined`. */
  cells: ReadonlyArray<Json | undefined>
}

export interface PastFile {
  kind: 'csv' | 'json'
  characters: CharacterSet
  /** Null for JSON. */
  separator: Separator | null
  columns: string[]
  rows: PastRow[]
  unusable: Unusable[]
}

export interface ReadFileOptions {
  /** Left out: found out from the bytes. */
  characters?: CharacterSet
  /** Left out: found out from the first rows. */
  separator?: Separator
  /** Bytes, when it may be larger or has to be smaller than usual. */
  largest?: number
}

/** `null`: this is no file of past cases, and `message` says why. */
export type ReadFile = { file: PastFile } | { file: null; message: string }

const no = (message: string): ReadFile => ({ file: null, message })

export function readPastFile(bytes: Uint8Array, options: ReadFileOptions = {}): ReadFile {
  const read = textOfFile(bytes, options)
  if ('message' in read) return no(read.message)
  const { text, characters } = read
  return /^\s*[[{]/.test(text) ? readJson(text, characters) : readCsv(text, characters, options.separator)
}

/** The text of a file that people saved with some program, or why it is none. */
export function textOfFile(bytes: Uint8Array, options: Pick<ReadFileOptions, 'characters' | 'largest'> = {}): { text: string; characters: CharacterSet } | { message: string } {
  const [largest, no] = [options.largest ?? LARGEST_PAST_FILE, (message: string) => ({ message })]
  if (bytes.length === 0) return no('The file is empty.')
  if (bytes.length > largest) return no(`The file is larger than ${largest / 1024 / 1024} MB. Take a part of the cases.`)
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) return no('This is a file of a spreadsheet program or an archive. Save the table as CSV, best with UTF-8.')
  const characters = options.characters ?? charactersOf(bytes)
  let text: string
  try {
    text = new TextDecoder(characters, { fatal: characters === 'utf-8' }).decode(bytes)
  } catch {
    return no('The file is not written in this character set.')
  }
  if (text.includes('\u0000')) return no('This is no text. Save the cases as CSV or JSON.')
  return { text, characters }
}

/** The mark at the start says it, or the shape of the bytes. What is not UTF-8 was most often saved by a spreadsheet program in Western Europe. */
function charactersOf(bytes: Uint8Array): CharacterSet {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return 'utf-16le'
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return 'utf-16be'
  const start = bytes.subarray(0, 1000)
  const zeros = (odd: number) => start.filter((byte, index) => byte === 0 && index % 2 === odd).length / (start.length / 2)
  if (zeros(1) > 0.4) return 'utf-16le'
  if (zeros(0) > 0.4) return 'utf-16be'
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    return 'utf-8'
  } catch {
    return 'windows-1252'
  }
}

// ── JSON ────────────────────────────────────────────────────────────────────

const isFields = (value: unknown): value is { [name: string]: Json } => typeof value === 'object' && value !== null && !Array.isArray(value)

function readJson(text: string, characters: CharacterSet): ReadFile {
  const entries = entriesOf(text)
  if (entries === null) return no('This looks like JSON, and it cannot be read. It has to be a list of cases, or one case in each line.')
  if (entries.length === 0) return no('The file holds no cases.')
  if (entries.length > MOST_PAST_ROWS) return no(`The file has more than ${MOST_PAST_ROWS} cases. Take a part of them.`)
  const [columns, unusable] = [new Map<string, number>(), [] as Unusable[]]
  const read = entries.flatMap((entry, index) => {
    const place = index + 1
    if (!isFields(entry)) {
      unusable.push({ place, code: 'broken', message: 'This entry has no fields.' })
      return []
    }
    const cells = new Map<string, Json>()
    spread(entry, '', cells)
    for (const name of cells.keys()) if (!columns.has(name)) columns.set(name, columns.size)
    return [{ place, cells }]
  })
  if (columns.size > MOST_COLUMNS) return no(`The cases have more than ${MOST_COLUMNS} different fields.`)
  const names = [...columns.keys()]
  return { file: { kind: 'json', characters, separator: null, columns: names, rows: read.map(({ place, cells }) => ({ place, cells: names.map((name) => cells.get(name)) })), unusable } }
}

/** A list; an object that holds one list, as an API answers it; or one object in each line. */
function entriesOf(text: string): Json[] | null {
  try {
    const all = JSON.parse(text) as Json
    if (Array.isArray(all)) return all
    const lists = Object.values(all as object).filter(Array.isArray)
    return lists.length === 1 ? (lists[0] as Json[]) : [all]
  } catch {
    try {
      return text.split('\n').filter((line) => line.trim() !== '').map((line) => JSON.parse(line) as Json)
    } catch {
      return null
    }
  }
}

/** The fields of an object in an object get names with dots: `customer.country`. */
function spread(fields: { [name: string]: Json }, before: string, cells: Map<string, Json>, depth = 0): void {
  for (const [name, value] of Object.entries(fields)) {
    if (isFields(value) && depth < 5 && Object.keys(value).length > 0) spread(value, `${before}${name}.`, cells, depth + 1)
    else cells.set(before + name, value)
  }
}

// ── CSV ─────────────────────────────────────────────────────────────────────

interface Line {
  place: number
  cells: string[]
  isOpen: boolean
}

/** What ends a line: `\n`, also behind a `\r`, or `\r` alone, as Excel writes "CSV (Macintosh)". There a line break in a cell is a `\n`. */
type LineEnd = '\n' | '\r'

/** The first one that stands in no quotation marks says it. */
function lineEndOf(text: string): LineEnd {
  let isInMarks = false
  for (const { 0: found, index } of text.matchAll(/["\r\n]/g)) {
    if (found === '"') isInMarks = !isInMarks
    else if (!isInMarks) return found === '\n' || /^\r+\n/.test(text.slice(index, index + 10)) ? '\n' : '\r'
  }
  return text.includes('\n') ? '\n' : '\r'
}

export function readCsv(text: string, characters: CharacterSet, wanted: Separator | undefined): ReadFile {
  const end = lineEndOf(text)
  let from = 0
  let place = 1
  // a line that Excel writes and reads
  const says = /^sep=(.)(?:\r\n?|\n)/i.exec(text)
  if (says) [from, place] = [says[0].length, 2]
  const separator = wanted ?? SEPARATORS.find((one) => one === says?.[1]) ?? separatorOf(text, from, end)
  const lines = linesOf(text, from, place, separator, end)
  let head: string[] | null = null
  const [rows, unusable] = [[] as PastRow[], [] as Unusable[]]
  for (const { place: at, cells, isOpen } of lines) {
    if (!isOpen && cells.every((cell) => cell.trim() === '')) continue
    if (head === null) {
      if (isOpen) return no('The head of the table has a quotation mark that is never closed.')
      if (cells.length > MOST_COLUMNS) return no(`The table has more than ${MOST_COLUMNS} columns.`)
      head = namesOf(cells)
      continue
    }
    if (rows.length + unusable.length >= MOST_PAST_ROWS) return no(`The file has more than ${MOST_PAST_ROWS} rows. Take a part of them.`)
    const more = cells.slice(head.length)
    if (isOpen) unusable.push({ place: at, code: 'broken', message: 'A quotation mark in this line is never closed.' })
    // a spreadsheet writes empty cells behind the last column, and leaves them out in others
    else if (more.some((cell) => cell.trim() !== '')) unusable.push({ place: at, code: 'broken', message: `This row has ${cells.length} cells, and the table has ${head.length} columns. Text with a "${separator === '\t' ? 'tab' : separator}" in it needs quotation marks.` })
    else rows.push({ place: at, cells: head.map((_, index) => cells[index] ?? '') })
  }
  if (head === null) return no('The file holds no table.')
  if (rows.length + unusable.length === 0) return no('The table has a head and no rows.')
  // a column without a name and without a value is an accident of the spreadsheet
  const used = head.map((name, index) => name !== '' || rows.some(({ cells }) => cells[index] !== ''))
  const columns = head.flatMap((name, index) => (used[index] ? [name === '' ? `Column ${index + 1}` : name] : []))
  return { file: { kind: 'csv', characters, separator, columns, rows: rows.map(({ place: at, cells }) => ({ place: at, cells: cells.filter((_, index) => used[index]) })), unusable } }
}

/** Two columns with one name get numbers, so that a person can say which they mean. */
function namesOf(cells: readonly string[]): string[] {
  const seen = new Map<string, number>()
  return cells.map((cell) => {
    const name = cell.replace(/\s+/g, ' ').trim()
    const count = (seen.get(name) ?? 0) + 1
    seen.set(name, count)
    return name !== '' && count > 1 ? `${name} (${count})` : name
  })
}

/** The one with which most of the first rows have as many cells as the head. */
function separatorOf(text: string, from: number, end: LineEnd): Separator {
  let [best, most]: [Separator, number] = [',', 0]
  for (const separator of SEPARATORS) {
    const first: Line[] = []
    for (const line of linesOf(text, from, 1, separator, end)) if (first.push(line) === LOOKED_AT) break
    const columns = first[0]?.cells.length ?? 0
    const score = columns < 2 ? 0 : (first.filter(({ cells }) => cells.length === columns).length / first.length) * (1 + Math.min(columns, 50) / 100)
    if (score > most) [best, most] = [separator, score]
  }
  return best
}

/** The lines of a table. A quoted cell may hold separators, line breaks and doubled quotation marks. */
function* linesOf(text: string, from: number, firstPlace: number, separator: Separator, lineEnd: LineEnd): Generator<Line> {
  let [at, place] = [from, firstPlace]
  while (at < text.length) {
    const line = lineAt(text, at, place, separator, lineEnd)
    if (line.isOpen) {
      // the mark was meant as a mark: only this line is lost, and not all behind it
      const end = text.indexOf(lineEnd, at)
      yield { place, cells: line.cells, isOpen: true }
      if (end < 0) return
      ;[at, place] = [end + 1, place + 1]
      continue
    }
    yield { place, cells: line.cells, isOpen: false }
    ;[at, place] = [line.next, line.nextPlace]
  }
}

function lineAt(text: string, from: number, place: number, separator: Separator, lineEnd: LineEnd): { cells: string[]; isOpen: boolean; next: number; nextPlace: number } {
  const cells: string[] = []
  let at = from
  let nextPlace = place
  for (;;) {
    let cell = ''
    if (text[at] === '"') {
      let begin = at + 1
      for (;;) {
        const end = text.slice(begin, begin + LONGEST_CELL).indexOf('"') + begin
        if (end < begin) return { cells: [...cells, cell], isOpen: true, next: text.length, nextPlace }
        cell += text.slice(begin, end)
        at = end + 1
        if (text[at] !== '"') break
        cell += '"'
        begin = at + 1
      }
      for (let index = cell.indexOf('\n'); index >= 0; index = cell.indexOf('\n', index + 1)) nextPlace++
    }
    // the rest of a cell without marks, or what somebody wrote behind the closing one
    const begin = at
    while (at < text.length && text[at] !== separator && text[at] !== lineEnd) at++
    const isLast = text[at] !== separator
    // one that stands in quotation marks belongs to the cell
    cell += text.slice(begin, isLast && lineEnd === '\n' && at > begin && text[at - 1] === '\r' ? at - 1 : at)
    cells.push(cell)
    at++
    if (isLast) return { cells, isOpen: false, next: at, nextPlace: nextPlace + 1 }
  }
}
