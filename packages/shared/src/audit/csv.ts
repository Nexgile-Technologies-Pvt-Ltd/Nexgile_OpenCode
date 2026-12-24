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
  if (value === undefined || value === null) return ''
  const text = typeof value === 'string' ? value : JSON.stringify(value)
  // Neutralize spreadsheet formulas (CSV injection) and quote when needed
  const safe = FORMULA.test(text) ? `'${text}` : text
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}
