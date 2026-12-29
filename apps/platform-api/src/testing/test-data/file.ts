/**
 * Reads the CSV files of an upload as tables (OLD-8). The bytes may be in any encoding that `file-readers/encoding.ts` knows, and the
 * separator is found by `file-readers/csv.ts`; a list, which has none, is a table of one column. A row that is shorter than the first one is filled with empty cells, as spreadsheets write
 * them; one that is longer is damaged, and the file is refused with the number of the row: a cell in the wrong column would be
 * treated by the wrong rule.
 */
import { TEST_DATA_LIMITS, type TestDataFailure } from '@nexgile/platform-client/schemas/specs-test-data'
import { csvRows } from '@nexgile/file-readers/csv'
import { decodeText } from '@nexgile/file-readers/encoding'
import { headingsOf, isHeadings, type TableRows } from './columns.ts'

export class UploadFault extends Error {
  override readonly name = 'UploadFault'
  constructor(
    readonly failure: TestDataFailure,
    /** The table by its place among the files, and the row that is damaged. */
    readonly table: number | null = null,
    readonly row: number | null = null,
  ) {
    super(failure)
  }
}

export interface UploadedFile {
  /** What the table is called. */
  name: string
  bytes: Uint8Array
  /** A person said that the first row holds the names of the columns. */
  hasHeadings: boolean
}

const LIST_SAMPLE = 1_000
const LIST_CELL = 200

/** A file of one column has no separator to find: its lines are the cells. Long lines, or commas in them, are the text of a letter. */
function listRows(text: string): Generator<string[]> | null {
  const rows = () => csvRows(`sep=,\n${text}`)!
  let cells = 0
  for (const fields of rows()) {
    if (fields.length > 1 || fields[0]!.length > LIST_CELL) return null
    if (fields[0]!.trim() !== '') cells += 1
    if (cells === LIST_SAMPLE) break
  }
  return cells > 1 ? rows() : null
}

function readFile(file: UploadedFile, table: number, room: number): TableRows {
  let text: string
  try {
    text = decodeText(file.bytes).text.replace(/^\ufeff/, '')
  } catch {
    throw new UploadFault('not_a_table', table)
  }
  const all = text.includes('\0') ? null : (csvRows(text) ?? listRows(text))
  if (!all) throw new UploadFault('not_a_table', table)
  let columns: string[] | null = null
  let width = 0
  let number = 0
  const rows: string[][] = []
  for (const fields of all) {
    number += 1
    // a spreadsheet writes rows that hold nothing but signs, too
    if (fields.every((field) => field.trim() === '')) continue
    if (columns === null) {
      width = fields.length
      if (width > TEST_DATA_LIMITS.columns) throw new UploadFault('too_many_columns', table)
      const named = file.hasHeadings && isHeadings(fields)
      columns = headingsOf(named ? fields : [], width)
      if (named) continue
    }
    while (fields.length > width && fields.at(-1)!.trim() === '') fields.pop()
    if (fields.length > width) throw new UploadFault('damaged_row', table, number)
    while (fields.length < width) fields.push('')
    if (rows.length >= room) throw new UploadFault('too_many_rows', table)
    rows.push(fields)
  }
  if (columns === null || rows.length === 0) throw new UploadFault('no_rows', table)
  return { name: file.name, columns, rows }
}

export function readTables(files: readonly UploadedFile[]): TableRows[] {
  const tables: TableRows[] = []
  let room: number = TEST_DATA_LIMITS.rows
  for (const [i, file] of files.entries()) {
    const table = readFile(file, i, room)
    room -= table.rows.length
    tables.push(table)
  }
  return tables
}
