/**
 * Excel files (`.xlsx`) to Markdown (DRD-3), so that each value stands under its own heading (`table-text.ts`):
 *
 * - A sheet is `## <its name>` and its cells as tables. A sheet without any says that it is empty.
 * - A hidden sheet follows the visible ones as `## Hidden sheet: <its name>`. The notes `hidden_sheets` and
 *   `hidden_cells` name what is hidden.
 * - The note `comments` counts the notes and comments, not their replies.
 *
 * At most `MAX_FILLED_CELLS` are read, and as many rows as the text has room for: the text then ends with the row where
 * reading stopped, and the note `cells_left_out` names each sheet that is not whole.
 */
import { columnLetter } from '@nexgile/shared/artifact-types/sheet'
import { KNOWLEDGE_READING_PLACES_MAX, type KnowledgeReadingNote, type KnowledgeReadingNoteCode } from '@nexgile/platform-client/schemas/specs-knowledge'
import { columnsOf, ENDING_ROOM, Writer, writeTables } from './table-text.ts'
import { readSheets, type Sheet } from './xlsx-sheets.ts'

/** Writes a sheet, and says at which row it stopped if the text is full. */
function writeSheet(sheet: Sheet, out: Writer): number | null {
  if (sheet.rows.length === 0 && sheet.stopped) return null
  if (!out.add(sheet.hidden ? `## Hidden sheet: ${sheet.name}\n\nThis sheet is hidden in Excel and may be out of date.` : `## ${sheet.name}`)) return sheet.rows[0]?.number ?? null
  if (sheet.rows.length === 0) out.add('This sheet is empty.')
  return writeTables(sheet, out)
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
