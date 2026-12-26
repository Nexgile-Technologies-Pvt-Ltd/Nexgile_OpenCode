/**
 * The table's keyboard grid (SPC-11 step 6), as pure functions: one cell of the rows takes the Tab stop (roving
 * `tabindex`), the arrow keys move it, Home and End go to the row's first and last cell, Ctrl+Home and Ctrl+End to the
 * first and last row, Page Up and Page Down by a page of rows. A group, "more" or project row is one cell across the
 * whole row: the column is kept for the item rows after it.
 */

/** A cell of the rows: `row` is the index in the table's rows (not counting the header row), `col` the column. */
export interface GridPos {
  row: number
  col: number
}

/** `item`: a row of cells; `span`: one cell across the row (group, "more", project). */
export type GridRowKind = 'item' | 'span'

export interface GridShape {
  rows: readonly GridRowKind[]
  cols: number
  /** Rows moved by Page Up and Page Down. */
  page: number
}

/** The key of a key press, with the modifiers the grid reads. */
export interface GridKey {
  key: string
  ctrlKey?: boolean
  metaKey?: boolean
  altKey?: boolean
}

/** The position kept inside the rows and columns there are (rows can go and come with live updates and filters). */
export function clampPos(pos: GridPos, shape: Pick<GridShape, 'rows' | 'cols'>): GridPos {
  return { row: Math.max(0, Math.min(pos.row, shape.rows.length - 1)), col: Math.max(0, Math.min(pos.col, shape.cols - 1)) }
}

/** Where a key takes the focus; null when the key is not one the grid moves with (or Alt is held). */
export function moveCell(pos: GridPos, key: GridKey, shape: GridShape): GridPos | null {
  if (key.altKey || shape.rows.length === 0 || shape.cols === 0) return null
  const at = clampPos(pos, shape)
  const last = shape.rows.length - 1
  const span = shape.rows[at.row] === 'span'
  const ctrl = key.ctrlKey === true || key.metaKey === true
  switch (key.key) {
    case 'ArrowDown':
      return { row: Math.min(last, at.row + 1), col: at.col }
    case 'ArrowUp':
      return { row: Math.max(0, at.row - 1), col: at.col }
    case 'ArrowRight':
      return span ? at : { row: at.row, col: Math.min(shape.cols - 1, at.col + 1) }
    case 'ArrowLeft':
      return span ? at : { row: at.row, col: Math.max(0, at.col - 1) }
    case 'Home':
      return ctrl ? { row: 0, col: 0 } : { row: at.row, col: 0 }
    case 'End':
      return ctrl ? { row: last, col: shape.cols - 1 } : { row: at.row, col: shape.cols - 1 }
    case 'PageDown':
      return { row: Math.min(last, at.row + Math.max(1, shape.page)), col: at.col }
    case 'PageUp':
      return { row: Math.max(0, at.row - Math.max(1, shape.page)), col: at.col }
    default:
      return null
  }
}

/** The `data-grid-cell` of a position: `3:2` for a cell of an item row, `3:*` for a row that is one cell. */
export function cellId(pos: GridPos, rows: readonly GridRowKind[]): string {
  return rows[pos.row] === 'span' ? `${pos.row}:*` : `${pos.row}:${pos.col}`
}

/** The position a `data-grid-cell` names (a one-cell row keeps the column it is given). */
export function parseCellId(id: string | undefined, col: number): GridPos | null {
  const m = /^(\d+):(\d+|\*)$/.exec(id ?? '')
  if (!m) return null
  return { row: Number(m[1]), col: m[2] === '*' ? col : Number(m[2]) }
}

/** Each row of a list, for paper, which has no window that scrolls (`printing.ts`). */
export const eachRow = (count: number): number[] => Array.from({ length: count }, (_, row) => row)

/** The rows drawn: the windowed range, and the row with the Tab stop even when it is scrolled away (so Tab finds it). */
export function withRow(indexes: readonly number[], row: number | null): number[] {
  if (row === null || row < 0 || indexes.includes(row)) return [...indexes]
  return [...indexes, row].sort((a, b) => a - b)
}
