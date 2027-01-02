/** Small questions to the source beside the one that was asked, about what stands in one of its columns (`nothings.ts`, `written-ways.ts`): with the rows that count, or of the one table with the column. */
import type { Expr } from '../expr/tree.ts'
import { columnsIn, mapColumns } from '../meanings/index.ts'
import type { AskableTable } from './askable.ts'
import type { CheckedQuestion } from './check.ts'
import { conditionsIn } from './forgotten-codes.ts'
import { placeOf } from './things.ts'

export type Rows = ReadonlyArray<ReadonlyArray<string | null>>
export interface AskedBeside {
  asks: CheckedQuestion
  /** Only the rows with one of these texts are asked for, in the way in which a source is asked for many keys. */
  among: { column: string; texts: readonly string[] } | null
  /** The sentence for whoever reads the answer, out of what the source says. Null: there is nothing to say. */
  note: (rows: Rows) => string | null
  /**
   * For when no single source can be asked that, because another one says which rows count or each thing counts once: the same of the one table with the column, which is one of `tablesOfSums`.
   * Null: it is asked already.
   */
  alone: Omit<AskedBeside, 'alone'> | null
}

const at = { from: 0, to: 0 }
export const both = (all: ReadonlyArray<Expr | null | undefined>): Expr | null => all.reduce<Expr | null>((left, right) => (left && right ? { kind: 'logic', op: 'and', left, right, ...at } : (left ?? right ?? null)), null)
export const pathOf = (expr: Expr | undefined): string | null => (expr?.kind === 'reference' && expr.reference.root === 'row' ? expr.reference.path.join('.') : null)
export const sideOf = (path: string): string => path.slice(0, path.lastIndexOf('.'))
export const fieldOf = (path: string): string => path.slice(path.lastIndexOf('.') + 1)

/** The same with other names for its columns. Null: one of them has none there. */
function named(expr: Expr, as: (path: string) => string | null): Expr | null {
  const paths = columnsIn(expr).map(as)
  return paths.length === 0 || paths.includes(null) ? null : mapColumns(expr, ([path]) => [as(path!)!])
}
/**
 * The same question of the one table that has this column, as far as its conditions are about that table. A thing has the field of one of its parts, and what is asked of the others does not help to
 * choose among the rows of this one.
 */
export function ofItsTable(question: CheckedQuestion, table: AskableTable, path: string, rows: Expr | null): { question: CheckedQuestion; path: string; rows: Expr | null } {
  const as = sideOf(path)
  const { object, field } = placeOf(table, fieldOf(path))
  const inTable = (other: string): string | null => { const place = sideOf(other) === as ? placeOf(table, fieldOf(other)) : null; return place?.object === object ? `t0.${place.field}` : null }
  const { chosen: _, ...rest } = question
  return { question: { ...rest, tables: [{ as: 't0', id: object, isOptional: false, on: null }] }, path: `t0.${field}`, rows: both(rows === null ? [] : conditionsIn(rows).flatMap((each) => named(each, inTable) ?? [])) }
}
/** Whether what stands in a table is asked of it alone as well, when the whole question goes to several sources or brings the rows of a thing together. */
export const needsItsTable = ({ tables, chosen }: CheckedQuestion, { thing }: AskableTable): boolean => tables.length > 1 || chosen !== undefined || thing !== undefined
