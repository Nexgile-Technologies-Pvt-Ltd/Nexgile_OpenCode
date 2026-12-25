/**
 * The keyboard of a decision table (STU-9): what each key does, as in a spreadsheet. Without a page and without React.
 *
 * `ready`: the cell is chosen, and typing takes the place of its text. `typing`: somebody typed over it, and an arrow finishes the cell.
 * `editing`: somebody opened the text (F2, a double click), and the arrows move in it.
 */
import { isKey } from '../code/keys'

export interface Place {
  row: number
  column: number
}
/** `active` is the cell with the focus; what is chosen reaches from there to `anchor`. */
export interface Area {
  active: Place
  anchor: Place
  /** Where a row began that is being filled with Tab: Enter goes on below it. */
  begun: number | null
}
export interface Size {
  rows: number
  columns: number
  /** How many rows are in sight. */
  page: number
}
export type Mode = 'ready' | 'typing' | 'editing'

export type Command =
  /** Ends what is typed, and goes there. */
  | { do: 'go'; area: Area }
  /** A line break in the text of the cell. */
  | { do: 'break' }
  /** `leave`: the next Tab leaves the table. */
  | { do: 'edit' | 'cancel' | 'leave' | 'clear' | 'undo' | 'redo' | 'fill' }
  /** Moves the chosen rows. */
  | { do: 'shift'; by: 1 | -1 }

export type KeyPress = Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>

export const at = (row: number, column: number, begun: number | null = null): Area => ({ active: { row, column }, anchor: { row, column }, begun })
export const edges = ({ active, anchor }: Area) => ({
  top: Math.min(active.row, anchor.row), bottom: Math.max(active.row, anchor.row),
  left: Math.min(active.column, anchor.column), right: Math.max(active.column, anchor.column),
})
export const within = (area: Area, { rows, columns }: Size): Area => {
  const inside = ({ row, column }: Place): Place => ({ row: Math.max(0, Math.min(row, rows - 1)), column: Math.max(0, Math.min(column, columns - 1)) })
  return { active: inside(area.active), anchor: inside(area.anchor), begun: area.begun }
}

/** Null: the browser does with the key what it always does. */
export function commandFor(event: KeyPress, mode: Mode, area: Area, size: Size, mayEdit: boolean): Command | null {
  const { key, shiftKey, altKey } = event
  const isControl = event.ctrlKey || event.metaKey
  const { row, column } = area.active
  const [lastRow, lastColumn] = [size.rows - 1, size.columns - 1]

  /** To another cell; with Shift, what is chosen grows. */
  const go = (to: Place, begun: number | null = null): Command => ({ do: 'go', area: within({ active: to, anchor: shiftKey && mode === 'ready' ? area.anchor : to, begun }, size) })
  const step = (rows: number, columns: number) => go({ row: row + rows, column: column + columns })

  if (key === 'Enter' && !isControl) {
    if (altKey) return mode !== 'ready' && mayEdit ? { do: 'break' } : null
    // to look at a long text in a table that nobody may change here, there is F2
    const to = within(at(row + (shiftKey ? -1 : 1), area.begun ?? column), size)
    return { do: 'go', area: { ...to, begun: area.begun } }
  }
  if (key === 'Tab' && !isControl && !altKey) {
    if (!mayEdit) return null
    const next = shiftKey ? (column > 0 ? { row, column: column - 1 } : { row: row - 1, column: lastColumn }) : column < lastColumn ? { row, column: column + 1 } : { row: row + 1, column: 0 }
    // before the first cell and behind the last one, Tab goes on in the page
    if (next.row < 0 || next.row > lastRow) return null
    return { do: 'go', area: { active: next, anchor: next, begun: next.row === row ? (area.begun ?? column) : 0 } }
  }
  if (key === 'Escape') return { do: mode === 'ready' ? 'leave' : 'cancel' }

  if (mode === 'editing') return null
  if (mode === 'typing') {
    if (isControl || altKey || shiftKey) return null
    return key === 'ArrowUp' ? step(-1, 0) : key === 'ArrowDown' ? step(1, 0) : key === 'ArrowLeft' ? step(0, -1) : key === 'ArrowRight' ? step(0, 1) : null
  }

  if (altKey && !isControl && !shiftKey && (key === 'ArrowUp' || key === 'ArrowDown')) return mayEdit ? { do: 'shift', by: key === 'ArrowUp' ? -1 : 1 } : null
  if (altKey) return null
  switch (key) {
    case 'ArrowUp': return isControl ? go({ row: 0, column }) : step(-1, 0)
    case 'ArrowDown': return isControl ? go({ row: lastRow, column }) : step(1, 0)
    case 'ArrowLeft': return isControl ? go({ row, column: 0 }) : step(0, -1)
    case 'ArrowRight': return isControl ? go({ row, column: lastColumn }) : step(0, 1)
    case 'Home': return go({ row: isControl ? 0 : row, column: 0 })
    case 'End': return go({ row: isControl ? lastRow : row, column: lastColumn })
    case 'PageUp': return isControl ? null : step(-Math.max(1, size.page - 1), 0)
    case 'PageDown': return isControl ? null : step(Math.max(1, size.page - 1), 0)
    case 'F2': return { do: 'edit' }
    case 'Delete':
    case 'Backspace': return mayEdit && !isControl ? { do: 'clear' } : null
    case ' ': return shiftKey && !isControl ? { do: 'go', area: { active: area.active, anchor: { row: area.anchor.row, column: column === 0 ? lastColumn : 0 }, begun: null } } : null
  }
  if (isKey(event, 'a')) return { do: 'go', area: { active: { row: 0, column: 0 }, anchor: { row: lastRow, column: lastColumn }, begun: null } }
  if (!mayEdit) return null
  if (isKey(event, 'z')) return { do: 'undo' }
  if (isKey(event, 'y') || isKey(event, 'z', true)) return { do: 'redo' }
  if (isKey(event, 'd')) return { do: 'fill' }
  return null
}
