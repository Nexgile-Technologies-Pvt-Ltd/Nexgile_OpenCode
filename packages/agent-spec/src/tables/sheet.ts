/** Rows of cells as text with tabs, the way every spreadsheet puts them on the clipboard and takes them from there. */

/** More than a rule can hold, and still little enough to read while a person waits. */
export const MOST_SHEET_CELLS = 100_000

/** The rows of a copied range. A cell with a tab, a line break or a quotation mark in it stands in quotation marks. */
export function readSheet(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let at = 0
  const plain = text.replace(/^\ufeff/, '').replaceAll('\r\n', '\n').replaceAll('\r', '\n')
  while (at <= plain.length && rows.length < MOST_SHEET_CELLS) {
    let cell = ''
    const closing = plain[at] === '"' ? endOfQuoted(plain, at) : -1
    // a mark without an end was meant as a mark
    if (closing > 0) {
      cell = plain.slice(at + 1, closing).replaceAll('""', '"')
      at = closing + 1
    } else {
      const start = at
      while (at < plain.length && plain[at] !== '\t' && plain[at] !== '\n') at++
      cell = plain.slice(start, at)
    }
    row.push(cell)
    if (plain[at] !== '\t') {
      rows.push(row)
      row = []
    }
    at++
  }
  // a spreadsheet ends the last row too
  if (rows.length > 1 && rows.at(-1)!.every((cell) => cell === '')) rows.pop()
  return rows
}

/** The mark that ends the cell: behind it stands a tab, a line break or nothing. -1 when there is none. */
function endOfQuoted(text: string, start: number): number {
  for (let at = text.indexOf('"', start + 1); at >= 0; at = text.indexOf('"', at + 1)) {
    if (text[at + 1] === '"') at++
    else return at + 1 === text.length || text[at + 1] === '\t' || text[at + 1] === '\n' ? at : -1
  }
  return -1
}

/**
 * A cell that begins like a formula gets an apostrophe before it. A spreadsheet then shows the text and does not work it out: a table
 * that somebody sent could otherwise read other cells or call an address.
 */
const isFormula = (cell: string): boolean => /^\s*(?:[=@]|[+-](?![\d.]))/.test(cell) && cell.length > 1

export const writeSheet = (rows: ReadonlyArray<readonly string[]>): string =>
  rows.map((row) => row.map((cell) => {
    const safe = isFormula(cell) ? `'${cell}` : cell
    return /[\t\n\r"]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe
  }).join('\t')).join('\n')
