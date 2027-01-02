/** What somebody wants to know of a number over several sources (#2462): by what it is split, of which days, and of which rows. Two numbers in one question can want other rows. */
import type { CheckedChoice } from '../../asked/check.ts'
import type { Expr } from '../../expr/index.ts'
import type { AcrossNumber } from './number.ts'
import type { Step } from './reach.ts'
import { type DAY_CYCLES, type DAY_SPLITS, type Split } from './splits.ts'

export type DaySplit = (typeof DAY_SPLITS)[number] | (typeof DAY_CYCLES)[number]
/** The first and the last day, year-month-day. */
export interface DaySpan { from: string; to: string }

/** Of groups that lie in groups: not the one of the row, but the main one in which it lies (1), or the one right below that (2). `key`: the field by which the one below names it. */
export interface LevelOf { level: number; key: string }

export interface WantedOf {
  /** `by`: the field holds a day, and one group is a month of it, or another span. */
  splits: readonly (Split & { by?: DaySplit; level?: LevelOf })[]
  /** By the own day of each sum: claims by the day of the letter, and orders by the day of the order. */
  day: DaySplit | null
  /** By the own day too, and in one of these spans. Null: whenever it was. */
  days: readonly DaySpan[] | null
  /** What holds for every sum, with the ways of each of them, by its name. In the expression a column is `[object, field]`, and `[object, field, '2']` of the group two levels above that one. */
  where: { expr: Expr; ways: ReadonlyMap<string, ReadonlyMap<string, readonly Step[]>> } | null
  /** Only rows to which rows of other tables belong, or none: the turnover with customers who have an open complaint. Each of them has to hold. */
  chosen?: readonly ChosenRows[]
  /** Only the rows of the known answer. */
  known: boolean
}
export interface ChosenRows {
  /** To the row of this object the others belong. `ways`: how each sum comes to it, by its name. */
  at: { object: string; over?: string }
  ways: ReadonlyMap<string, readonly Step[]>
  /** Behind ON of the first table stand the fields of that object, without a table in front of them. A table that is a thing has the id of `idOfThing`. */
  choice: CheckedChoice
}
export const WHOLE: WantedOf = { splits: [], day: null, days: null, where: null, known: false }

/** A number, and what is wanted of it. */
export interface AskedNumber { number: AcrossNumber; wanted: WantedOf }
