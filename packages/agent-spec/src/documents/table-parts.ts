/**
 * How a table is cut into parts. A part from the middle of a long table says nothing without the names of its columns, so they stand before its
 * rows. A table with very many columns has more names than a part has letters: it is cut between its columns too, and each part has the names of
 * its own columns and the first cells of its rows, which say what the row is about.
 */
import { cutText, fitted, shortened } from './fit.ts'
import { eachStruck, written, writtenLength } from './struck.ts'

/** Letters of the names before the rows of a part. */
export const MOST_HEAD = 1_000
/** So many of them count as letters of the part, and the others come on top of its length. */
export const COUNTED = 400
/** Longer names are shortened when not all of them have room. A table whose names have no room even so is cut between its columns. */
const MOST_NAME = 40
/** Of a table with more letters in its head than this, no part has the names. */
const MOST_KEPT = 100_000
/** The cells of a table that only holds a page together are texts, and no names. */
const MOST_IN_MIDDLE = 150
/** A line over the whole table, such as its title. */
const MOST_TITLE = 200
/** The first cells of a row say what it is about, while they are so short. */
const LEADS = 3
const MOST_LEAD = 60
/** What stands between two cells. */
const BETWEEN = 3

interface Line {
  cells: string[]
  /** It begins and ends with a stroke, as in Markdown. */
  hasEnds: boolean
}

const lineOf = (text: string): Line => {
  const cells = eachStruck(text.split(/(?<!\\)\|/).map((cell) => cell.trim()))
  if (!text.startsWith('|')) return { cells, hasEnds: false }
  return { cells: cells.slice(1, cells.at(-1) === '' ? -1 : undefined), hasEnds: true }
}
const textOf = (cells: readonly string[], hasEnds: boolean): string => written((hasEnds ? `| ${cells.join(' | ')} |` : cells.join(' | ')).replace(/ {2,}/g, ' ').trim())
const sizeOf = (cells: readonly string[]): number => cells.reduce((sum, cell) => sum + writtenLength(cell) + BETWEEN, 0)
/** Whatever was cut: words with a line through them end where the text ends. */
const closed = (text: string): string => eachStruck([text])[0]!

/** A name does not end as a sentence does: "means the Data Protection Act;" is the first row of a table without a head. */
const isSentence = (cell: string): boolean => /[.;!。；！؛۔]["'”’»\uE001]*$/.test(cell) && (cell.split(' ').length > 3 || /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]{8}/u.test(cell))

/** Whether the first rows of a table are the names of its columns, and not a row like all others, or the text of a page that stands in a table. */
export function isHeadOfTable(head: string): boolean {
  if (head.length > MOST_KEPT) return false
  const lines = head.split('\n').map((line) => lineOf(line).cells)
  // a title over the whole table can be a sentence
  if (lines.some((cells) => cells.length > 1 && cells.filter(isSentence).length * 2 >= cells.length)) return false
  if (writtenLength(head) <= COUNTED) return true
  const most = Math.max(...lines.map((cells) => cells.length))
  return most > 2 && head.length <= most * MOST_IN_MIDDLE
}

/** Some columns of some rows, with their names. */
export interface TablePart {
  head: string
  text: string
}

export class TableHead {
  private readonly lines: Line[]
  readonly width: number
  /** As it stands before whole rows. */
  readonly all: string
  /** Not even the shortened names of all columns have room. */
  readonly isWide: boolean

  private readonly most: number

  /** `most`: letters of the names. */
  constructor(head: string, most = MOST_HEAD) {
    this.most = Math.max(most, COUNTED)
    this.lines = head === '' ? [] : head.split('\n').map(lineOf)
    this.width = Math.max(0, ...this.lines.map(({ cells }) => cells.length))
    const every = Array.from({ length: this.width }, (_, column) => column)
    this.isWide = writtenLength(head) > COUNTED && every.reduce((sum, column) => sum + this.needOf(column), 0) > this.most
    this.all = this.isWide ? '' : writtenLength(head) <= COUNTED ? written(head) : this.of(every)
  }

  /** The names of these columns, in lines as the table has them. */
  of(columns: readonly number[]): string {
    const lines = this.lines.map(({ cells, hasEnds }) => {
      const isTitle = cells.length !== this.width
      return { hasEnds, isTitle, cells: isTitle ? cells : columns.map((column) => cells[column]!) }
    })
    if (lines.reduce((sum, { cells }) => sum + sizeOf(cells), 0) <= this.most) return lines.map(({ cells, hasEnds }) => textOf(cells, hasEnds)).join('\n')
    const names = lines.flatMap(({ cells, isTitle }) => (isTitle ? cells.map((cell) => shortened(cell, Math.floor(MOST_TITLE / cells.length))) : cells))
    const fit = fitted(names, this.most - names.length * BETWEEN)
    let at = 0
    return lines.map(({ cells, hasEnds }) => textOf(cells.map(() => closed(fit[at++]!)), hasEnds)).join('\n')
  }

  private needOf(column: number): number {
    return this.lines.reduce((sum, { cells }) => sum + (cells.length === this.width ? Math.min(cells[column]!.length, MOST_NAME) + BETWEEN : 0), 0)
  }

  /**
   * Rows that have no room beside the names of all their columns: each part has some of the columns, for as many rows as it has room for. Null for
   * rows with more or fewer cells than there are names: nobody knows whose they are.
   */
  *across(rows: readonly string[], room: number): Generator<{ row: number; part: TablePart | null }> {
    const lines = rows.map(lineOf)
    const regular = lines.filter(({ cells }) => cells.length === this.width)
    const leads = leadsOf(regular)
    const groups = this.groupsOf(leads)
    let batch: Line[] = []
    let sizes = groups.map(() => 0)
    let first = 0
    for (const [row, line] of lines.entries()) {
      const isRegular = line.cells.length === this.width
      const own = isRegular ? groups.map((columns) => sizeOf(columns.map((column) => line.cells[column]!)) + 1) : []
      if (batch.length > 0 && (!isRegular || own.some((size, at) => sizes[at]! + size > room))) {
        for (const part of this.partsOf(batch, leads, groups, room)) yield { part, row: first }
        ;[batch, sizes] = [[], groups.map(() => 0)]
      }
      if (!isRegular) {
        yield { part: null, row }
        continue
      }
      if (batch.length === 0) first = row
      batch.push(line)
      sizes = sizes.map((size, at) => size + own[at]!)
    }
    if (batch.length > 0) for (const part of this.partsOf(batch, leads, groups, room)) yield { part, row: first }
  }

  private *partsOf(rows: readonly Line[], leads: readonly number[], groups: ReadonlyArray<readonly number[]>, room: number): Generator<TablePart> {
    for (const columns of groups) {
      // nothing stands in these columns
      if (rows.every(({ cells }) => columns.slice(leads.length).every((column) => cells[column] === ''))) continue
      const text = rows.map(({ cells, hasEnds }) => textOf(columns.map((column) => cells[column]!), hasEnds)).join('\n')
      if (rows.length > 1 || writtenLength(text) <= room) yield { head: this.of(columns), text }
      else yield* this.piecesOf(rows[0]!, leads, columns.slice(leads.length), room)
    }
  }

  /** One row that is longer than a part, cut between its cells: each piece says which ones it has. Null when it has other columns than the names. */
  row(text: string, room: number): TablePart[] | null {
    const line = lineOf(text)
    if (this.width < 2 || line.cells.length !== this.width) return null
    const leads = leadsOf([line])
    return [...this.piecesOf(line, leads, line.cells.map((_, column) => column).slice(leads.length), room)]
  }

  private *piecesOf({ cells, hasEnds }: Line, leads: readonly number[], columns: readonly number[], room: number): Generator<TablePart> {
    const begin = leads.map((column) => cells[column]!)
    const free = Math.max(Math.floor(room / 2), room - sizeOf(begin) - BETWEEN)
    let open: number[] = []
    let size = 0
    const part = (own: readonly number[], texts: readonly string[]): TablePart => ({ head: this.of([...leads, ...own]), text: textOf([...begin, ...texts], hasEnds) })
    for (const column of columns) {
      const cell = cells[column]!
      const length = writtenLength(cell) + BETWEEN
      if (open.length > 0 && size + length > free) {
        yield part(open, open.map((one) => cells[one]!))
        ;[open, size] = [[], 0]
      }
      if (length > free) for (const piece of cutText(cell, free)) yield part([column], [piece])
      else {
        open.push(column)
        size += length
      }
    }
    if (open.some((column) => cells[column] !== '')) yield part(open, open.map((column) => cells[column]!))
  }

  /** The columns of each part, the first ones of the table in all of them. */
  private groupsOf(leads: readonly number[]): number[][] {
    const start = leads.reduce((sum, column) => sum + this.needOf(column), 0)
    const groups: number[][] = []
    let need = Infinity
    for (let column = leads.length; column < this.width; column++) {
      if (need + this.needOf(column) > this.most) {
        groups.push([...leads])
        need = start
      }
      groups.at(-1)!.push(column)
      need += this.needOf(column)
    }
    return groups
  }
}

/** The first columns, while what stands in them is short in every row. */
function leadsOf(rows: readonly Line[]): number[] {
  const leads: number[] = []
  const width = rows[0]?.cells.length ?? 0
  while (leads.length < Math.min(LEADS, width - 1) && rows.every(({ cells }) => cells[leads.length]!.length <= MOST_LEAD)) leads.push(leads.length)
  return leads
}
