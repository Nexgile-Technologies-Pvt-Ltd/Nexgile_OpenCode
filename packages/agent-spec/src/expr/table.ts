/**
 * Evaluates a decision table: a list of conditions, each with its results. How a table is written and edited is not decided here
 * (`src/tables`, STU-9); here it is rows of checked expressions.
 */
import type { CheckedExpression } from './check.ts'
import { evaluateCondition } from './evaluate.ts'
import type { ExprValues } from './evaluate.ts'
import type { ExprProblem } from './problem.ts'
import { evaluateValue } from './template.ts'
import type { CheckedValue } from './template.ts'
import type { Json } from './values.ts'

export interface DecisionRow {
  id: string
  /** All of them have to be true. None: this row fits always, for the last row of a table that is read from the top. */
  when: readonly CheckedExpression[]
  /** What the table gives when this row decides. */
  gives: CheckedValue
}

export interface DecisionTable<Fits extends string = 'one' | 'first'> {
  /** `one`: exactly one row has to fit. `first`: the first row that fits decides. What else a table can do with its rows is in `src/tables/together.ts`. */
  fits: Fits
  rows: readonly DecisionRow[]
}

export type Decision =
  | { ok: true; row: string; gives: Json }
  | { ok: false; code: 'no_row' | 'several_rows' | 'row_failed'; message: string; rows: string[]; problem?: ExprProblem }
export type Fitting = { ok: true; rows: DecisionRow[] } | Extract<Decision, { ok: false }>

/** The rows that fit, from top to bottom. A condition with an error stops the table: whether the row fits is not known then. Of `first` only the rows down to the one that fits are asked. */
export function fittingRows(table: DecisionTable<string>, values: ExprValues): Fitting {
  const rows: DecisionRow[] = []
  for (const row of table.rows) {
    let fits = true
    for (const condition of row.when) {
      const result = evaluateCondition(condition, values)
      if (!result.ok) return failed(row, result.problem)
      if (!result.value) {
        fits = false
        break
      }
    }
    if (!fits) continue
    rows.push(row)
    if (table.fits === 'first') break
  }
  return { ok: true, rows }
}

export const noRow = (): Extract<Decision, { ok: false }> => ({ ok: false, code: 'no_row', message: 'No row of the table fits this case.', rows: [] })

/** The one row that decides. */
export function decide(table: DecisionTable, values: ExprValues): Decision {
  const fitting = fittingRows(table, values)
  if (!fitting.ok) return fitting
  const [row, second] = fitting.rows
  if (!row) return noRow()
  if (second) return { ok: false, code: 'several_rows', message: `${fitting.rows.length} rows fit this case, and only one may: ${namesOf(fitting.rows)}.`, rows: fitting.rows.map(({ id }) => id) }
  const gives = evaluateValue(row.gives, values)
  return gives.ok ? { ok: true, row: row.id, gives: gives.value } : failed(row, gives.problem)
}

export const namesOf = (rows: ReadonlyArray<{ id: string }>): string => `${rows.slice(0, 10).map(({ id }) => id).join(', ')}${rows.length > 10 ? ', …' : ''}`

export const failed = (row: DecisionRow, problem: ExprProblem): Extract<Decision, { ok: false }> => ({
  ok: false, code: 'row_failed', message: `Row ${row.id}: ${problem.message}`, rows: [row.id], problem,
})
