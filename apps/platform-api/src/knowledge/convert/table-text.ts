/**
 * The text of a table file, a sheet of a workbook (`xlsx.ts`) or a CSV file (`csv.ts`), as Markdown (DRD-3):
 *
 * - Cells after an empty row are a table of their own. The heading row of a table is its first row with two filled cells
 *   or more; what stands above it is text. Without such a row the headings are the column letters. A heading merged over
 *   several columns stands over each of them, together with the heading below it: `2026 / Q1`.
 * - The first column, `Row`, has the number of the row. A column without any value is left out, a value in a column
 *   without a heading stands under `(column C)`.
 * - Cells after an empty row that go on with the table above (numbers in their first row, no columns of their own) have
 *   its headings.
 * - Hidden rows and columns are marked `(hidden)`.
 * - Notes and comments follow the table of their cell, without names: `Note on C7 (Days): 5 since May [Reply: Agreed]
 *   (resolved)`.
 */
import { cellKey, columnLetter } from '@nexgile/shared/artifact-types/sheet'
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
  last: Row
}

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

/** The runs of rows without an empty one between them. */
function blocksOf(rows: Row[]): Row[][] {
  const blocks: Row[][] = []
  for (const row of rows) {
    const last = blocks.at(-1)
    if (last?.at(-1)?.number === row.number - 1) last.push(row)
    else blocks.push([row])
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

/** Whether a block goes on with the table above: in the same columns, with a number in its first row and nothing of another kind than the row before. */
function goesOnWithTable(block: Row[], { heading, last }: Before): boolean {
  const first = block[0]!.cells
  return (
    first.some(isAmount) &&
    first.every((cell) => last.cells.every((above) => above.column !== cell.column || above.kind === cell.kind)) &&
    columnsOf(block).every((column) => heading.columns.includes(column))
  )
}

/** Rows of one cell as lines of text. */
const linesOf = (rows: Row[]) => rows.map((row) => plainLine(ifHidden(row.cells[0]!.text, row.hidden)))

/** Rows without an empty one between them: the lines above the table, the table's heading, and its rows. */
export interface Block {
  all: Row[]
  lines: string[]
  heading: Heading | null
  rows: Row[]
}

function readBlock(block: Row[], merged: Area[], before: Before | null): Omit<Block, 'all'> {
  if (block.length === 1 && block[0]!.cells.length === 1) return { lines: linesOf(block), heading: null, rows: [] }
  const columns = columnsOf(block)
  if (before && goesOnWithTable(block, before)) return { lines: [], heading: before.heading, rows: block }
  const first = block.findIndex((row) => row.cells.length > 1)
  if (first < 0) return { lines: [], heading: { columns, texts: columns.map(columnLetter), rows: [] }, rows: block }

  const headings = [block[first]!]
  while (headings.length < MAX_HEADING_ROWS) {
    const next = block[first + headings.length]
    if (!goesOnWithHeading(next, headings.at(-1)!, merged)) break
    headings.push(next)
  }
  const over = merged.filter((m) => headings.some((row) => m.fromRow <= row.number && row.number <= m.toRow))
  const table = block.slice(first)
  const covered = over.flatMap((m) => (textAt(headings.find((row) => row.number === m.fromRow), m.fromColumn) ? Array.from({ length: m.toColumn - m.fromColumn + 1 }, (_, i) => m.fromColumn + i) : []))
  const own = [...new Set([...columnsOf(table), ...covered])].sort((a, b) => a - b)
  const texts = own.map((column) => {
    const parts = headings.map((row) => headingAt(row, column, over, block)).filter((text, i, all) => text !== '' && text !== all[i - 1])
    return parts.join(' / ') || `(column ${columnLetter(column)})`
  })
  return { lines: linesOf(block.slice(0, first)), heading: { columns: own, texts, rows: headings }, rows: table.slice(headings.length) }
}

/** The rows of a sheet as its tables and the lines of text above them. */
export function readBlocks({ rows, merged }: Pick<Sheet, 'rows' | 'merged'>): Block[] {
  let before: Before | null = null
  return blocksOf(rows).map((all) => {
    const block = { all, ...readBlock(all, merged, before) }
    if (block.heading) before = { heading: block.heading, last: all.at(-1)! }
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
