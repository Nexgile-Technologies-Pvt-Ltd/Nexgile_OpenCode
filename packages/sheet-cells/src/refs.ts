/**
 * Cell references for sheet artifacts (ART-43): column letters, A1 keys and ranges.
 *
 * Pure and browser-safe.
 */

/** The largest sheet a sheet artifact holds (Excel's own limits are far larger). */
export const SHEET_MAX_ROWS = 100_000
export const SHEET_MAX_COLS = 702 // A..ZZ

/** 0 → "A", 25 → "Z", 26 → "AA". */
export function columnLetter(index: number): string {
  let n = index + 1
  let out = ''
  while (n > 0) {
    const rem = (n - 1) % 26
    out = String.fromCharCode(65 + rem) + out
    n = Math.floor((n - 1) / 26)
  }
  return out
}

/** "A" → 0, "AA" → 26; -1 when not letters. */
export function columnIndex(letters: string): number {
  const upper = letters.toUpperCase()
  if (!/^[A-Z]{1,3}$/.test(upper)) return -1
  let n = 0
  for (const ch of upper) n = n * 26 + (ch.charCodeAt(0) - 64)
  return n - 1
}

export interface CellAddress {
  /** 0-based */
  row: number
  /** 0-based */
  col: number
}

/** "B3" → { row: 2, col: 1 }; `$` markers are ignored. Undefined when not an A1 key. */
export function parseCellKey(key: string): CellAddress | undefined {
  const match = /^\$?([A-Za-z]{1,3})\$?(\d{1,6})$/.exec(key.trim())
  if (!match) return undefined
  const col = columnIndex(match[1]!)
  const row = Number(match[2]) - 1
  if (col < 0 || row < 0) return undefined
  return { row, col }
}

/** { row: 2, col: 1 } → "B3". */
export function cellKey(row: number, col: number): string {
  return `${columnLetter(col)}${row + 1}`
}

export interface CellRange {
  start: CellAddress
  end: CellAddress
}

/** A range with start ≤ end on both axes. */
export function normalizeRange(a: CellAddress, b: CellAddress): CellRange {
  return {
    start: { row: Math.min(a.row, b.row), col: Math.min(a.col, b.col) },
    end: { row: Math.max(a.row, b.row), col: Math.max(a.col, b.col) },
  }
}

/** "A1:B3" or "A1" → range. */
export function parseRangeKey(text: string): CellRange | undefined {
  const [left, right] = text.split(':')
  const a = left ? parseCellKey(left) : undefined
  if (!a) return undefined
  if (right === undefined) return { start: a, end: a }
  const b = parseCellKey(right)
  return b ? normalizeRange(a, b) : undefined
}

export function rangeKey(range: CellRange): string {
  const a = cellKey(range.start.row, range.start.col)
  const b = cellKey(range.end.row, range.end.col)
  return a === b ? a : `${a}:${b}`
}

export function rangeContains(range: CellRange, at: CellAddress): boolean {
  return at.row >= range.start.row && at.row <= range.end.row && at.col >= range.start.col && at.col <= range.end.col
}

// ── References in a formula ──────────────────────────────────────────────────

/** A corner of a reference, 0-based; `row` is null in `A:A`, `col` in `1:1`. */
export interface ReferenceCorner {
  row: number | null
  col: number | null
  /** Written with a `$`: it stays when the formula is copied. */
  rowFixed: boolean
  colFixed: boolean
}
export interface FormulaReference {
  /** What stands before the `!`, as written (`Rates`, `'My data'`, `[1]Rates`); empty for the formula's own sheet. */
  sheet: string
  from: ReferenceCorner
  /** The other corner of a range. */
  to: ReferenceCorner | null
}

/** Excel's own size: A..XFD and 1,048,576 rows. */
const EXCEL_MAX_COLS = 16_384
const EXCEL_MAX_ROWS = 1_048_576

const NAME = String.raw`[\p{L}_\\][\p{L}\p{N}_.\\]*`
const AREA = [String.raw`\$?[A-Za-z]{1,3}\$?[1-9]\d{0,6}(?::\$?[A-Za-z]{1,3}\$?[1-9]\d{0,6})?`, String.raw`\$?[A-Za-z]{1,3}:\$?[A-Za-z]{1,3}`, String.raw`\$?[1-9]\d{0,6}:\$?[1-9]\d{0,6}`].join('|')
/** A text, a reference, a sheet's or a column's name, another name or function, a number, or one other character. */
const PIECE = new RegExp(
  [
    `"(?:[^"]|"")*"?`,
    String.raw`(?:(?<sheet>'(?:[^']|'')*'|(?:\[\d+\])?${NAME}(?::${NAME})?)!)?(?<area>${AREA})(?![\p{L}\p{N}_.(\[!])`,
    `'(?:[^']|'')*'?`,
    String.raw`\[(?:[^[\]]|\[[^[\]]*\])*\]`,
    NAME,
    String.raw`\d[\d.]*`,
    String.raw`[^]`,
  ].join('|'),
  'gu',
)

function cornerOf(text: string): ReferenceCorner {
  const [, colFixed, letters, rowFixed, digits] = /^(\$?)([A-Za-z]*)(\$?)(\d*)$/.exec(text)!
  // the `$` of `$1` is the row's
  const onlyRow = letters === ''
  return { row: digits ? Number(digits) - 1 : null, col: onlyRow ? null : columnIndex(letters!), rowFixed: (onlyRow ? colFixed : rowFixed) === '$', colFixed: !onlyRow && colFixed === '$' }
}
const isOnSheet = ({ row, col }: ReferenceCorner) => (row ?? 0) < EXCEL_MAX_ROWS && (col ?? 0) < EXCEL_MAX_COLS

/** A formula as its references and the text between them. Names such as `LOG10` and texts in quotes hold none. */
export function formulaPieces(formula: string): Array<string | FormulaReference> {
  const pieces: Array<string | FormulaReference> = []
  for (const m of formula.matchAll(PIECE)) {
    const { sheet, area } = m.groups!
    const [from, to] = area ? area.split(':').map(cornerOf) : []
    if (from && isOnSheet(from) && (!to || isOnSheet(to))) pieces.push({ sheet: sheet ?? '', from, to: to ?? null })
    else if (typeof pieces.at(-1) === 'string') pieces[pieces.length - 1] += m[0]
    else pieces.push(m[0])
  }
  return pieces
}

/** Writes a reference with its corners as `corner` writes them. */
export const referenceText = ({ sheet, from, to }: FormulaReference, corner: (c: ReferenceCorner) => string): string => `${sheet && `${sheet}!`}${corner(from)}${to ? `:${corner(to)}` : ''}`

/**
 * The next cell when a table is typed: Tab goes to the right and keeps the column the row began in,
 * and Enter after it goes to that column of the next row, as in every spreadsheet. With Shift, both
 * go back. `rowStart` is null when the person did not come here with Tab.
 */
export function nextTypingCell(at: CellAddress, key: 'Tab' | 'Enter', back: boolean, rowStart: number | null): { cell: CellAddress; rowStart: number | null } {
  if (key === 'Enter') return { cell: { row: Math.max(0, at.row + (back ? -1 : 1)), col: rowStart ?? at.col }, rowStart: null }
  const col = Math.max(0, at.col + (back ? -1 : 1))
  return { cell: { row: at.row, col }, rowStart: Math.min(rowStart ?? at.col, col) }
}
