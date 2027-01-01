/** What somebody wants to know of a number over several sources (#2462): by what it is split, of which days, and of which rows. Two numbers in one question can want other rows. */
import type { Expr } from '../../expr/index.ts'
import type { AcrossNumber } from './number.ts'
import type { Step } from './reach.ts'
import { DAY_SPLITS, type Split } from './splits.ts'

export type DaySplit = (typeof DAY_SPLITS)[number]
/** The first and the last day, year-month-day. */
export interface DaySpan { from: string; to: string }

export interface WantedOf {
  /** `by`: the field holds a day, and one group is a month of it, or another span. */
  splits: readonly (Split & { by?: DaySplit })[]
  /** By the own day of each sum: claims by the day of the letter, and orders by the day of the order. */
  day: DaySplit | null
  /** By the own day too, and in one of these spans. Null: whenever it was. */
  days: readonly DaySpan[] | null
  /** What holds for every sum, with the ways of each of them, by its name. In the expression a column is `[object, field]`. */
  where: { expr: Expr; ways: ReadonlyMap<string, ReadonlyMap<string, readonly Step[]>> } | null
  /** Only the rows of the known answer. */
  known: boolean
}
export const WHOLE: WantedOf = { splits: [], day: null, days: null, where: null, known: false }

/** A number, and what is wanted of it. */
export interface AskedNumber { number: AcrossNumber; wanted: WantedOf }
