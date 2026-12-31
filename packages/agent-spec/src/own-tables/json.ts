/**
 * The tables in a file of JSON (KNW-6, docs/agents/questions.md, "Tables from files"): a list of objects, one object for each line, or lists inside of objects. Each list
 * is a table, and each of its items a row. A field inside of another one is a column, `customer.name`. A list inside of an item is a table of its own, whose rows say
 * to which row above they belong: by its number, or by the number of the row when nothing else tells the rows apart.
 *
 * What a column holds is found out by `tableIn`, as for every other file.
 */
import { lettersOf, type FileCell, type FileRow } from '../data-step/rows.ts'
import { dayIn } from './days.ts'
import { DEEPEST, JsonText, NoJson, type JsonFault, type JsonScalar } from './json-text.ts'
import { LONGEST_TEXT, tableIn, type FoundTable, type TableRead, type TableReading } from './read.ts'

export interface JsonTable {
  /** Where its list lies in the file: `orders.lines`. Null: the file is the list itself. */
  path: string | null
  /** What stands above each column. Null: its items are lists, so the first of them can hold the headings, as in a sheet. */
  headings: string[] | null
  rows: FileRow[]
  /** It is one object alone, and no list of them. */
  isSingle: boolean
  /** The table of the items in which its list lies, by its place among the tables. The first column here has the value that the column `of` has there, both by their places. */
  within: { table: number; of: number } | null
  /** Fields that hold longer texts than a cell can. */
  tooLong: string[]
}
export type JsonProblem = JsonFault | { code: 'no_list' }
export type JsonRead = { ok: true; tables: JsonTable[] } | { ok: false; problem: JsonProblem }

const ENDING = /\.(?:json|jsonl|ndjson)$/i
export const isJsonName = (name: string): boolean => ENDING.test(name)

/** The tables of the file, each behind the one in which it lies. A text that is no JSON gives none, and the place is named. `name`: what one row of the file itself is told from others by. */
export function tablesOfJson(text: string, name: string): JsonRead {
  const root = new Items(null, '', name.replace(ENDING, '').trim())
  try {
    const isLines = eachLineIsJson(text)
    if (isLines) readLines(text, root)
    else readWhole(new JsonText(text), root)
    const all: Items[] = []
    const gather = (table: Items): void => {
      table.gatherSingles()
      if (table.rows.length > 0 && (table.columns.size > 0 || !table.isSingle)) all.push(table)
      for (const list of table.lists.values()) gather(list)
    }
    gather(root)
    if (all.length === 0) return { ok: false, problem: { code: 'no_list' } }
    for (const table of all) table.findKey()
    return { ok: true, tables: all.map((table) => table.written(all)) }
  } catch (error) {
    if (error instanceof NoJson) return { ok: false, problem: error.fault }
    throw error
  }
}

/**
 * The same file without the lists at these places, for somebody who has looked at its tables and wants some of them. What stays is as it was written, digit for digit, and a list
 * goes with everything inside of it. The text is one that `tablesOfJson` has read.
 */
export function withoutLists(text: string, places: ReadonlySet<string>): string {
  if (places.size === 0) return text
  const copy = (from: JsonText, path: string): string => {
    const [sign, start] = [from.next(), from.at]
    const parts: string[] = []
    if (sign === '{') {
      from.object((name) => {
        const place = path === '' ? name : `${path}.${name}`
        from.next()
        const value = copy(from, place)
        if (!places.has(place)) parts.push(`${JSON.stringify(name)}:${value}`)
      })
      return `{${parts.join(',')}}`
    }
    // the items of a list lie at the place of the list. A list in a list is a cell, so nothing of it is a table
    if (sign !== '[') { from.scalar(); return from.text.slice(start, from.at) }
    from.list(() => void parts.push(copy(from, path)))
    return `[${parts.join(',')}]`
  }
  const whole = new JsonText(text)
  const made: string[] = []
  while (whole.next() !== '') made.push(copy(whole, ''))
  return made.join('\n')
}

/** The columns by which the rows of such a table belong to those of the one around it, by the names that both got. */
export function linkUp({ within }: JsonTable, own: FoundTable, above: FoundTable): { column: string; of: string } | null {
  if (!within) return null
  const [column, of] = [own.columns.find(({ letter }) => letter === lettersOf(0)), above.columns.find(({ letter }) => letter === lettersOf(within.of))]
  return column && of ? { column: column.name, of: of.name } : null
}

/** What the columns of such a table hold. */
export function readJsonTable({ rows, headings, tooLong }: JsonTable, reading: TableReading): TableRead {
  const read = tableIn((take) => { for (const row of rows) take(row) }, { ...reading, ...(headings && { headings }) })
  if (read.ok && tooLong.length > 0) read.table.notes.unshift({ code: 'long_left_out', headings: tooLong, most: LONGEST_TEXT })
  return read
}

/** One value on each line, as programs write a log or an export. The first line alone says it, or the first two of them begin an object each. */
function eachLineIsJson(text: string): boolean {
  const [first, second] = [...linesOf(text, 2)]
  if (!first || !second) return false
  if (first.text.trimStart().startsWith('{') && second.text.trimStart().startsWith('{')) return true
  try {
    const one = new JsonText(first.text)
    if (!'[{'.includes(one.next())) return false
    skip(one, 0)
    return one.next() === ''
  } catch (error) {
    if (error instanceof NoJson) return false
    throw error
  }
}
function* linesOf(text: string, most = Infinity): Generator<{ line: number; text: string }> {
  let count = 0
  for (let at = 0, line = 1; at < text.length && count < most; line++) {
    const end = text.indexOf('\n', at)
    const own = text.slice(at, end < 0 ? text.length : end)
    if (own.trim() !== '') {
      count++
      yield { line, text: own }
    }
    at = end < 0 ? text.length : end + 1
  }
}

function readLines(text: string, root: Items): void {
  for (const { line, text: own } of linesOf(text)) {
    try {
      const one = new JsonText(own)
      root.take(one, null, line)
      if (one.next() !== '') one.broken()
    } catch (error) {
      if (error instanceof NoJson) throw new NoJson({ ...error.fault, line })
      throw error
    }
  }
}

function readWhole(text: JsonText, root: Items): void {
  const sign = text.next()
  if (sign === '[') text.list(() => root.take(text, null, null))
  else if (sign === '{') {
    // several objects behind each other, each over several lines, are a list too
    for (; text.next() !== ''; ) {
      if (text.next() !== '{') text.broken()
      root.take(text, null, null)
    }
    root.isSingle = root.rows.length === 1
  } else if (sign !== '') text.scalar()
  if (text.next() !== '') text.broken()
}

/** Reads over a value of any kind. */
function skip(text: JsonText, depth: number): void {
  if (depth > DEEPEST) throw new NoJson({ code: 'too_deep', line: text.line, most: DEEPEST })
  const sign = text.next()
  if (sign === '{') text.object(() => skip(text, depth + 1))
  else if (sign === '[') text.list(() => skip(text, depth + 1))
  else text.scalar()
}

interface Item {
  line: number
  /** By the place of the column. */
  cells: Map<number, FileCell>
  /** The item in whose list this one lies. */
  above: Item | null
}

/** The items of one list, or of all lists at the same place of the items above. */
class Items {
  /** Where each column stands, by its heading. */
  readonly columns = new Map<string, number>()
  readonly lists = new Map<string, Items>()
  rows: Item[] = []
  isSingle = false
  /** Rows came to it, or to the items above, out of their order in the file. */
  private isMixed = false
  /** All items so far are lists: they lie as the rows of a sheet do. */
  private areLists = true
  private readonly tooLong = new Set<string>()
  /** The heading by whose values the rows can be told apart, for the lists inside of them. */
  private key: string | null = null

  readonly above: Items | null
  /** Where it lies in the items above. */
  readonly path: string
  /** What is said about its rows where they are meant from somewhere else: `lines row`. */
  private readonly name: string
  constructor(above: Items | null, path: string, name: string) {
    this.above = above
    this.path = path
    this.name = name
  }

  private columnOf(heading: string): number {
    const known = this.columns.get(heading)
    if (known !== undefined) return known
    this.columns.set(heading, this.columns.size)
    return this.columns.size - 1
  }
  private listAt(path: string): Items {
    const known = this.lists.get(path)
    if (known) return known
    const list = new Items(this, path, lastOf(path))
    this.lists.set(path, list)
    return list
  }
  /** What a value is called that has no name of its own: `tags` in the list `tags`. */
  private get ownName(): string {
    return this.above === null ? 'value' : this.name
  }
  private add(line: number, above: Item | null): Item {
    const item: Item = { line, cells: new Map(), above }
    this.rows.push(item)
    return item
  }

  /** Reads one item. `line`: where it stands, when the text is a part of the file. */
  take(text: JsonText, above: Item | null, line: number | null, depth = 0): void {
    const sign = text.next()
    const item = this.add(line ?? text.line, above)
    if (sign !== '[' || this.above !== null) {
      this.areLists = false
      return this.read(text, item, '', line, depth)
    }
    // of a list of lists each inner one is a row
    let place = 0
    text.list(() => {
      place++
      if ('[{'.includes(text.next())) this.set(item, String(place), whole(text, depth))
      else this.set(item, String(place), text.scalar())
    })
  }

  private read(text: JsonText, item: Item, path: string, line: number | null, depth: number): void {
    if (depth > DEEPEST) throw new NoJson({ code: 'too_deep', line: line ?? text.line, most: DEEPEST })
    const sign = text.next()
    if (sign === '{') {
      const value = ofMongo(text)
      if (value) return this.set(item, path, value)
      return text.object((name) => this.read(text, item, path === '' ? name : `${path}.${name}`, line, depth + 1))
    }
    if (sign !== '[') return this.set(item, path, text.scalar())
    // a list inside of a list has no name, so it stands in its cell as it is written
    if (path === '') return this.set(item, path, whole(text, depth))
    const list = this.listAt(path)
    text.list(() => list.take(text, item, line, depth + 1))
  }

  private set(item: Item, path: string, value: JsonScalar): void {
    const heading = path === '' ? this.ownName : path
    const column = this.columnOf(heading)
    if (value.is === 'text' && value.text.length > LONGEST_TEXT) return void this.tooLong.add(heading)
    const cell = cellOf(value)
    if (cell) item.cells.set(column, cell)
    else item.cells.delete(column)
  }

  /** Some items have one value where the others have a list: it is a list with one item. */
  gatherSingles(): void {
    for (const [path, list] of [...this.lists].sort(([one], [other]) => one.length - other.length)) {
      const own = [...this.columns].flatMap(([heading, column]) => (heading === path || heading.startsWith(`${path}.`) ? [{ heading: heading.slice(path.length + 1), column }] : []))
      const made = new Map<Item, Item>()
      const itemFor = (row: Item): Item => { const item = made.get(row) ?? list.add(row.line, row); made.set(row, item); return item }
      for (const { heading, column } of own) {
        for (const row of this.rows) {
          const cell = row.cells.get(column)
          if (!cell) continue
          list.areLists = false
          itemFor(row).cells.set(list.columnOf(heading === '' ? list.ownName : heading), cell)
          row.cells.delete(column)
        }
        this.columns.delete(heading === '' ? path : `${path}.${heading}`)
      }
      for (const [inner, items] of [...this.lists]) {
        if (!inner.startsWith(`${path}.`)) continue
        const target = list.listAt(inner.slice(path.length + 1))
        const places = [...items.columns].map(([heading, from]) => [from, target.columnOf(heading)] as const)
        for (const row of items.rows) target.rows.push({ line: row.line, cells: new Map(places.flatMap(([from, to]) => (row.cells.has(from) ? [[to, row.cells.get(from)!] as const] : []))), above: itemFor(row.above!) })
        this.lists.delete(inner)
      }
      if (made.size > 0) list.isMixed = true
    }
    if (this.isMixed || [...this.lists.values()].some(({ isMixed }) => isMixed)) this.putInOrder()
  }
  /** The rows of each list inside, in the order of the rows here. */
  private putInOrder(): void {
    const places = new Map(this.rows.map((row, index) => [row, index]))
    for (const list of this.lists.values()) {
      list.rows.sort((one, other) => places.get(one.above!)! - places.get(other.above!)!)
      list.isMixed = true
    }
  }

  findKey(): void {
    if (this.isSingle || ![...this.lists.values()].some(({ rows }) => rows.length > 0)) return
    const differ = [...this.columns].filter(([, column]) => {
      const seen = new Set<string>()
      return this.rows.every((row) => { const text = codeIn(row.cells.get(column)); return text !== null && !seen.has(text) && seen.add(text) })
    }).map(([heading]) => heading)
    // the lines of one order have the numbers 1 to 3, and so have those of the next one: in a short file they can differ by chance
    const isInside = this.above !== null && !this.above.isSingle
    this.key = differ.find((heading) => (isInside ? UNIQUE : NUMBERED).test(lastOf(heading))) ?? (isInside ? null : differ[0]) ?? null
    if (this.key !== null) return
    this.key = this.above === null ? 'row' : `${this.name} row`
    const column = this.columnOf(this.key)
    for (const [index, { cells }] of this.rows.entries()) cells.set(column, { kind: 'number', shown: String(index + 1), exact: String(index + 1) })
  }

  /** Its columns as they stand in the table. */
  private get kept(): Array<[heading: string, column: number]> {
    return [...this.columns].filter(([heading]) => !this.tooLong.has(heading))
  }

  /** `all`: the tables of the file, each by its place. */
  written(all: readonly Items[]): JsonTable {
    const { above, kept, tooLong, isSingle } = this
    const key = above?.key ?? null
    const common = { path: this.wholePath, isSingle, tooLong: [...tooLong] }
    const rowsOf = (cellsOf: (row: Item) => ReadonlyArray<FileCell | undefined>): FileRow[] =>
      this.rows.map((row) => ({ number: row.line, cells: new Map(cellsOf(row).flatMap((cell, index) => (cell ? [[index, cell] as const] : []))) }))
    if (above === null || key === null) return { ...common, headings: this.areLists && above === null ? null : kept.map(([heading]) => heading), rows: rowsOf(({ cells }) => kept.map(([, column]) => cells.get(column))), within: null }
    // a line has a number of its own, and that of its order beside it
    const heading = kept.some(([own]) => own === key) ? `${above.name} ${key}` : key
    const from = above.columns.get(key)!
    return {
      ...common, headings: [heading, ...kept.map(([own]) => own)], rows: rowsOf((row) => [row.above!.cells.get(from), ...kept.map(([, column]) => row.cells.get(column))]),
      within: { table: all.indexOf(above), of: above.kept.findIndex(([own]) => own === key) + (above.above?.key == null ? 0 : 1) },
    }
  }
  private get wholePath(): string | null {
    if (this.above === null) return null
    const above = this.above.wholePath
    return above === null ? this.path : `${above}.${this.path}`
  }
}

const lastOf = (path: string): string => path.slice(path.lastIndexOf('.') + 1)
const UNIQUE = /^_?id$|^(?:uuid|guid)$/i
/** `id`, `orderNo`, `item_code` */
const NUMBERED = /^_?id$|^(?:no|nr|num|number|nummer|key|code|sku|uuid|guid)$|(?:[a-z\d](?:Id|ID|No|Nr|Number|Nummer|Key|Code))$|[ _-](?:id|no|nr|number|nummer|key|code)$/i
const LONGEST_CODE = 60
/** A value that can stand for its row in another table: a number without a point, or a short text that holds one. */
function codeIn(cell: FileCell | undefined): string | null {
  if (cell?.kind === 'number') return /^\d+$/.test(cell.exact) ? cell.exact : null
  if (cell?.kind !== 'text') return null
  const text = cell.text.trim()
  return text.length <= LONGEST_CODE && /\d/.test(text) && !/[\s@]/.test(text) && dayIn(text) === null ? text : null
}

/** A value of several parts as it is written, without the spaces between them. */
function whole(text: JsonText, depth: number): JsonScalar {
  text.next()
  const from = text.at
  skip(text, depth + 1)
  const written = text.text.slice(from, text.at)
  return { is: 'text', text: JSON.stringify(JSON.parse(written)) }
}

const MARKED = /\{\s*"\$(oid|uuid|date|numberDecimal|numberLong|numberInt|numberDouble)"\s*:/y
/** What the export of MongoDB writes where JSON has no such value: `{"$oid": "…"}`, `{"$date": "…"}`. Null: it is an object like others. */
function ofMongo(text: JsonText): JsonScalar | null {
  MARKED.lastIndex = text.at
  const found = MARKED.exec(text.text)
  if (!found) return null
  const from = text.at
  const kind = found[1]!
  text.at += found[0].length
  const value = text.next() === '{' ? ofMongo(text) : text.next() === '[' ? null : text.scalar()
  if (value && text.next() === '}') {
    text.at++
    if (kind.startsWith('number')) return value.is === 'text' ? numberFrom(value.text) : value
    if (kind !== 'date' || value.is !== 'number') return value
    const at = new Date(Number(value.digits))
    if (!Number.isNaN(at.getTime())) return { is: 'text', text: at.toISOString() }
  }
  text.at = from
  return null
}
/** `NaN` and `Infinity` are numbers there, and nobody can count with them. */
const numberFrom = (digits: string): JsonScalar => (/^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(digits) ? { is: 'number', digits } : { is: 'nothing' })

function cellOf(value: JsonScalar): FileCell | null {
  if (value.is === 'nothing') return null
  if (value.is === 'flag') return { kind: 'boolean', is: value.value }
  if (value.is === 'text') return value.text.trim() === '' ? null : { kind: 'text', text: value.text }
  const digits = plainDigits(value.digits)
  if (digits === null) return { kind: 'text', text: value.digits }
  const count = digits.replace(/\D/g, '').replace(/^0+/, '').length
  // a program keeps 17 digits of a number at the most, and the last two of them are what a sum leaves behind. More were written by somebody who means each one
  return count > (digits.includes('.') ? 17 : 15) ? { kind: 'text', text: digits } : { kind: 'number', shown: digits, exact: digits }
}

const MOST_POWER = 30
/** `1.5e3` is `1500`. Null: it is far larger or smaller than anything in a table. */
function plainDigits(digits: string): string | null {
  const [, minus = '', whole = '', behind = '', power = '0'] = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(digits) ?? []
  const shift = Number(power)
  if (Math.abs(shift) > MOST_POWER || whole.length + behind.length > 60) return null
  const all = `${whole}${behind}`
  const point = whole.length + shift
  const plain = shift === 0 ? `${whole}${behind === '' ? '' : `.${behind}`}` : point <= 0 ? `0.${'0'.repeat(-point)}${all}` : point >= all.length ? all.padEnd(point, '0') : `${all.slice(0, point)}.${all.slice(point)}`
  const short = plain.replace(/^0+(?=\d)/, '')
  return /[1-9]/.test(short) ? `${minus}${short}` : short
}
