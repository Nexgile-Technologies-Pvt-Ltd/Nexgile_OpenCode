/**
 * Evaluates a decision table: a list of conditions, each with its results. How a table is written and edited is not decided here
 * (`src/tables`, STU-9); here it is rows of checked expressions.
 */
import type { CheckedExpression } from './check.ts'
import { evaluate, evaluateCondition } from './evaluate.ts'
import type { ExprValues } from './evaluate.ts'
import type { ExprProblem } from './problem.ts'
import type { Json } from './values.ts'

export interface DecisionRow {
  id: string
  /** Null: this row fits always, for the last row of a table that is read from the top. */
  when: CheckedExpression | null
  results: Readonly<Record<string, CheckedExpression>>
}

export interface DecisionTable {
  /** `one`: exactly one row has to fit. `first`: the first row that fits decides. */
  fits: 'one' | 'first'
  rows: readonly DecisionRow[]
}

export type Decision =
  | { ok: true; row: string; results: Record<string, Json> }
  | { ok: false; code: 'no_row' | 'several_rows' | 'row_failed'; message: string; rows: string[]; problem?: ExprProblem }

/**
 * The row that decides. A condition with an error stops the table: whether the row fits is not known then. Of `first` only the rows above
 * the one that fits are asked, of `one` all of them.
 */
export function decide(table: DecisionTable, values: ExprValues): Decision {
  const fitting: DecisionRow[] = []
  for (const row of table.rows) {
    const fits = row.when ? evaluateCondition(row.when, values) : { ok: true as const, value: true }
    if (!fits.ok) return failed(row, fits.problem)
    if (!fits.value) continue
    fitting.push(row)
    if (table.fits === 'first') break
  }
  const [row, second] = fitting
  if (!row) return { ok: false, code: 'no_row', message: 'No row of the table fits this case.', rows: [] }
  if (second) {
    const rows = fitting.map(({ id }) => id)
    return { ok: false, code: 'several_rows', message: `${rows.length} rows fit this case, and only one may: ${rows.slice(0, 10).join(', ')}${rows.length > 10 ? ', …' : ''}.`, rows }
  }
  const results: Array<[string, Json]> = []
  for (const [name, expression] of Object.entries(row.results)) {
    const result = evaluate(expression, values)
    if (!result.ok) return failed(row, result.problem)
    results.push([name, result.value])
  }
  return { ok: true, row: row.id, results: Object.fromEntries(results) }
}

const failed = (row: DecisionRow, problem: ExprProblem): Decision => ({
  ok: false, code: 'row_failed', message: `Row ${row.id}: ${problem.message}`, rows: [row.id], problem,
})
