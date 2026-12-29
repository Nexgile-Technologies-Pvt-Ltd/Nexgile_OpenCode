/**
 * One CSV cell of an audit export, shared by the desktop export (`export.ts`) and the cloud export (PLT-10). Browser
 * and server safe (no imports), as `@nexgile/shared/audit/csv`.
 */

/** Starts a formula in a spreadsheet: also the full-width forms, and after spaces. */
const FORMULA = /^(?:[\t\r\n]|\s*[=+\-@＝＋－＠])/
const PLAIN_NUMBER = /^[+-]?(?:\d[\d.,]*|\.\d+)(?:e[+-]?\d+)?\s*%?$/i

/**
 * A text of a table that people take into a spreadsheet, with a leading `'` when the spreadsheet would run it as a
 * formula. Numbers ("-12.5", "+3 %") stay numbers, unlike in `csvCell`, whose columns hold names and ids.
 */
export function spreadsheetText(value: string): string {
  return FORMULA.test(value) && !PLAIN_NUMBER.test(value) ? `'${value}` : value
}

/**
 * `null` and `undefined` give an empty cell; anything else becomes text (objects as JSON). A cell starting with `=`,
 * `+`, `-`, `@` (also in their full-width forms, which some versions of Excel read as the same, and after spaces), or
 * with a tab or a line break gets a leading `'` so a spreadsheet does not run it as a formula (CSV injection), and a
 * cell with a quote, comma or line break is quoted with its quotes doubled.
 */
export function csvCell(value: unknown): string {
  return written(value, /[",\n\r]/)
}

function written(value: unknown, quoted: RegExp): string {
  if (value === undefined || value === null) return ''
  const text = typeof value === 'string' ? value : JSON.stringify(value)
  // Neutralize spreadsheet formulas (CSV injection) and quote when needed
  const safe = FORMULA.test(text) ? `'${text}` : text
  return quoted.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

/**
 * What stands between two cells of a file that people open in a spreadsheet. Excel takes the character that the computer's
 * region has for lists: a semicolon wherever a number is written 1,5, and in Switzerland, where it is written 1.5
 * (`semicolon_point`). There it puts a line with commas into one single cell.
 */
export type CsvSeparator = 'comma' | 'semicolon' | 'semicolon_point'

/** A whole table for a spreadsheet: a byte order mark, so that Excel reads UTF-8, and each line with CRLF at its end. */
export function csvFile(rows: readonly (readonly unknown[])[], separator: CsvSeparator = 'comma'): string {
  const [between, quoted] = separator === 'comma' ? [',', /[",\n\r]/] as const : [';', /[";,\n\r]/] as const
  return `\uFEFF${rows.map(cells => `${cells.map(cell => written(cell, quoted)).join(between)}\r\n`).join('')}`
}

/** A number of such a table as the spreadsheet reads it: where people write 4,5 Excel takes `4.5` for the 4th of May. */
export const csvNumber = (value: number, separator: CsvSeparator = 'comma'): string => (separator === 'semicolon' ? String(value).replace('.', ',') : String(value))
