/**
 * The text of a table file, a sheet of a workbook (`xlsx.ts`) or a CSV file (`csv.ts`), as Markdown (DRD-3):
 *
 * - Cells after an empty row are a table of their own. The heading row of a table is its first row with two filled cells
 *   or more; what stands above it is text. Without such a row, and when the first row is one as those below it (`REQ-001`
 *   over `REQ-002`), the headings are the column letters. A heading merged over several columns stands over each of them,
 *   together with the heading below it: `2026 / Q1`.
 * - A title can have several cells too, such as its day at the right or links to other sheets. Then the heading row is the one
 *   below it that is at least twice as full, with words over values (`headingRow`).
 * - A row with an amount that stands alone is no heading of anything.
 * - The first column, `Row`, has the number of the row. A column without any value is left out, a value in a column
 *   without a heading stands under `(column C)`.
 * - Cells after an empty row that go on with the table above (`goesOnWithTable`) have its headings: people leave a row
 *   empty between two groups of rows, and the first row behind it is no heading.
 * - Hidden rows and columns are marked `(hidden)`.
 * - Notes and comments follow the table of their cell, without names: `Note on C7 (Days): 5 since May [Reply: Agreed]
 *   (resolved)`.
 */
import { cellKey, columnLetter } from '@nexgile/sheet-cells'
import type { Cell, Row, Sheet } from './xlsx-sheets.ts'
import type { Area, Remark } from './xlsx-workbook.ts'

/** Rows that can be the heading together, when headings are merged over several columns. */
const MAX_HEADING_ROWS = 3
/** Characters kept free for the sentence at the end of a text that was cut. */
export const ENDING_ROOM = 5_000

/** A table's columns, with their headings. */
export interface Heading {
  columns: number[]
  texts: string[]
  /** The rows it was read from. */
  rows: Row[]
}
/** The table before a block, which the block may go on with. */
interface Before {
  heading: Heading
  /** Its last rows, of all blocks that went on with it. */
  rows: Row[]
}
/** Rows of a table that a row behind it is compared with. */
const COMPARED_ROWS = 50
/** Rows of a title with several cells that can stand above the headings. */
const MAX_TITLE_ROWS = 10

/** The last item whose number is `at` or less, of items in the order of their numbers. */
export function lastUpTo<T>(items: readonly T[], at: number, numberOf: (item: T) => number): T | undefined {
  let [low, high] = [0, items.length]
  while (low < high) {
    const middle = (low + high) >> 1
    if (numberOf(items[middle]!) <= at) low = middle + 1
    else high = middle
  }
  return items[low - 1]
}

export function textAt(row: Row | undefined, column: number): string {
  const cell = lastUpTo(row?.cells ?? [], column, (c) => c.column)
  return cell?.column === column ? cell.text : ''
}
const inTable = (text: string) => text.replaceAll('|', '\\|')
/** A line that Markdown would read as a heading, a list or a table stays plain text. */
const plainLine = (text: string) => text.replace(/^([#>|]|[-*+] )/, '\\$1')
/** What a person does not see in Excel. */
const ifHidden = (text: string, hidden: boolean) => (hidden ? `${text} (hidden)` : text)
const tableLine = (cells: string[]) => `| ${cells.join(' | ')} |`

/** The runs of rows without an empty one between them. A row that only cells from above reach into is not empty. */
function blocksOf(rows: Row[], merged: Area[]): Row[][] {
  const down = new Map<number, number>()
  for (const { fromRow, toRow } of merged) if (toRow > fromRow) down.set(fromRow, Math.max(toRow, down.get(fromRow) ?? 0))
  const blocks: Row[][] = []
  let until = 0
  for (const row of rows) {
    if (blocks.length > 0 && row.number <= until + 1) blocks.at(-1)!.push(row)
    else blocks.push([row])
    until = Math.max(until, row.number, down.get(row.number) ?? 0)
  }
  return blocks
}

export const columnsOf = (rows: Row[]) => [...new Set(rows.flatMap((row) => row.cells.map((cell) => cell.column)))].sort((a, b) => a - b)

/** What stands over a column in one row: its own cell, or the merged one that covers it. */
function headingAt(row: Row, column: number, merged: Area[], rows: Row[]): string {
  const area = merged.find((m) => m.fromRow <= row.number && row.number <= m.toRow && m.fromColumn <= column && column <= m.toColumn)
  return area ? textAt(rows.find((r) => r.number === area.fromRow), area.fromColumn) : textAt(row, column)
}

/** A number that is a value; a year may as well be a heading. */
const isAmount = ({ kind, text }: Cell) => kind === 'number' && !/^(19|20)\d\d$/.test(text)

/**
 * Whether the row under a heading row belongs to the heading: something in it stands under a heading merged over several
 * columns, nothing under a heading of one column, and it holds words or years.
 */
function goesOnWithHeading(row: Row | undefined, above: Row, merged: Area[]): row is Row {
  if (!row) return false
  const wide = merged.filter((m) => m.fromRow <= above.number && above.number <= m.toRow && m.toColumn > m.fromColumn && textAt(above, m.fromColumn) !== '')
  const isUnderWide = (column: number) => wide.some((m) => m.toRow < row.number && m.fromColumn <= column && column <= m.toColumn)
  return (
    row.cells.some((cell) => isUnderWide(cell.column)) &&
    row.cells.every((cell) => (isUnderWide(cell.column) || textAt(above, cell.column) === '') && !isAmount(cell))
  )
}

const cellAt = (row: Row, column: number) => lastUpTo(row.cells, column, (c) => c.column)
/** How many words a text has; in Chinese two characters count as one. */
const wordsOf = (text: string) => text.replace(/\p{Script=Han}{1,2}/gu, ' xx ').split(/\s+/).filter((word) => /\p{L}{2}/u.test(word)).length
/**
 * What the numbers of a table's rows have in common: `REQ-012` is `REQ-#`, `2.1.4` is `#.#`, `B.3` is `a.#`. Null for a text without a
 * number, for a year, which may as well be a heading, and for a long text.
 */
const shapeOf = ({ kind, text }: Cell) =>
  kind === 'date' || text.length > 40 || !/\d/.test(text) || /^(19|20)\d\d$/.test(text)
    ? null
    : text.replace(/(?<!\p{L})\p{Lu}(?!\p{L})/gu, 'a').replace(/\d+(?:\.\d+)+/g, '#.#').replace(/\d+/g, '#')
/** Whether a cell has words as a heading seldom has them: a sentence. */
const isSentence = ({ kind, text }: Cell) => kind === 'text' && wordsOf(text) >= 4 && (text.length > 60 || /[.;!\u3002\uff1b\uff01\u0964]$/.test(text))
const isLong = ({ kind, text }: Cell) => kind === 'text' && wordsOf(text) >= 5
const cellsIn = (rows: Row[], column: number) => rows.flatMap((row) => (textAt(row, column) === '' ? [] : [cellAt(row, column)!]))
const mostOf = (cells: Cell[], is: (cell: Cell) => boolean) => cells.filter(is).length * 5 >= cells.length * 3
/** The values of a column that has a few of them again and again, such as `must` and `should`. */
function fewValues(cells: Cell[]): Set<string> | null {
  const values = new Set(cells.map(({ text }) => text))
  return cells.length >= values.size * 2 ? values : null
}

/** Whether the first row of a block is one more row of the table above, and no heading of a table of its own. */
function isRowOf(first: Row, block: Row[], { heading, rows }: Before): boolean {
  const columns = first.cells.map((cell) => {
    const [over, below] = [cellsIn(rows, cell.column), cellsIn(block, cell.column).slice(1)]
    return { cell, over, below, values: fewValues(over) }
  })
  const isHeading = columns.some(
    ({ cell, over, below, values }) =>
      // the headings once more, or a cell of another kind than the column has
      cell.text === heading.texts[heading.columns.indexOf(cell.column)] ||
      (over.length > 0 && (!over.some(({ kind }) => kind === cell.kind) || (isLong(cell) && !over.some(isLong)))) ||
      // the cells below it are of another kind than the column has, or they are as the column and it is not
      (over.length > 0 && below.length > 0 && !below.some(({ kind }) => over.some((above) => above.kind === kind))) ||
      (below.length > 0 && !isLong(cell) && mostOf(below, isLong)) ||
      (below.length > 0 && values !== null && !values.has(cell.text) && mostOf(below, ({ text }) => values.has(text))),
  )
  if (isHeading) return false
  const [{ cell: leftmost, over: days }] = columns as [(typeof columns)[number]]
  if (leftmost.kind === 'date' && days.length > 0) return true
  // the count goes on
  if (leftmost.kind === 'number' && Number(leftmost.text) === Number(days.at(-1)?.text) + 1) return true
  const isSeen = columns.some(({ cell, over }) => over.some(({ text }) => text === cell.text))
  const isRow = columns.some(({ cell, over, below, values }) => {
    // a heading may be as a value of the table above, and then the cells below it are not
    const areAll = (is: (cell: Cell) => boolean) => is(cell) && mostOf([cell, ...below], is)
    const shapes = new Set(over.map(shapeOf))
    if (cell.kind !== 'text' || over.length === 0) return false
    return areAll((one) => shapeOf(one) !== null && shapes.has(shapeOf(one))) || ((isSentence(cell) || (isSeen && isLong(cell))) && mostOf(over, isLong)) || (values !== null && areAll(({ text }) => values.has(text)))
  })
  return isRow || looksAsRow(first, heading, rows)
}

/** Whether each cell of a row looks as those of its column, in a table whose headings look different. A row with fewer cells than the table can be anything. */
function looksAsRow(first: Row, { columns, rows: headings }: Heading, rows: Row[]): boolean {
  const above = (column: number) => cellsIn(rows, column)
  const isFormatted = (column: number) => headings.every((row) => above(column).every(({ style }) => style !== undefined && style !== cellAt(row, column)?.style))
  return (
    headings.length > 0 &&
    first.cells.length === columns.length &&
    first.cells.every((cell) => cell.style !== undefined && above(cell.column).some(({ style }) => style === cell.style) && isFormatted(cell.column))
  )
}

/**
 * Where a block goes on with the table above: the place of its first row in it, behind the lines that name a group; -1 for a table
 * of its own. It goes on with a number in its first row, in the same columns and with nothing of another kind than the row before,
 * and with a row that is one as those above (`isRowOf`).
 */
function goesOnWithTable(block: Row[], before: Before): number {
  const { heading, rows } = before
  const last = rows.at(-1)
  if (!last) return -1
  const { cells } = block[0]!
  if (cells.some(isAmount) && cells.every((cell) => last.cells.every((above) => above.column !== cell.column || above.kind === cell.kind)) && columnsOf(block).every((column) => heading.columns.includes(column))) return 0
  const first = block.findIndex((row) => row.cells.length > 1)
  return first >= 0 && isRowOf(block[first]!, block.slice(first), before) ? first : -1
}

/** The headings of a table for rows that go on with it, which may have a value in a column that nobody filled before. */
function withColumns(heading: Heading, rows: Row[]): Heading {
  const more = columnsOf(rows).filter((column) => !heading.columns.includes(column))
  if (more.length === 0) return heading
  const columns = [...heading.columns, ...more].sort((a, b) => a - b)
  const nameOf = (column: number) => (heading.rows.length === 0 ? columnLetter(column) : `(column ${columnLetter(column)})`)
  return { ...heading, columns, texts: columns.map((column) => heading.texts[heading.columns.indexOf(column)] ?? nameOf(column)) }
}

/**
 * Whether the first row of a table is a row as those below it, so that the table has no headings: their numbers count, `REQ-001`
 * and `REQ-002`, or both are sentences with the same words beside them.
 */
function hasNoHeading([first, ...below]: Row[]): boolean {
  const [one, ...beside] = first!.cells as [Cell, ...Cell[]]
  const others = cellsIn(below, one.column)
  const two = others[0]
  if (!two || one.kind !== two.kind || one.kind === 'date' || beside.length === 0) return false
  if (isLong(one) && mostOf(others, isLong)) {
    const isBelow = (cell: Cell) => cellsIn(below, cell.column).some(({ text }) => text === cell.text)
    return (isSentence(one) || beside.some(isBelow)) && beside.every((cell) => isBelow(cell) || isSentence(cell) || cellsIn(below, cell.column).length === 0)
  }
  if (shapeOf(one) === null || shapeOf(one) !== shapeOf(two)) return false
  // `1` may be the heading of a column, beside `2` and `3`, but not beside a text
  if (!beside.some((cell) => cell.kind === 'text' && (one.kind === 'text' || wordsOf(cell.text) >= 3))) return false
  const [before, after] = [one, two].map(({ text }) => (text.match(/\d+/g) ?? []).map(Number)) as [number[], number[]]
  const at = after.findIndex((number, i) => number !== before[i])
  return at < 0 ? two.text > one.text : after[at]! > (before[at] ?? 0)
}

/** Rows above a table as lines of text. */
const linesOf = (rows: Row[]) => rows.map((row) => plainLine(ifHidden(row.cells.map(({ text }) => text).join(' | '), row.hidden)))

/** Whether a row says what the cells below it are: most of them are of another kind, or all of them look different. */
function isOver(row: Row, below: Row[]): boolean {
  const columns = row.cells.map((cell) => ({ cell, under: cellsIn(below, cell.column) })).filter(({ under }) => under.length > 0)
  const others = columns.filter(({ cell, under }) => mostOf(under, ({ kind }) => kind !== cell.kind))
  return columns.length > 1 && (others.length * 2 >= columns.length || columns.every(({ cell, under }) => cell.style !== undefined && cell.style !== under[0]!.style))
}

/**
 * The row with the headings: the first one with several cells, unless that one belongs to a title. Then a row below it is at least twice as full
 * as all before it, and has words or years over values.
 */
function headingRow(block: Row[], first: number): number {
  let most = block[first]!.cells.length
  for (let at = first + 1; at < Math.min(first + MAX_TITLE_ROWS, block.length - 1); at++) {
    const row = block[at]!
    if (row.cells.length >= Math.max(3, most * 2) && !row.cells.some(isAmount) && isOver(row, block.slice(at + 1, at + 1 + COMPARED_ROWS))) return at
    most = Math.max(most, row.cells.length)
  }
  return first
}

/** Whether a row above the headings groups them: it leaves the first column free, and each of its cells stands over one of the others. */
function isGroupsOf(row: Row | undefined, headings: Row, merged: Area[], isTitle: boolean): row is Row {
  if (!row || row.cells[0]!.column <= headings.cells[0]!.column || row.cells.some(isAmount)) return false
  const isWide = ({ column }: Cell) => merged.some((m) => m.fromRow === row.number && m.fromColumn === column && m.toColumn > column && headings.cells.some((cell) => cell.column > column && cell.column <= m.toColumn))
  return row.cells.every((cell) => textAt(headings, cell.column) !== '' && (isTitle || isWide(cell)))
}

/** Rows without an empty one between them: the lines above the table, the table's heading, and its rows. */
export interface Block {
  all: Row[]
  lines: string[]
  heading: Heading | null
  rows: Row[]
}

/** `behind`: the rows after the block, as far as they are compared with it. */
function readBlock(block: Row[], merged: Area[], before: Before | null, behind: Row[]): Omit<Block, 'all'> {
  if (block.length === 1 && block[0]!.cells.length === 1) return { lines: linesOf(block), heading: null, rows: [] }
  const columns = columnsOf(block)
  const next = before ? goesOnWithTable(block, before) : -1
  if (before && next >= 0) return { lines: linesOf(block.slice(0, next)), heading: withColumns(before.heading, block), rows: block.slice(next) }
  const first = block.findIndex((row) => row.cells.length > 1)
  if (first < 0) return { lines: [], heading: { columns, texts: columns.map(columnLetter), rows: [] }, rows: block }
  if (hasNoHeading([...block.slice(first, first + COMPARED_ROWS), ...behind])) {
    const own = columnsOf(block.slice(first))
    return { lines: linesOf(block.slice(0, first)), heading: { columns: own, texts: own.map(columnLetter), rows: [] }, rows: block.slice(first) }
  }

  // a row alone with an amount in it names nothing
  if (first === block.length - 1 && block[first]!.cells.some(isAmount)) {
    return { lines: linesOf(block.slice(0, first)), heading: { columns: columnsOf([block[first]!]), texts: block[first]!.cells.map(({ column }) => columnLetter(column)), rows: [] }, rows: [block[first]!] }
  }

  const at = headingRow(block, first)
  const headings = [block[at]!]
  while (headings.length < MAX_HEADING_ROWS && isGroupsOf(block[at - headings.length], headings[0]!, merged, at > first)) headings.unshift(block[at - headings.length]!)
  const start = at + 1 - headings.length
  while (headings.length < MAX_HEADING_ROWS) {
    const next = block[start + headings.length]
    if (!goesOnWithHeading(next, headings.at(-1)!, merged)) break
    headings.push(next)
  }
  const over = merged.filter((m) => headings.some((row) => m.fromRow <= row.number && row.number <= m.toRow))
  const table = block.slice(start)
  const covered = over.flatMap((m) => (textAt(headings.find((row) => row.number === m.fromRow), m.fromColumn) ? Array.from({ length: m.toColumn - m.fromColumn + 1 }, (_, i) => m.fromColumn + i) : []))
  const own = [...new Set([...columnsOf(table), ...covered])].sort((a, b) => a - b)
  const texts = own.map((column) => {
    const parts = headings.map((row) => headingAt(row, column, over, block)).filter((text, i, all) => text !== '' && text !== all[i - 1])
    return parts.join(' / ') || `(column ${columnLetter(column)})`
  })
  return { lines: linesOf(block.slice(0, start)), heading: { columns: own, texts, rows: headings }, rows: table.slice(headings.length) }
}

/** The rows of a sheet as its tables and the lines of text above them. */
export function readBlocks({ rows, merged }: Pick<Sheet, 'rows' | 'merged'>): Block[] {
  let before: Before | null = null
  let read = 0
  return blocksOf(rows, merged).map((all) => {
    read += all.length
    // a first row alone, with an empty one behind it, is compared with the rows after that
    const behind = all.length > 2 ? [] : rows.slice(read, read + COMPARED_ROWS).filter((row) => row.cells.length > 1)
    const block = { all, ...readBlock(all, merged, before, behind) }
    if (block.heading) before = { heading: block.heading, rows: [...(block.heading.rows === before?.heading.rows ? before.rows : []), ...block.rows].slice(-COMPARED_ROWS) }
    return block
  })
}

/** Writes the text of the file until it is full. */
export class Writer {
  readonly parts: string[] = []
  #left: number
  /** Where writing stopped. */
  full = false

  constructor(maxChars: number) {
    this.#left = maxChars - ENDING_ROOM
  }

  /** Whether there is room for a line; none is written after the first that has none. */
  #fits(text: string): boolean {
    this.full ||= text.length + 2 > this.#left
    if (!this.full) this.#left -= text.length + 2
    return !this.full
  }

  add(text: string): boolean {
    if (!this.#fits(text)) return false
    this.parts.push(text)
    return true
  }

  /** A heading with a list under it, as far as there is room; whether all of it is written. */
  list(heading: string, items: string[]): boolean {
    if (items.length === 0) return true
    const lines = [`${heading}\n`]
    if (!this.#fits(lines[0]!)) return false
    for (const item of items) if (this.#fits(item)) lines.push(`- ${item}`)
    // a heading without anything under it says nothing
    if (lines.length > 1) this.parts.push(lines.join('\n'))
    return !this.full
  }

  /** A table, as far as there is room; the first row that is missing, if one is, and null when nothing is. */
  table(heading: Heading, rows: Row[], isHiddenColumn: Sheet['isHiddenColumn']): Row | null {
    const first = heading.rows.some((row) => row.hidden) ? 'Row (the headings are hidden)' : 'Row'
    const lines = [tableLine([first, ...heading.texts.map((text, i) => inTable(ifHidden(text, isHiddenColumn(heading.columns[i]!))))]), tableLine(['---', ...heading.texts.map(() => '---')])]
    if (!this.#fits(lines.join('\n'))) return null
    let missing: Row | null = null
    for (const row of rows) {
      const texts = new Map(row.cells.map((cell) => [cell.column, cell.text]))
      const line = tableLine([ifHidden(String(row.number), row.hidden), ...heading.columns.map((column) => inTable(texts.get(column) ?? ''))])
      if (!this.#fits(line)) {
        missing = row
        break
      }
      lines.push(line)
    }
    this.parts.push(lines.join('\n'))
    return missing
  }
}

/** `Note on C7 (Days): …`, with the heading over the cell, since the table does not name its columns by letter. */
function remarkLine({ row, column, text, replies, resolved }: Remark, heading: Heading | null): string {
  const over = heading?.texts[heading.columns.indexOf(column)]
  const about = over && !heading!.rows.some((r) => r.number === row) && over !== columnLetter(column) ? ` (${over})` : ''
  return `Note on ${cellKey(row - 1, column)}${about}: ${[text, ...replies.map((reply) => `[Reply: ${reply}]`), ...(resolved ? ['(resolved)'] : [])].join(' ')}`
}

/** Writes the tables of a sheet, and says at which row it stopped if the text is full. */
export function writeTables(sheet: Pick<Sheet, 'remarks' | 'isHiddenColumn'>, blocks: Block[], out: Writer): number | null {
  let over: Heading | null = null
  let remarks = sheet.remarks
  const writeRemarks = (upTo: number) => {
    for (const remark of remarks.filter((r) => r.row <= upTo)) out.add(remarkLine(remark, over))
    remarks = remarks.filter((r) => r.row > upTo)
  }
  for (const { all, lines, heading, rows } of blocks) {
    writeRemarks(all[0]!.number - 1)
    if (lines.length > 0 && !out.add(lines.join('\n\n'))) return all[0]!.number
    if (heading) {
      const missing = out.table(heading, rows, sheet.isHiddenColumn)
      if (out.full) return (missing ?? all[lines.length]!).number
      over = heading
    }
    writeRemarks(all.at(-1)!.number)
  }
  writeRemarks(Infinity)
  return null
}
