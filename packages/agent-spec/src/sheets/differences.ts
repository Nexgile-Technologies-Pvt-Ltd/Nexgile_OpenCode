/** What is different between two versions of a sheet, as a person reads it: lines of a text, cells of a table, the look of a chart. */
import { replacedParts } from '../merge/sequence.ts'
import { coloursOf } from './chart.ts'
import { type Cell, keysOf, linesOf, type SheetColumn, type SheetContent, type SheetData, textOfSheet } from './contents.ts'

export type TextPart = { kind: 'same'; lines: string[] } | { kind: 'left_out'; count: number } | { kind: 'changed'; before: string[]; after: string[]; leftOut: number }
export type LineOfTable =
  | { kind: 'new' | 'gone'; row: Cell[] }
  /** Null: this cell is the same in both, and `row` has it. */
  | { kind: 'changed'; row: Cell[]; before: Array<{ was: Cell } | null> }
export interface TableDifference {
  columns: SheetColumn[]
  newColumns: string[]
  goneColumns: string[]
  lines: LineOfTable[]
  /** So many more lines are different. */
  more: number
}
export interface Differences {
  /** The two are of different kinds, or share so little that nobody finds a difference in them. */
  isOther: boolean
  text: { parts: TextPart[]; changes: number; more: number } | null
  table: TableDifference | null
  /** The names of what is different in the look of a chart: `form`, `colours`. */
  look: string[]
}

const AROUND = 3
const MOST = { changes: 200, lines: 400, rows: 500 } as const
const NOTHING: Differences = { isOther: false, text: null, table: null, look: [] }

export function differencesOf(before: SheetContent, after: SheetContent): Differences {
  if ('data' in before && 'data' in after) {
    const look = before.kind === 'chart' && after.kind === 'chart' ? (['form', 'along', 'show', 'isStacked', 'colours', 'withNumbers'] as const).filter((name) => (name === 'colours' ? hasOtherColours(before, after) : JSON.stringify(before.chart[name] ?? null) !== JSON.stringify(after.chart[name] ?? null))) : before.kind === after.kind ? [] : ['form']
    return { ...NOTHING, table: tableDifference(before.data, after.data), look }
  }
  const [one, other] = [textOfSheet(before), textOfSheet(after)]
  if (before.kind === 'picture' && after.kind === 'picture') return { ...NOTHING, look: before.file === after.file ? [] : ['picture'] }
  if (one === null || other === null || before.kind !== after.kind) return { ...NOTHING, isOther: true }
  return textDifference(readable(one, before.kind), readable(other, after.kind))
}
/** Whether something that both show has another colour now, whoever has chosen it. */
function hasOtherColours(before: Extract<SheetContent, { kind: 'chart' }>, after: Extract<SheetContent, { kind: 'chart' }>): boolean {
  const now = coloursOf(after.data, after.chart)
  return Object.entries(coloursOf(before.data, before.chart)).some(([name, colour]) => Object.hasOwn(now, name) && now[name] !== colour)
}
/** A page is often one long line. */
const readable = (text: string, kind: SheetContent['kind']): string[] => (kind === 'page' ? text.replace(/>\s*</g, '>\n<') : text).replace(/\r\n?/g, '\n').split('\n')

function textDifference(before: readonly string[], after: readonly string[]): Differences {
  const found = replacedParts(before, after)
  if (!found) return { ...NOTHING, isOther: true }
  const parts: TextPart[] = []
  const shown = found.slice(0, MOST.changes)
  let at = 0
  const same = (lines: readonly string[], first: number, last: number): void => {
    if (lines.length === 0) return
    if (lines.length <= first + last + 1) return void parts.push({ kind: 'same', lines: [...lines] })
    if (first > 0) parts.push({ kind: 'same', lines: lines.slice(0, first) })
    parts.push({ kind: 'left_out', count: lines.length - first - last })
    if (last > 0) parts.push({ kind: 'same', lines: lines.slice(-last) })
  }
  for (const { from, to, start, end } of shown) {
    same(before.slice(at, from), at === 0 ? 0 : AROUND, AROUND)
    const [went, came] = [before.slice(from, to), after.slice(start, end)]
    parts.push({ kind: 'changed', before: went.slice(0, MOST.lines), after: came.slice(0, MOST.lines), leftOut: Math.max(0, went.length - MOST.lines) + Math.max(0, came.length - MOST.lines) })
    at = to
  }
  if (found.length > 0 && shown.length === found.length) same(before.slice(at), AROUND, 0)
  return { ...NOTHING, text: { parts, changes: found.length, more: found.length - shown.length } }
}

function tableDifference(before: SheetData, after: SheetData): TableDifference {
  const [old, now] = [linesOf(before).rows, linesOf(after).rows]
  const has = ({ columns }: SheetData, title: string): boolean => columns.some((one) => one.title === title)
  const goneColumns = before.columns.filter(({ title }) => !has(after, title)).map(({ title }) => title)
  const newColumns = after.columns.filter(({ title }) => !has(before, title)).map(({ title }) => title)
  const from = after.columns.map(({ title }) => before.columns.findIndex((one) => one.title === title))
  const lineOf = new Map(keysOf(before).map((key, line) => [key, line]))
  const lines: LineOfTable[] = []
  for (const [line, key] of keysOf(after).entries()) {
    const known = lineOf.get(key)
    const row = now[line]!
    if (known === undefined) { lines.push({ kind: 'new', row }); continue }
    lineOf.delete(key)
    const changed = from.map((column, at) => (column >= 0 && old[known]![column] !== row[at] ? { was: old[known]![column]! } : null))
    if (changed.some((one) => one !== null)) lines.push({ kind: 'changed', row, before: changed })
  }
  for (const line of lineOf.values()) lines.push({ kind: 'gone', row: from.map((column) => (column < 0 ? null : old[line]![column]!)) })
  return { columns: after.columns, newColumns, goneColumns, lines: lines.slice(0, MOST.rows), more: Math.max(0, lines.length - MOST.rows) }
}

export const isSame = ({ isOther, text, table, look }: Differences): boolean =>
  !isOther && look.length === 0 && (text === null || text.changes === 0) && (table === null || (table.lines.length === 0 && table.newColumns.length === 0 && table.goneColumns.length === 0))
