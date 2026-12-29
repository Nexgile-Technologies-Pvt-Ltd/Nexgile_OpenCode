/**
 * The rows of a table in a package, `tables/<id>.csv`: CSV in one form only. A comma stands between two cells, a text with a comma, a quotation mark or a
 * line break stands in quotation marks, and an empty cell is a value that is missing. The first line holds the names of the columns.
 *
 * A file of a package has at most 1 MB. A longer table goes on in `tables/<id>.2.csv`, with the same first line.
 */

const cellOf = (value: string | null): string => (value === null ? '' : value === '' || /[",;\t\r\n]|^\s|\s$/.test(value) ? `"${value.replaceAll('"', '""')}"` : value)
export const lineOf = (cells: readonly (string | null)[]): string => {
  const line = cells.map(cellOf).join(',')
  // a line with nothing in it is no row
  return line === '' ? '""' : line
}

/** The texts of the files, each with at most so many bytes. */
export function writeTable(columns: readonly string[], rows: Iterable<readonly (string | null)[]>, mostBytes: number): string[] {
  const head = `${lineOf(columns)}\n`
  const size = new TextEncoder()
  const buffer = new Uint8Array(3)
  const bytesOf = (line: string): number => {
    // most lines have nothing but signs of one byte
    // eslint-disable-next-line no-control-regex
    if (/^[\x00-\x7f]*$/.test(line)) return line.length
    let bytes = 0
    for (const sign of line) bytes += size.encodeInto(sign, buffer).written
    return bytes
  }
  const begin = bytesOf(head)
  const texts: string[] = []
  let lines: string[] = []
  let left = mostBytes - begin
  for (const row of rows) {
    const line = `${lineOf(row)}\n`
    const bytes = bytesOf(line)
    if (bytes > left && lines.length > 0) {
      texts.push(head + lines.join(''))
      lines = []
      left = mostBytes - begin
    }
    lines.push(line)
    left -= bytes
  }
  texts.push(head + lines.join(''))
  return texts
}

export interface TableLine {
  /** The first line of the file is 1. */
  line: number
  /** Null: nothing stands there. */
  cells: Array<string | null>
  /** The last quotation mark was never closed, or something stands behind one. */
  isBroken?: true
}

/** The lines of one file, the first one with the names of the columns. An empty line is none of them. `between` stands between two cells. */
export function* linesOfTable(text: string, between = ','): Generator<TableLine> {
  let at = text.startsWith('\uFEFF') ? 1 : 0
  let line = 1
  while (at < text.length) {
    const from = line
    const cells: Array<string | null> = []
    let isBroken = false
    for (let goesOn = true; goesOn; ) {
      let end: number
      if (text[at] === '"') {
        let close = text.indexOf('"', at + 1)
        while (close >= 0 && text[close + 1] === '"') close = text.indexOf('"', close + 2)
        if (close < 0) {
          yield { line: from, cells, isBroken: true }
          return
        }
        const value = text.slice(at + 1, close)
        for (let sign = value.indexOf('\n'); sign >= 0; sign = value.indexOf('\n', sign + 1)) line++
        cells.push(value.replaceAll('""', '"'))
        end = endOfCell(text, close + 1, between)
        if (text.slice(close + 1, end).replace(/\r$/, '') !== '') isBroken = true
      } else {
        end = endOfCell(text, at, between)
        const plain = text.slice(at, text[end] !== between && text[end - 1] === '\r' ? end - 1 : end)
        cells.push(plain === '' ? null : plain)
      }
      goesOn = text[end] === between
      at = end + 1
    }
    line++
    if (cells.length > 1 || cells[0] !== null) yield { line: from, cells, ...(isBroken && { isBroken }) }
  }
}

function endOfCell(text: string, from: number, between: string): number {
  let end = from
  while (end < text.length && text[end] !== between && text[end] !== '\n') end++
  return end
}
