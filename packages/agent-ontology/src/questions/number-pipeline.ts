/** Works out a number with one meaning over documents (KNW-6): the same as `number.ts`, as a question without groups, so that the check of a number and an answer cannot differ. */
import { withNames, type CheckedQuestion } from '@nexgile/agent-spec/asked'
import type { Expr } from '@nexgile/agent-spec/expr'
import type { CheckedNumber } from '@nexgile/agent-spec/meanings'
import { exactOf, type Exact } from './exact.ts'
import type { NumberRows } from './number.ts'
import { writePipeline, type WrittenPipeline } from './pipeline.ts'
import { NotWritten, type AskedRows, type Asking } from './write.ts'

export interface NumberPipeline extends Pick<WrittenPipeline, 'collection' | 'stages' | 'first' | 'others' | 'names' | 'counted'> {
  /** Out of what the database gave: one row, or none. Null: there is no number, as when something is divided by zero. */
  value(rows: ReadonlyArray<ReadonlyArray<string | null>>): Exact | null
}

/** The digits of a share. An answer that somebody has written down has fewer. */
const DIGITS = 20
const SPOT = { from: 0, to: 0 }

export function writeNumberPipeline(rows: AskedRows, number: Pick<CheckedNumber, 'formula' | 'where' | 'knownWhere'>, asking: Asking, { days, known }: NumberRows = {}): NumberPipeline {
  if (!number.formula) throw new NotWritten('The formula has a mistake.')
  const as = rows.alias
  const own = (expr: Expr): Expr => withNames(expr, (name) => `${as}.${name}`)
  const border = (of: string, op: '>=' | '<=', day: string): Expr => ({ kind: 'compare', op, left: { kind: 'reference', reference: { root: 'row', path: [`${as}.${of}`] }, ...SPOT }, right: { kind: 'literal', type: 'date', value: day, ...SPOT }, ...SPOT })
  const conditions = [
    ...(number.where ? [own(number.where)] : []),
    ...(days ? [border(days.of, '>=', days.from), border(days.of, '<=', days.to)] : []),
    ...(known && number.knownWhere ? [own(number.knownWhere)] : []),
  ]
  const question: CheckedQuestion = {
    tables: [{ as, id: rows.table.name, isOptional: false, on: null }],
    where: conditions.length === 0 ? null : conditions.reduce((left, right) => ({ kind: 'logic', op: 'and', left, right, ...SPOT })),
    keys: [], isGrouped: true, having: null, order: [], limit: 1, today: asking.today,
    columns: [{ title: 'n', isOwnTitle: true, kind: 'number', unit: null, isPersonal: false, how: null, digits: DIGITS, number: null, from: { formula: own(number.formula) } }],
    used: { numbers: [], links: [], periods: [], partly: [] }, notes: [],
  }
  const { read, nothing, ...pipeline } = writePipeline(question, new Map([[as, { ...rows, seen: null }]]), asking)
  return { ...pipeline, value: ([row]) => { const text = (row ? read(row) : nothing())?.[0]; return text === null || text === undefined ? null : exactOf(text) } }
}
