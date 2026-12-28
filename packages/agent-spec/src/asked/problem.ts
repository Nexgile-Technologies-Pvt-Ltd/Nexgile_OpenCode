/** What is wrong with a query, in a sentence for the model that wrote it. The sentence never holds a value of a row. */
import type { ExprCode } from '../expr/problem.ts'
import type { Spot } from '../expr/tree.ts'

export type QueryCode =
  | ExprCode
  /** Two SELECTs, or one inside of another. */
  | 'more_than_one'
  | 'unknown_table'
  | 'unknown_link'
  /** The rows of a table would count several times. */
  | 'counted_twice'
  /** A word that means two things here. */
  | 'two_meanings'
  /** Whoever asks sees no row of this table. */
  | 'no_rows'

export interface QueryProblem extends Spot {
  code: QueryCode
  message: string
}

/** Thrown inside this folder only. */
export class QueryError extends Error {
  override readonly name = 'QueryError'
  readonly code: QueryCode
  readonly from: number
  readonly to: number

  constructor(code: QueryCode, message: string, from: number, to: number) {
    super(message)
    this.code = code
    this.from = from
    this.to = to
  }

  get problem(): QueryProblem {
    return { code: this.code, message: this.message, from: this.from, to: this.to }
  }
}
