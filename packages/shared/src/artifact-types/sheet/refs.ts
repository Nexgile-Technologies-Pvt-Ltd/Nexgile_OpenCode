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
