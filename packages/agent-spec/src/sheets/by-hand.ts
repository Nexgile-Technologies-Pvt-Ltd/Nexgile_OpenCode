/** What people change in a table by hand (docs/agents/sheets.md#by-hand). The page says at once what cannot stand in a cell, and the Runtime asks the same once more. */
import { type Cell, type ColumnKind, type HandCell, isAmountColumn, keysOf, SHEET_LIMITS, type SheetColumn, type SheetData } from './contents.ts'
import { compare, parseExact } from '../expr/number.ts'
import { typedAmount } from './view.ts'

export type WhyNoCell = 'too_long' | 'too_many' | 'no_such_cell' | 'number' | Exclude<ColumnKind, 'text' | 'number'>

const FORM: Readonly<Partial<Record<ColumnKind, RegExp>>> = {
  month: /^\d{4}-(?:0[1-9]|1[0-2])$/, quarter: /^\d{4}-Q[1-4]$/, week: /^\d{4}-W(?:0[1-9]|[1-4]\d|5[0-3])$/, year: /^\d{4}$/, time: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/, flag: /^(?:true|false)$/,
}
const DAY = /^(\d{4})-(\d{2})-(\d{2})$/
const GERMAN_DAY = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/

function dayOf(text: string): string | null {
  const [, day, month, year] = GERMAN_DAY.exec(text) ?? []
  const iso = year === undefined ? text : `${year}-${month!.padStart(2, '0')}-${day!.padStart(2, '0')}`
  if (!DAY.test(iso)) return null
  const at = new Date(`${iso}T00:00:00Z`)
  // the 31st of February is the 3rd of March to a program
  return Number.isNaN(at.getTime()) || at.toISOString().slice(0, 10) !== iso ? null : iso
}

/** What a person has typed, as it stands in a cell of this column. Nothing typed is an empty cell. */
export function typedCell(text: string, { kind }: Pick<SheetColumn, 'kind'>): { ok: true; cell: Cell } | { ok: false; why: WhyNoCell } {
  const typed = text.trim()
  if (typed === '') return { ok: true, cell: null }
  if (typed.length > SHEET_LIMITS.cell) return { ok: false, why: 'too_long' }
  if (kind === 'text') return { ok: true, cell: typed }
  const cell = kind === 'number' ? typedAmount(typed) : kind === 'day' ? dayOf(typed) : FORM[kind]!.test(typed) ? typed : null
  return cell === null ? { ok: false, why: kind } : { ok: true, cell }
}

/** One cell that somebody has changed: the line and the column by their places in the table. */
export interface CellChange {
  line: number
  column: number
  is: string
}

/** The table with these changes over what was read. A cell that says again what was read is none that was changed. */
export function withByHand(data: SheetData, changes: readonly CellChange[]): { ok: true; data: SheetData } | { ok: false; why: WhyNoCell; line: number; column: number } {
  const keys = keysOf(data)
  const placeOf = ({ row, column }: Pick<HandCell, 'row' | 'column'>): string => JSON.stringify([row, column])
  const all = new Map((data.byHand ?? []).map((cell) => [placeOf(cell), cell]))
  for (const { line, column, is } of changes) {
    const [row, about] = [data.rows[line], data.columns[column]]
    if (!row || !about) return { ok: false, why: 'no_such_cell', line, column }
    const typed = typedCell(is, about)
    if (!typed.ok) return { ...typed, line, column }
    const [was, place] = [row[column]!, { row: keys[line]!, column: about.title }]
    if (isAmountColumn(about) ? sameAmount(was, typed.cell) : was === typed.cell) all.delete(placeOf(place))
    else all.set(placeOf(place), { ...place, was, is: typed.cell })
    if (all.size > SHEET_LIMITS.byHand) return { ok: false, why: 'too_many', line, column }
  }
  const { byHand: _, ...rest } = data
  return { ok: true, data: { ...rest, ...(all.size > 0 && { byHand: [...all.values()] }) } }
}
function sameAmount(a: Cell, b: Cell): boolean {
  if (a === b || a === null || b === null) return a === b
  const [one, other] = [parseExact(a), parseExact(b)]
  return one !== null && other !== null && compare(one, other) === 0
}
