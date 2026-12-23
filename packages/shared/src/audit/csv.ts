/**
 * One CSV cell of an audit export, shared by the desktop export (`export.ts`) and the cloud export (PLT-10). Browser
 * and server safe (no imports), as `@nexgile/shared/audit/csv`.
 */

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
  const safe = /^(?:[\t\r\n]|\s*[=+\-@＝＋－＠])/.test(text) ? `'${text}` : text
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}
