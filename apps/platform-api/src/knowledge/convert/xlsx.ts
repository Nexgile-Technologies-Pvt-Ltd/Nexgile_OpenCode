/**
 * Excel files (`.xlsx`) to Markdown (DRD-3), so that each value stands under its own heading:
 *
 * - A sheet is `## <its name>` and its cells as tables; cells after an empty row are a table of their own. A sheet
 *   without any says that it is empty.
 * - The heading row of a table is its first row with two filled cells or more; what stands above it is text. Without
 *   such a row the headings are the column letters. A heading merged over several columns stands over each of them,
 *   together with the heading below it: `2026 / Q1`.
 * - The first column, `Row`, has the number of the sheet's row. A column without any value is left out, a value in a
 *   column without a heading stands under `(column C)`.
 * - Cells after an empty row that go on with the table above (numbers in their first row, no columns of their own) have
 *   its headings.
 *
 * - A hidden sheet follows the visible ones as `## Hidden sheet: <its name>`, and hidden rows and columns are marked
 *   `(hidden)`. The notes `hidden_sheets` and `hidden_cells` name them.
 * - Notes and comments follow the table of their cell, without names: `Note on C7 (Days): 5 since May [Reply: Agreed]
 *   (resolved)`. The note `comments` counts them, not their replies.
 *
 * At most `MAX_FILLED_CELLS` are read, and as many rows as the text has room for: the text then ends with the row where
 * reading stopped, and the note `cells_left_out` names each sheet that is not whole.
 */
import { cellKey, columnLetter } from '@nexgile/shared/artifact-types/sheet'
import { KNOWLEDGE_READING_PLACES_MAX, type KnowledgeReadingNote, type KnowledgeReadingNoteCode } from '@nexgile/platform-client/schemas/specs-knowledge'
import { readSheets, type Cell, type Merged, type Remark, type Row, type Sheet } from './xlsx-sheets.ts'

/** Rows that can be the heading together, when headings are merged over several columns. */
const MAX_HEADING_ROWS = 3
/** Characters kept free for the sentence at the end of a text that was cut. */
const ENDING_ROOM = 5_000

/** A table's columns, with their headings. */
interface Heading {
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

const textAt = (row: Row | undefined, column: number) => row?.cells.find((cell) => cell.column === column)?.text ?? ''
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

const columnsOf = (rows: Row[]) => [...new Set(rows.flatMap((row) => row.cells.map((cell) => cell.column)))].sort((a, b) => a - b)

/** What stands over a column in one row: its own cell, or the merged one that covers it. */
function headingAt(row: Row, column: number, merged: Merged[], rows: Row[]): string {
  const area = merged.find((m) => m.fromRow <= row.number && row.number <= m.toRow && m.fromColumn <= column && column <= m.toColumn)
  return area ? textAt(rows.find((r) => r.number === area.fromRow), area.fromColumn) : textAt(row, column)
}

/** A number that is a value; a year may as well be a heading. */
const isAmount = ({ kind, text }: Cell) => kind === 'number' && !/^(19|20)\d\d$/.test(text)

/**
 * Whether the row under a heading row belongs to the heading: something in it stands under a heading merged over several
 * columns, nothing under a heading of one column, and it holds words or years.
 */
function goesOnWithHeading(row: Row | undefined, above: Row, merged: Merged[]): row is Row {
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

/** A block of rows: the lines above its table, the table's heading, and its rows. */
function readBlock(block: Row[], merged: Merged[], before: Before | null): { lines: string[]; heading: Heading | null; rows: Row[] } {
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

/** Writes the text of the workbook until it is full. */
class Writer {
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

/** Writes a sheet, and says at which row it stopped if the text is full. */
function writeSheet(sheet: Sheet, out: Writer): number | null {
  if (sheet.rows.length === 0 && sheet.stopped) return null
  if (!out.add(sheet.hidden ? `## Hidden sheet: ${sheet.name}\n\nThis sheet is hidden in Excel and may be out of date.` : `## ${sheet.name}`)) return sheet.rows[0]?.number ?? null
  if (sheet.rows.length === 0) out.add('This sheet is empty.')
  let before: Before | null = null
  let remarks = sheet.remarks
  const writeRemarks = (upTo: number) => {
    for (const remark of remarks.filter((r) => r.row <= upTo)) out.add(remarkLine(remark, before?.heading ?? null))
    remarks = remarks.filter((r) => r.row > upTo)
  }
  for (const block of blocksOf(sheet.rows)) {
    writeRemarks(block[0]!.number - 1)
    const { lines, heading, rows } = readBlock(block, sheet.merged, before)
    if (lines.length > 0 && !out.add(lines.join('\n\n'))) return block[0]!.number
    if (heading) {
      const missing = out.table(heading, rows, sheet.isHiddenColumn)
      if (out.full) return (missing ?? block[lines.length]!).number
      before = { heading, last: block.at(-1)! }
    }
    writeRemarks(block.at(-1)!.number)
  }
  writeRemarks(Infinity)
  return null
}

/** `5-9, 12` */
function rangesOf(numbers: number[], name: (n: number) => string): string {
  const ranges: Array<[number, number]> = []
  for (const n of numbers) {
    const last = ranges.at(-1)
    if (last?.[1] === n - 1) last[1] = n
    else ranges.push([n, n])
  }
  return ranges.map(([from, to]) => (from === to ? name(from) : `${name(from)}-${name(to)}`)).join(', ')
}

/** The hidden rows and columns of a sheet that hold something; null when there are none. */
function hiddenCells(sheet: Sheet): string | null {
  const rows = sheet.rows.filter((row) => row.hidden).map((row) => row.number)
  const columns = columnsOf(sheet.rows).filter(sheet.isHiddenColumn)
  const listed = (what: string, numbers: number[], name: (n: number) => string) => (numbers.length > 0 ? [`${what}${numbers.length > 1 ? 's' : ''} ${rangesOf(numbers, name)}`] : [])
  const parts = [...listed('row', rows, String), ...listed('column', columns, columnLetter)]
  return parts.length > 0 ? `Sheet "${sheet.name}": ${parts.join('; ')}` : null
}

/** The notes on what a person does not see, or not in a table, at a first look. */
function notesOn(sheets: Sheet[]): KnowledgeReadingNote[] {
  const note = (code: KnowledgeReadingNoteCode, places: string[], count = places.length) => (count > 0 ? [{ code, count, places: places.slice(0, KNOWLEDGE_READING_PLACES_MAX) }] : [])
  return [
    ...note('hidden_sheets', sheets.filter((sheet) => sheet.hidden).map((sheet) => sheet.name)),
    ...note('hidden_cells', sheets.flatMap((sheet) => hiddenCells(sheet) ?? [])),
    ...note('comments', [], sheets.reduce((n, sheet) => n + sheet.remarks.length, 0)),
  ]
}

export function convertXlsx(bytes: Uint8Array, limits: { maxChars: number; maxCells?: number }): { markdown: string; notes: KnowledgeReadingNote[] } {
  const sheets = readSheets(bytes, limits.maxCells)
  if (sheets.length === 0) throw new Error('the workbook has no sheets')
  const out = new Writer(limits.maxChars)
  const cut: Array<{ sheet: Sheet; row: number; cells: number }> = []
  for (const sheet of sheets) {
    const full = writeSheet(sheet, out)
    const unwritten = full === null ? 0 : sheet.rows.filter((row) => row.number >= full).reduce((n, row) => n + row.cells.length, 0)
    const cells = unwritten + (sheet.stopped?.cells ?? 0)
    if (cells > 0) cut.push({ sheet, row: full ?? sheet.stopped!.row, cells })
  }
  const notes = notesOn(sheets)
  if (cut.length === 0) return { markdown: out.parts.join('\n\n'), notes }

  const [first, ...others] = cut as [(typeof cut)[number], ...typeof cut]
  const place = ({ sheet, row, cells }: (typeof cut)[number]) => `Sheet "${sheet.name}" from row ${row} (${cells} ${cells === 1 ? 'cell' : 'cells'})`
  const names = others.map(({ sheet }) => `"${sheet.name}"`).join(', ').slice(0, ENDING_ROOM - 500)
  const ending = `Reading stopped at row ${first.row} of the sheet "${first.sheet.name}": the workbook holds more than can be read.${names ? ` Nothing was read of these sheets: ${names}.` : ''}`
  return {
    markdown: [...out.parts, ending].join('\n\n'),
    notes: [{ code: 'cells_left_out', count: cut.length, places: cut.map(place) }, ...notes],
  }
}
