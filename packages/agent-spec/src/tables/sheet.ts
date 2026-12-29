/** Rows of cells as text with tabs, the way every spreadsheet puts them on the clipboard and takes them from there. */

/** More than a rule can hold, and still little enough to read while a person waits. */
export const MOST_SHEET_CELLS = 100_000

/** The rows of a copied range. A cell with a tab, a line break or a quotation mark in it stands in quotation marks, and the apostrophe of `writeSheet` goes again. */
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
    row.push(cell.startsWith("'") && isFormula(cell.slice(1)) ? cell.slice(1) : cell)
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

const safeCell = (cell: string): string => (isFormula(cell) ? `'${cell}` : cell)

export const writeSheet = (rows: ReadonlyArray<readonly string[]>): string =>
  rows.map((row) => row.map(safeCell).map((cell) => (/[\t\n\r"]/.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell)).join('\t')).join('\n')

/** Excel keeps 15 digits of a number, and what has more stays a text. */
const PLAIN_NUMBER = /^-?(?=(?:\.?\d){1,15}$)(?:0|[1-9]\d*)(?:\.(\d+))?$/
/** HTML makes one of two blanks. The other kind of blank stays, and is a usual one when the cell is read again. */
const escaped = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll('  ', ' &nbsp;')

/**
 * The same as a table of HTML, which a spreadsheet takes before the text with tabs. It says of each cell whether it is a number or a text. Without
 * that, a spreadsheet makes a day of `3/4`, 123 of `00123`, 100000 of `1E5`, and where people write 4,5 also the 4th of May of `4.5`, and none of
 * them comes back. Excel reads the names with `x:` and `mso-`, LibreOffice those that begin with `sd`. `isNumber`: of a column of the rows.
 */
export function writeSheetHtml(rows: ReadonlyArray<readonly string[]>, isNumber: (column: number) => boolean): string {
  const cellOf = (cell: string, column: number): string => {
    const number = isNumber(column) ? PLAIN_NUMBER.exec(cell) : null
    if (!number) return `<td x:str style='mso-number-format:"\\@"' sdnum="1033;0;@">${escaped(safeCell(cell)).replaceAll(/\r\n|\r|\n/g, '<br style="mso-data-placement:same-cell">')}</td>`
    const places = number[1]?.length ?? 0
    // 1,234 could be more than a thousand when it comes back, and 1,2340 cannot
    const behind = '0'.repeat(places === 3 ? 4 : places)
    return `<td x:num="${cell}" style='mso-number-format:"${behind ? `0\\.${behind}` : '0'}"' sdval="${cell}" sdnum="1033;0;${behind ? `0.${behind}` : '0'}">${cell}</td>`
  }
  return `<html xmlns:x="urn:schemas-microsoft-com:office:excel"><head><meta charset="utf-8"></head><body><table>${rows.map((row) => `<tr>${row.map(cellOf).join('')}</tr>`).join('')}</table></body></html>`
}
