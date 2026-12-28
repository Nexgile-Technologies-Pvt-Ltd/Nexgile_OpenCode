/**
 * The keys of the list (WRK-4), as a pure function: one Tab stop, up and down from line to line, left and right between the parts of a
 * line. On a heading, right opens it and left folds it; from the first part of an item left goes to its heading.
 */

/** What the keys have to know of a line. */
export interface NavLine {
  /** How many parts it has. */
  cols: number
  /** A heading, and whether it is open. */
  isOpen?: boolean
  /** The line of the heading above it. */
  heading: number | null
}

export interface ListPos {
  row: number
  col: number
}

/** Rows that Page Up and Page Down go over. */
const PAGE = 10

export type ListMove = { to: ListPos } | { fold: boolean } | null

export function moveInList(at: ListPos, event: { key: string; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean }, lines: readonly NavLine[], { isBack = false }: { isBack?: boolean } = {}): ListMove {
  const line = lines[at.row]
  if (!line || event.altKey) return null
  const last = lines.length - 1
  const isFar = event.ctrlKey === true || event.metaKey === true
  const row = (next: number): ListMove => ({ to: { row: Math.max(0, Math.min(next, last)), col: at.col } })
  const key = isBack ? ({ ArrowLeft: 'ArrowRight', ArrowRight: 'ArrowLeft' }[event.key] ?? event.key) : event.key
  switch (key) {
    case 'ArrowDown':
      return row(at.row + 1)
    case 'ArrowUp':
      return row(at.row - 1)
    case 'PageDown':
      return row(at.row + PAGE)
    case 'PageUp':
      return row(at.row - PAGE)
    case 'Home':
      return { to: { row: isFar ? 0 : at.row, col: 0 } }
    case 'End':
      return { to: { row: isFar ? last : at.row, col: (isFar ? lines[last]! : line).cols - 1 } }
    case 'ArrowRight':
      if (line.isOpen === false) return { fold: false }
      return { to: { row: at.row, col: Math.min(line.cols - 1, at.col + 1) } }
    case 'ArrowLeft':
      if (at.col > 0) return { to: { row: at.row, col: Math.min(at.col, line.cols) - 1 } }
      if (line.isOpen) return { fold: true }
      return { to: { row: line.heading ?? at.row, col: 0 } }
    default:
      return null
  }
}
