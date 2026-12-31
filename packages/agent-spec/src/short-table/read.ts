import type { Json } from '../expr/values.ts'
import { findPlain, MAX_DEPTH, NUMBER, readQuoted, trim } from './signs.ts'

/** A list as its text names it, and as it was found. */
export interface ReadList {
  path: ReadonlyArray<string | number>
  rows: number
}
export type ReadShort = { ok: true; value: Json; lists: ReadList[] } | { ok: false; why: string }

export interface ShortOptions {
  /** What a word without quotes is at this place, for whoever knows what belongs there. Undefined: what it looks like. */
  plain?: (written: string, path: ReadonlyArray<string | number>) => Json | undefined
}

interface Line {
  /** From 1. */
  number: number
  depth: number
  text: string
  /** An empty line stands before it. */
  isApart: boolean
}
interface Column {
  name: string
  inner: Column[] | null
}
interface Head {
  /** Null: it has no name. */
  name: string | null
  length: number
  /** Each row has a name. */
  isNamed: boolean
  between: string
  columns: Column[] | null
  /** What stands behind the colon. */
  rest: string
}

class NoShort extends Error {}

/** Reads the short form (TOON 4.4). What is not written as it has to be is refused with its line, and nothing is guessed. */
export function readShort(text: string, options: ShortOptions = {}): ReadShort {
  try {
    const reader = new Reader(linesOf(text), options)
    return { ok: true, value: reader.whole(), lists: reader.lists }
  } catch (error) {
    if (error instanceof NoShort) return { ok: false, why: error.message }
    throw error
  }
}

function linesOf(text: string): Line[] {
  const lines: Line[] = []
  let isApart = false
  for (const [at, whole] of (text.startsWith('\ufeff') ? text.slice(1) : text).split('\n').entries()) {
    const line = whole.replace(/\r$/, '').replace(/ +$/, '')
    if (/^ *#/.test(line)) continue
    if (line === '') {
      isApart = true
      continue
    }
    const [blank] = /^[ \t]*/.exec(line)!
    if (blank.includes('\t')) throw new NoShort(`in line ${at + 1} a tab stands before the text. Move it in with two spaces for each level`)
    if (blank.length % 2 !== 0) throw new NoShort(`line ${at + 1} is moved in by ${blank.length} spaces. Each level is two`)
    lines.push({ number: at + 1, depth: blank.length / 2, text: line.slice(blank.length), isApart })
    isApart = false
  }
  return lines
}

const isItem = (text: string): boolean => text === '-' || text.startsWith('- ')
/** The brackets of a list stand before the first colon. */
function isHead(text: string): boolean {
  const colon = findPlain(text, ':')
  const bracket = findPlain(text, '[')
  return colon >= 0 && bracket >= 0 && bracket < colon
}

class Reader {
  readonly lists: ReadList[] = []
  private at = 0
  /** How many lists it is in whose first row was read: between their rows, no line is empty. */
  private inside = 0
  private readonly path: Array<string | number> = []
  private readonly lines: readonly Line[]
  private readonly options: ShortOptions

  constructor(lines: readonly Line[], options: ShortOptions) {
    this.lines = lines
    this.options = options
  }

  whole(): Json {
    const first = this.lines[0]
    if (!first) return {}
    const value = this.root(first)
    if (this.at < this.lines.length) this.fail('nothing can follow here', this.lines[this.at])
    return value
  }

  private root(first: Line): Json {
    if (first.depth > 0) return this.fail('the first line is moved in', first)
    if (isHead(first.text) && first.text.startsWith('[')) {
      this.at++
      return this.under(this.head(first), 0, first)
    }
    if (first.text === '[]') {
      this.at++
      return []
    }
    if (this.lines.length === 1 && findPlain(first.text, ':') < 0) {
      this.at++
      return this.token(first.text, first)
    }
    const all = this.object(0)
    return Object.fromEntries(all)
  }

  private fail(what: string, line: Line | undefined): never {
    throw new NoShort(line ? `in line ${line.number} ${what}` : `at its end ${what}`)
  }

  /** The next line, when it stands at least so deep. */
  private next(depth: number): Line | null {
    const line = this.lines[this.at]
    if (!line || line.depth < depth) return null
    if (line.isApart && this.inside > 0) this.fail('an empty line stands inside of a list', line)
    if (line.depth > depth) this.fail('the text is moved in deeper than what it belongs to', line)
    return line
  }

  /** The fields of an object, from the next line on. */
  private object(depth: number, found = new Map<string, Json>()): Map<string, Json> {
    if (depth > MAX_DEPTH) this.fail(`the values go more than ${MAX_DEPTH} deep into each other`, this.lines[this.at])
    for (let line = this.next(depth); line; line = this.next(depth)) {
      this.at++
      this.field(line.text, depth, line, found)
    }
    return found
  }

  /** `depth`: that of the field. What is in it stands one deeper. */
  private field(text: string, depth: number, line: Line, found: Map<string, Json>): void {
    if (isHead(text)) {
      const head = this.head({ ...line, text })
      if (head.name === null) return this.fail('a list has no name', line)
      return this.put(found, head.name, line, () => this.under(head, depth, line))
    }
    const colon = findPlain(text, ':')
    if (colon < 0) return this.fail('a name with a : behind it is expected', line)
    const rest = trim(text.slice(colon + 1))
    this.put(found, this.name(trim(text.slice(0, colon)), line), line, () => {
      if (rest === '[]') return []
      return rest === '' ? Object.fromEntries(this.object(depth + 1)) : this.token(rest, line)
    })
  }

  private put(found: Map<string, Json>, name: string, line: Line, read: () => Json): void {
    if (found.has(name)) this.fail(`the name ${JSON.stringify(name)} is there twice in the same object`, line)
    this.path.push(name)
    found.set(name, read())
    this.path.pop()
  }

  /** What belongs to the head of a list. */
  private under(head: Head, depth: number, line: Line): Json {
    const { length, between, columns, rest } = head
    const place = { path: [...this.path], rows: length }
    const count = (is: number): void => {
      if (is !== length) this.fail(`the list${head.name === null ? '' : ` ${JSON.stringify(head.name)}`} says that it has ${length} ${length === 1 ? 'row' : 'rows'}, and has ${is}`, line)
    }
    if (rest !== '') {
      const cells = split(rest, between)
      count(cells.length)
      this.lists.push(place)
      return cells.map((cell, at) => this.inPath(at, () => this.token(cell, line)))
    }
    const rows: Json[] = []
    const named = new Map<string, Json>()
    const wide = columns && leaves(columns)
    let read = 0
    for (let row = this.next(depth + 1); row; row = this.next(depth + 1), read++) {
      if (read === 0) this.inside++
      const { text } = row
      this.at++
      if (!columns) {
        if (!isItem(text)) return this.fail('a - is expected before each entry of the list', row)
        rows.push(this.inPath(read, () => this.item(trim(text.slice(1)), depth + 1, row!)))
      } else if (head.isNamed) {
        const colon = findPlain(text, ':')
        if (colon < 0) return this.fail('the name of the row with a : behind it is expected', row)
        this.put(named, this.name(trim(text.slice(0, colon)), row), row, () => this.row(trim(text.slice(colon + 1)), columns, wide!, between, row!))
      } else {
        const [end, colon] = [findPlain(text, between), findPlain(text, ':')]
        if (colon >= 0 && (end < 0 || colon < end)) return this.fail('a : stands in the first cell of a row. A text with a : belongs in quotes', row)
        rows.push(this.inPath(read, () => this.row(text, columns, wide!, between, row!)))
      }
    }
    if (read > 0) this.inside--
    count(read)
    this.lists.push(place)
    return head.isNamed ? Object.fromEntries(named) : rows
  }

  private inPath(at: number, read: () => Json): Json {
    this.path.push(at)
    const value = read()
    this.path.pop()
    return value
  }

  private row(text: string, columns: readonly Column[], wide: number, between: string, line: Line): Json {
    const cells = text === '' ? [] : split(text, between)
    if (cells.length !== wide) this.fail(`the row has ${cells.length} ${cells.length === 1 ? 'value' : 'values'}, and the list has ${wide} ${wide === 1 ? 'field' : 'fields'}`, line)
    let at = 0
    const read = (all: readonly Column[]): Json =>
      Object.fromEntries(all.map(({ name, inner }) => {
        this.path.push(name)
        const value = inner ? read(inner) : this.token(cells[at++]!, line)
        this.path.pop()
        return [name, value]
      }))
    return read(columns)
  }

  /** `depth`: that of the line with the - of the entry. */
  private item(text: string, depth: number, line: Line): Json {
    if (depth > MAX_DEPTH) return this.fail(`the values go more than ${MAX_DEPTH} deep into each other`, line)
    if (text === '') return {}
    if (text === '[]') return []
    if (text.startsWith('[') && isHead(text)) {
      const head = this.head({ ...line, text })
      return head.columns ? this.fail('a table inside of a list needs a name', line) : this.under(head, depth, line)
    }
    if (findPlain(text, ':') < 0) return this.token(text, line)
    const found = new Map<string, Json>()
    this.field(text, depth + 1, line, found)
    return Object.fromEntries(this.object(depth + 1, found))
  }

  private name(token: string, line: Line): string {
    if (!token.startsWith('"')) return token
    const read = readQuoted(token)
    return read.ok ? read.text : this.fail(read.why, line)
  }

  /** One value: in quotes a text, and else what it looks like. */
  private token(token: string, line: Line): Json {
    if (token.startsWith('"')) {
      const read = readQuoted(token)
      return read.ok ? read.text : this.fail(read.why, line)
    }
    const is = this.options.plain?.(token, this.path)
    if (is !== undefined) return is
    if (token === 'true' || token === 'false') return token === 'true'
    if (token === 'null') return null
    return NUMBER.test(token) ? Number(token) + 0 : token
  }

  /** `orders[2]{id,total}:` */
  private head(line: Line): Head {
    const { text } = line
    const bracket = findPlain(text, '[')
    const written = text.slice(0, bracket)
    if (/[ \t]$/.test(written)) return this.fail('a blank stands between the name of a list and its [', line)
    const size = /^\[(0|[1-9]\d*)(:?)([\t|]?)\]/.exec(text.slice(bracket))
    if (!size) return this.fail('the number of rows is expected in the brackets, as in [12]', line)
    const [all, length, named, sign] = size as unknown as [string, string, string, string]
    const between = sign === '' ? ',' : sign
    let at = bracket + all.length
    let columns: Column[] | null = null
    if (text[at] === '{') [columns, at] = this.columns(text, at, between, line)
    if (text[at] !== ':') return this.fail('a : is expected behind the head of a list', line)
    const rest = trim(text.slice(at + 1))
    if (named !== '' && !columns) return this.fail('the names of the fields are missing, as in {id,total}', line)
    if (columns && rest !== '') return this.fail('the rows of a table stand below it, one in each line', line)
    return { name: written === '' ? null : this.name(written, line), length: Number(length), isNamed: named !== '', between, columns, rest }
  }

  private columns(text: string, from: number, between: string, line: Line, depth = 0): [Column[], number] {
    if (depth > MAX_DEPTH) return this.fail(`the values go more than ${MAX_DEPTH} deep into each other`, line)
    const columns: Column[] = []
    for (let at = from + 1; ; at++) {
      const end = findPlain(text, ',|\t{}', at)
      if (end < 0) return this.fail('the } behind the names of the fields is missing', line)
      const token = trim(text.slice(at, end))
      if (token === '') return this.fail('a field has no name', line)
      if (text[end] === '{' && /[ \t]$/.test(text.slice(at, end))) return this.fail('a blank stands between the name of a field and its {', line)
      const name = this.name(token, line)
      if (columns.some((one) => one.name === name)) return this.fail(`the field ${JSON.stringify(name)} is there twice`, line)
      let inner: Column[] | null = null
      at = end
      if (text[at] === '{') [inner, at] = this.columns(text, at, between, line, depth + 1)
      columns.push({ name, inner })
      while (text[at] === ' ') at++
      if (text[at] === '}') return [columns, at + 1]
      if (text[at] !== between) return this.fail(`the names of the fields are not divided as ${between === ',' ? 'the head says, with a comma' : 'the head says'}`, line)
    }
  }
}

const leaves = (columns: readonly Column[]): number => columns.reduce((sum, { inner }) => sum + (inner ? leaves(inner) : 1), 0)

function split(text: string, between: string): string[] {
  const cells: string[] = []
  for (let from = 0; ; ) {
    const end = findPlain(text, between, from)
    if (end < 0) return [...cells, trim(text.slice(from))]
    cells.push(trim(text.slice(from, end)))
    from = end + 1
  }
}
