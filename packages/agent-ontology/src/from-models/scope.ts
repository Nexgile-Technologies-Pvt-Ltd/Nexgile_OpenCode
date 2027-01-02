/** What the names in a formula of a model stand for, and what is known about each column. Every format answers it in its own way. */
import type { ColumnKind } from '../from-sql/describe.ts'
import type { Expr } from '@nexgile/agent-spec/expr'
import type { WrittenDay } from '@nexgile/agent-spec/schema'
import type { ColumnName } from './tree.ts'
import type { Unit } from './days.ts'
import { Untold, type Note } from './why.ts'

/** What is known about the columns of the tables. Where no source is connected, the formulas themselves say what a column holds. */
export interface Columns {
  kindOf(column: ColumnName): ColumnKind | undefined
  /** Days stand there as digits, though the type of the column is one for numbers or texts. Its kind is then a day. */
  writtenOf?(column: ColumnName): WrittenDay | undefined
  /** A connected source has the table, so what is said here about its columns is true. */
  isKnown(column: ColumnName): boolean
  /** False only when the source itself says that the column is always filled. */
  canBeMissing(column: ColumnName): boolean
  /** Only the use in a formula says what it holds. */
  isLearned(column: ColumnName): boolean
  /** A formula uses it so. Of a column that nobody knows better, this is what its draft says. */
  learn(column: ColumnName, kind: ColumnKind): void
}

/** What the translation of one number notices beside the formula. Each one is said once. */
export class Notes {
  readonly all: Note[] = []
  add(code: Note['code'], name?: string): void {
    if (!this.all.some((note) => note.code === code && note.name === name)) this.all.push(name === undefined ? { code } : { code, name })
  }
}

export type Found<Tree> =
  | { is: 'column'; column: ColumnName }
  /** A field of the model that is made by a formula, with the names that count inside of it. */
  | { is: 'made'; tree: Tree; names: Names<Tree> }
  /** Another number of the model, already as a formula of the map. */
  | { is: 'number'; formula: Expr }
  /** A day, cut to its month. */
  | { is: 'cut'; unit: Unit; column: ColumnName }

export interface Names<Tree> {
  /** `isInRow`: inside of a function, where a column has one value. It throws `Untold` for a name that means nothing here. */
  find(name: readonly string[], isInRow: boolean): Found<Tree>
  /** What stands where something of another language was. */
  hole?(at: number, isInRow: boolean): Found<Tree>
}

const NUMBERS: ReadonlySet<ColumnKind> = new Set(['integer', 'decimal'])
export const isNumberKind = (kind: ColumnKind | undefined): boolean => kind !== undefined && NUMBERS.has(kind)
export const isDayKind = (kind: ColumnKind | undefined): boolean => kind === 'date' || kind === 'moment'

/** What is left to do for one number. A field that names another one twice doubles the work with each step. */
export class Work {
  private left = 20_000
  step(): void { if (--this.left < 0) throw new Untold('too_large') }
}
