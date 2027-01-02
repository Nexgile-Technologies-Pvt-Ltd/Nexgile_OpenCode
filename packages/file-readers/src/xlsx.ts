/**
 * Excel files (`.xlsx`) to Markdown (DRD-3), so that each value stands under its own heading (`table-text.ts`):
 *
 * - A sheet is `## <its name>` and its cells as tables. A sheet without any says that it is empty.
 * - A hidden sheet follows the visible ones as `## Hidden sheet: <its name>`. The notes `hidden_sheets` and
 *   `hidden_cells` name what is hidden.
 * - The note `comments` counts the notes and comments, not their replies.
 * - Each sheet's formulas and rules for what may be entered follow its tables, and the workbook's named ranges come last
 *   (`xlsx-rules.ts`). The note `formulas_left_out` names the sheets where some are missing.
 *
 * - The status in the file's properties stands before the sheets (`Document status: Draft`, REG-3).
 * - What is drawn on a sheet follows as `### Drawn on this sheet` (`xlsx-drawings.ts`).
 *
 * At most `MAX_FILLED_CELLS` are read, and as many rows as the text has room for: the text then ends with the row where
 * reading stopped, and the note `cells_left_out` names each sheet that is not whole.
 */
import { columnLetter } from '@nexgile/sheet-cells'
import { type FileBytes } from './bytes.ts'
import { READING_PLACES_MAX, type ReadingNote, type ReadingNoteCode } from './notes.ts'
import { columnsOf, ENDING_ROOM, readBlocks, Writer, writeTables, type Block } from './table-text.ts'
import { statusLine } from './office-package.ts'
import { Pictures, type Converted } from './pictures.ts'
import { readDrawings } from './xlsx-drawings.ts'
import { MAX_FORMULA_LINES } from './xlsx-formulas.ts'
import { WorkbookRules } from './xlsx-rules.ts'
import { readWorkbook, type Sheet, type Workbook } from './xlsx-sheets.ts'

/** Writes a sheet, and says at which row it stopped if the text is full. */
function writeSheet(sheet: Sheet, blocks: Block[], isDrawnOn: boolean, out: Writer): number | null {
  if (sheet.rows.length === 0 && sheet.stopped) return null
  if (!out.add(sheet.hidden ? `## Hidden sheet: ${sheet.name}\n\nThis sheet is hidden in Excel and may be out of date.` : `## ${sheet.name}`)) return sheet.rows[0]?.number ?? null
  if (sheet.rows.length === 0 && sheet.formulas.all.length === 0 && !isDrawnOn) out.add('This sheet is empty.')
  return writeTables(sheet, blocks, out)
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

const note = (code: ReadingNoteCode, places: string[], count = places.length): ReadingNote[] => (count > 0 ? [{ code, count, places: places.slice(0, READING_PLACES_MAX) }] : [])

/** The notes on what a person does not see, or not in a table, at a first look. */
function notesOn(sheets: Sheet[], charts: Workbook['chartSheets']): ReadingNote[] {
  return [
    ...note('hidden_sheets', [...sheets, ...charts].filter((sheet) => sheet.hidden).map((sheet) => sheet.name)),
    ...note('hidden_cells', sheets.flatMap((sheet) => hiddenCells(sheet) ?? [])),
    ...note('comments', [], sheets.reduce((n, sheet) => n + sheet.remarks.length, 0)),
  ]
}

export function convertXlsx(bytes: FileBytes, limits: { maxChars: number; maxCells?: number }): Converted {
  const workbook = readWorkbook(bytes, limits.maxCells, { unseen: true })
  const { sheets } = workbook
  if (sheets.length === 0) throw new Error('the workbook has no sheets')
  const out = new Writer(limits.maxChars)
  const blocks = new Map(sheets.map((sheet) => [sheet, readBlocks(sheet)]))
  const rules = new WorkbookRules(workbook, blocks)
  const pictures = new Pictures()
  const drawn = readDrawings(bytes, [...sheets, ...workbook.chartSheets], pictures, (name) => workbook.cellsOf.get(name))
  /** The sheets, and the named ranges, of which not every formula is there. */
  const unsaid: string[] = []
  const cut: Array<{ sheet: Sheet; row: number; cells: number }> = []
  for (const line of statusLine(bytes)) out.add(line)
  for (const sheet of sheets) {
    const drawing = drawn.get(sheet.path)
    const full = writeSheet(sheet, blocks.get(sheet)!, drawing !== undefined, out)
    if (drawing !== undefined) out.add(`### Drawn on this sheet\n\n${drawing}`)
    const isWhole = [out.list('### Formulas on this sheet', rules.formulasOf(sheet)), out.list('### What can be entered on this sheet', rules.entryRulesOf(sheet))]
    if (sheet.formulas.leftOut || isWhole.includes(false)) unsaid.push(`Sheet "${sheet.name}"`)
    const unwritten = full === null ? 0 : sheet.rows.filter((row) => row.number >= full).reduce((n, row) => n + row.cells.length, 0)
    const cells = unwritten + (sheet.stopped?.cells ?? 0)
    if (cells > 0) cut.push({ sheet, row: full ?? sheet.stopped!.row, cells })
  }
  for (const { name, path, hidden } of workbook.chartSheets) {
    const drawing = drawn.get(path)
    if (drawing !== undefined) out.add(`## ${hidden ? 'Hidden sheet: ' : ''}${name}\n\n${drawing}`)
  }
  if (!out.list('## Named ranges', rules.names()) || workbook.names.length > MAX_FORMULA_LINES) unsaid.push('Named ranges')
  // without a word, a formula, a remark or a drawing of its own, or with nothing but lists that everybody can open in their cells
  const lists = new Set(rules.onlyLists())
  const seenAnyway = sheets.filter((sheet) => sheet.hidden && sheet.remarks.length === 0 && !drawn.has(sheet.path) && ((sheet.rows.length + sheet.formulas.all.length === 0 && sheet.stopped === null) || lists.has(sheet))).map(({ name }) => name)
  const more = seenAnyway.length > 0 ? { seenAnyway } : {}
  const holds = { sheets: sheets.length, rows: sheets.reduce((n, sheet) => n + sheet.rows.length, 0), formulas: sheets.reduce((n, sheet) => n + sheet.formulas.all.length, 0) }
  const notes = [...note('formulas_left_out', unsaid), ...notesOn(sheets, workbook.chartSheets)]
  const { pictures: found, ...placed } = pictures.place(out.parts.join('\n\n'))
  if (cut.length === 0) return { markdown: placed.markdown, notes: [...notes, ...placed.notes], pictures: found, holds, ...more }

  const [first, ...others] = cut as [(typeof cut)[number], ...typeof cut]
  const place = ({ sheet, row, cells }: (typeof cut)[number]) => `Sheet "${sheet.name}" from row ${row} (${cells} ${cells === 1 ? 'cell' : 'cells'})`
  const names = others.map(({ sheet }) => `"${sheet.name}"`).join(', ').slice(0, ENDING_ROOM - 500).replace(/[\ud800-\udbff]$/, '')
  const ending = `Reading stopped at row ${first.row} of the sheet "${first.sheet.name}": the workbook holds more than can be read.${names ? ` Nothing was read of these sheets: ${names}.` : ''}`
  return {
    markdown: `${placed.markdown}\n\n${ending}`,
    notes: [{ code: 'cells_left_out', count: cut.length, places: cut.map(place) }, ...notes, ...placed.notes],
    pictures: found,
    holds,
    ...more,
  }
}
