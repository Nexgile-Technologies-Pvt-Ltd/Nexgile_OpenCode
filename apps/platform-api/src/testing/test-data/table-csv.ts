/**
 * The rows of a set of test data as they are stored (OLD-8): CSV as RFC 4180 writes it (commas, quotes where they are needed, a line
 * feed, UTF-8), with the names of the columns first. A cell is written as it is, also one that a spreadsheet would take for a formula:
 * programs read these files, and `-5` must stay `-5`.
 *
 * `marks` are the places of every 500th row, so that a page of a large table is read without the rest.
 */
/** Rows between two marks. */
export const MARK_EVERY = 500

const cell = (value: string): string => (/[",\r\n]|^\s|\s$/.test(value) ? `"${value.replaceAll('"', '""')}"` : value)
/** A row of one empty cell would be an empty line, which readers skip. */
const line = (cells: readonly string[]): string => (cells.length === 1 && cells[0] === '' ? '""\n' : `${cells.map(cell).join(',')}\n`)

export interface StoredTable {
  bytes: Uint8Array<ArrayBuffer>
  /** Where the rows 0, 500, 1,000 … start; the last one is the end. */
  marks: number[]
}

export function writeTable(columns: readonly string[], rows: readonly (readonly string[])[]): StoredTable {
  const utf8 = new TextEncoder()
  const parts: Uint8Array[] = [utf8.encode(line(columns))]
  let size = parts[0]!.byteLength
  const marks = [size]
  let text = ''
  const flush = () => {
    const part = utf8.encode(text)
    parts.push(part)
    size += part.byteLength
    text = ''
  }
  for (const [i, row] of rows.entries()) {
    if (i > 0 && i % MARK_EVERY === 0) {
      flush()
      marks.push(size)
    }
    text += line(row)
  }
  if (text !== '') flush()
  if (rows.length > 0) marks.push(size)
  const bytes = new Uint8Array(size)
  let at = 0
  for (const part of parts) {
    bytes.set(part, at)
    at += part.byteLength
  }
  return { bytes, marks }
}

const CELL = /"((?:[^"]|"")*)"|([^,\n]*)/y

/** The rows of a piece of such a file that starts and ends with a row; `count` of them at most. */
export function readTable(text: string, count = Infinity): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let at = 0
  while (at < text.length && rows.length < count) {
    CELL.lastIndex = at
    const [whole, quoted, plain] = CELL.exec(text)!
    row.push(quoted === undefined ? plain! : quoted.replaceAll('""', '"'))
    at += whole.length
    if (text[at] !== ',') {
      rows.push(row)
      row = []
    }
    at += 1
  }
  return rows
}
