/** A table for a spreadsheet, as a file and for the clipboard. A browser lets a page copy only at once, so nothing is loaded for it first. */
import { linesOf, type SheetData, type SheetView, viewOf } from '@nexgile/agent-spec/sheets'
import { cellText, csvOf, type FileSeparator, isFormula } from '@nexgile/ui/figures'
import { headed, type SheetWords } from './words.ts'

/** The lines that somebody sees, for a spreadsheet. */
export const csvOfSheet = (data: SheetData, view: SheetView, separator: FileSeparator): string => csvOf({ columns: data.columns, rows: rowsIn(data, view) }, separator)
/** The same for the clipboard: a spreadsheet puts each cell where it belongs, and calculates nothing out of a text. */
export function cellsOfSheet(data: SheetData, view: SheetView, words: SheetWords): string {
  const clean = (text: string): string => { const line = text.replace(/[\t\r\n]+/g, ' '); return isFormula(line) ? `'${line}` : line }
  return [data.columns.map((column) => clean(headed(column, words))), ...rowsIn(data, view).map((row) => row.map((cell, at) => (cell === null ? '' : clean(cellText(cell, data.columns[at]!, words)))))].map((line) => line.join('\t')).join('\n')
}
function rowsIn(data: SheetData, view: SheetView) {
  const { rows } = linesOf(data)
  return viewOf(data, view).map((line) => rows[line]!)
}

/** A drawing as the address of a picture. A page that takes pictures of `data:` needs nothing else for it. */
export const addressOfPicture = (svg: string): string => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
