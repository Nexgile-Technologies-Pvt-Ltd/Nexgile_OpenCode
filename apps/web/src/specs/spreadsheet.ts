/**
 * How a table is saved for the spreadsheet of this person. Excel takes the character between two cells from the region of the
 * computer: a semicolon wherever a number is written 1,5, and a comma elsewhere. A file with commas opens in a German or French
 * Excel in one single column. A page cannot read the region, so the language of the browser says which one it is.
 */
import type { SpreadsheetSeparator } from '@nexgile/platform-client'
import { csvFile, csvNumber, separatorOf } from '@nexgile/shared/audit/csv'

/** A language that the browser does not know is read as English. */
export function spreadsheetSeparator(language: string = navigator.language): SpreadsheetSeparator {
  return separatorOf(language)
}

/** What a request for such a table adds to its address: nothing where the usual comma is right. */
export function spreadsheetQuery(language?: string): { separator?: SpreadsheetSeparator } {
  const separator = spreadsheetSeparator(language)
  return separator === 'comma' ? {} : { separator }
}

/** A small table that the app brings along to be filled in, as the spreadsheet of this person opens it. No cell of it has a comma or a quote. */
export function spreadsheetOf(table: string, language?: string): string {
  const separator = spreadsheetSeparator(language)
  if (separator === 'comma') return table
  const cellOf = (cell: string) => (/^\d+\.\d+$/.test(cell) ? csvNumber(Number(cell), separator) : cell)
  return csvFile(table.trimEnd().split(/\r?\n/).map(line => line.split(',').map(cellOf)), separator)
}
