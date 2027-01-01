/**
 * From DAX over one row to the language of the map. https://learn.microsoft.com/en-us/dax/dax-operator-reference
 *
 * DAX takes a missing value for 0, for the empty text and for "no" when it compares: `[Discount] < 5` is true for a row without a discount. In the map, a missing
 * value fits no comparison but `!=`. So each comparison is looked at for the row in which the value is missing, and says so where it has to.
 */
import type { CompareOp, Expr } from '@nexgile/agent-spec/expr'
import type { ColumnKind } from '../../from-sql/describe.ts'
import { dayIn, firstOf, laterBy, nextOf } from '../days.ts'
import { isDayKind, isNumberKind, type Columns, type Notes } from '../scope.ts'
import { all, any, call, column, compare, day, either, isNumber, math, minus, missing, not, number, text, yes, ZERO, type ColumnName } from '../tree.ts'
import { Untold, type WhyCode } from '../why.ts'
import type { Compare, Dax, Like } from './parse.ts'

/** A column of the model. A calculated one has a formula and lies in no table of a source. */
export interface DaxColumn {
  /** What the model calls it, and the table in which it stands. */
  table: string
  name: string
  kind: ColumnKind | undefined
  lies: ColumnName
  formula?: () => Dax
  /** Why nobody can use it, such as a step that changes its values. */
  problem?: Untold
  /** The model cuts the time off, or what is behind the point. */
  isDay?: true
  isWhole?: true
}

export interface Model {
  /** What the model calls a table, whatever the capitals. */
  tableOf(name: string): string | null
  columnOf(table: string, name: string): DaxColumn | null
  /** The formula of a measure, as a formula of the map or as DAX. */
  measureOf(name: string): { name: string; formula(): Dax } | null
  /** What the formulas of the map call it. */
  idOf(table: string): string
  /** What holds for each row that the model has of a table, by the steps that load it. It throws when its rows are others than those of the source. */
  rowsOf(table: string): { within: string; when: readonly Dax[]; loadsPart?: string; /** Others link to it, and a key that it does not have counts as one more row. */ isLookedUp: boolean }
  /** The column of a table that leads to this day of a calendar. Null: this is no day of a calendar. `isByDay`: also when it holds a time. */
  linkTo(table: string, name: ColumnName): { column: ColumnName; isByDay: boolean } | null
}

/** What a name stands for besides the columns: a value of `VAR`. */
export interface Variables { find(name: string): { value: Dax; within: Variables } | null }
export const NO_VARIABLES: Variables = { find: () => null }

/** Functions with one reason for all of them, wherever they stand. */
const REASONS: readonly (readonly [RegExp, WhyCode])[] = [
  [/^(?:SELECTEDVALUE|HASONEVALUE|HASONEFILTER|ISFILTERED|ISCROSSFILTERED|ISINSCOPE|FILTERS|SELECTEDMEASURE|SELECTEDMEASURENAME|ISSELECTEDMEASURE|SELECTEDMEASUREFORMATSTRING|USERNAME|USERPRINCIPALNAME|USERCULTURE|CUSTOMDATA)$/, 'chosen_filter'],
  [/^(?:TOTAL[YQMW]TD|DATES[YQMW]TD|DATESBETWEEN|DATESINPERIOD|DATEADD|SAMEPERIODLASTYEAR|PARALLELPERIOD|(?:PREVIOUS|NEXT|STARTOF|ENDOF|OPENINGBALANCE|CLOSINGBALANCE)(?:DAY|WEEK|MONTH|QUARTER|YEAR)|FIRSTDATE|LASTDATE|FIRSTNONBLANK(?:VALUE)?|LASTNONBLANK(?:VALUE)?|EDATE|EOMONTH)$/, 'over_time'],
  [/^(?:ALL|ALLEXCEPT|ALLSELECTED|ALLNOBLANKROW|ALLCROSSFILTERED|REMOVEFILTERS|COLLAPSE(?:ALL)?|EXPAND(?:ALL)?)$/, 'share_of_all'],
  [/^(?:USERELATIONSHIP|CROSSFILTER)$/, 'other_link'],
  [/^(?:TOPN|TOPNSKIP|TOPNPERLEVEL|RANKX|RANK|RANK\.EQ|ROWNUMBER|WINDOW|OFFSET|INDEX|EARLIER|EARLIEST|MOVINGAVERAGE|RUNNINGSUM|PREVIOUS|NEXT|FIRST|LAST|LOOKUPWITHTOTALS|LOOKUP)$/, 'over_rows'],
  [/^CONCATENATEX$/, 'list'],
  [/^(?:CONCATENATE|FORMAT|COMBINEVALUES|UNICHAR|REPT|FIXED|CURRENCY)$/, 'no_number'],
  [/^(?:RELATED|RELATEDTABLE|LOOKUPVALUE)$/, 'several_tables'],
  [/^(?:SUMMARIZE|SUMMARIZECOLUMNS|ADDCOLUMNS|SELECTCOLUMNS|GROUPBY|CROSSJOIN|GENERATE|GENERATEALL|UNION|INTERSECT|EXCEPT|NATURALINNERJOIN|NATURALLEFTOUTERJOIN|DATATABLE|ROW)$/, 'query_inside'],
]
const OVER_ROWS = /^(?:SUM|AVERAGE|MIN|MAX|COUNT|COUNTA|DISTINCTCOUNT|COUNTROWS|MEDIAN|CALCULATE|(?:SUM|AVERAGE|MIN|MAX|COUNT|MEDIAN)X)$/
export function refuseCall(name: string): never {
  const code = REASONS.find(([names]) => names.test(name))?.[1]
  if (code === undefined) throw new Untold('function', name)
  throw code === 'several_tables' ? new Untold(code, name) : new Untold(code)
}

/** A part of a sum: its value, the columns that have to be filled for it, and the rows for which it counts. */
export interface Term {
  sign: 1 | -1
  value: Expr
  of: ColumnName[]
  when: Expr
}

type Side =
  | { is: 'blank' }
  | { is: 'number'; expr: Expr; of: ColumnName[] }
  | { is: 'text'; value: string }
  | { is: 'yes'; value: boolean }
  | { is: 'day'; value: string }
  | { is: 'today'; plus: number }
  | { is: 'column'; column: ColumnName; kind: ColumnKind | undefined }
  | { is: 'year'; column: ColumnName }
  /** The first letters of a text. */
  | { is: 'begin'; column: ColumnName; letters: number }
  | { is: 'condition'; expr: Expr }
  | { is: 'case'; when: { on: Expr; then: Side }[]; otherwise: Side }

const FLIPPED: Record<Compare, Compare> = { '==': '==', '!=': '!=', '<': '>', '<=': '>=', '>': '<', '>=': '<=' }
const holds = (op: CompareOp, left: number, right: number): boolean => ({ '==': left === right, '!=': left !== right, '<': left < right, '<=': left <= right, '>': left > right, '>=': left >= right })[op]
/** A missing day is the one before all others. */
const beforeAll = (op: Compare): Expr => yes(op === '<' || op === '<=' || op === '!=')

/** The cases of `IF` and `SWITCH`, as pairs of a condition and a value. */
export function casesOf(dax: Dax): { when: { on: Dax; then: Dax }[]; otherwise: Dax } | null {
  if (dax.is !== 'call') return null
  const { name, args } = dax
  if ((name === 'IF' || name === 'IF.EAGER') && args.length >= 2 && args.length <= 3) return { when: [{ on: args[0]!, then: args[1]! }], otherwise: args[2] ?? { is: 'blank' } }
  if (name !== 'SWITCH' || args.length < 3) return null
  const [of, ...rest] = args as [Dax, ...Dax[]]
  const when = Array.from({ length: Math.floor(rest.length / 2) }, (_, at) => {
    const on = rest[at * 2]!
    return { on: of.is === 'yes' && of.value ? on : ({ is: 'compare', op: '==', left: of, right: on } as Dax), then: rest[at * 2 + 1]! }
  })
  return { when, otherwise: rest.length % 2 === 1 ? rest.at(-1)! : { is: 'blank' } }
}

const MOST_TERMS = 24
/** What is left to do for one number. A column that names another one twice doubles the work with each step. */
export class Work {
  private left = 20_000
  step(): void { if (--this.left < 0) throw new Untold('too_large') }
}

export class DaxRows {
  private readonly model: Model
  private readonly columns: Columns
  private readonly notes: Notes
  /** The table in whose row this stands. Null: in a filter, where each column names its table. */
  private readonly table: string | null
  private readonly variables: Variables
  private readonly depth: number
  private readonly work: Work

  constructor(model: Model, columns: Columns, notes: Notes, table: string | null, work: Work, variables: Variables = NO_VARIABLES, depth = 0) {
    if (depth > 40) throw new Untold('too_large')
    this.model = model
    this.columns = columns
    this.notes = notes
    this.table = table
    this.variables = variables
    this.work = work
    this.depth = depth
  }

  column(dax: Extract<Dax, { is: 'column' }>): DaxColumn {
    const table = dax.table === undefined ? this.table : this.model.tableOf(dax.table)
    if (table !== null) {
      const found = this.model.columnOf(table, dax.name)
      if (found) { if (found.problem) throw found.problem; return found }
    }
    if (this.model.measureOf(dax.name)) throw new Untold('own_result')
    throw new Untold('not_in_file', `${dax.table ?? ''}[${dax.name}]`)
  }
  private inside(table: string, variables: Variables = NO_VARIABLES): DaxRows { return new DaxRows(this.model, this.columns, this.notes, table, this.work, variables, this.depth + 1) }

  private canBeMissing(name: ColumnName): boolean { return this.columns.canBeMissing(name) }
  absent(name: ColumnName): Expr {
    if (!this.canBeMissing(name)) return yes(false)
    return missing(column(name.table, name.field))
  }
  private gone(names: readonly ColumnName[]): Expr { return any(...names.map((name) => this.absent(name))) }

  /** What the source says that a column holds has to fit what the model takes it for. */
  kindOf({ lies, kind, name, isDay, isWhole }: Omit<DaxColumn, 'table'>): ColumnKind | undefined {
    const own = this.columns.kindOf(lies)
    if (own === undefined) { if (kind !== undefined) this.columns.learn(lies, kind); return isDay ? 'date' : kind }
    const sort = (one: ColumnKind) => (isNumberKind(one) ? 'number' : isDayKind(one) ? 'day' : one === 'uuid' ? 'text' : one)
    if ((kind !== undefined && sort(own) !== sort(kind)) || (own === 'decimal' && (isWhole || kind === 'integer') && this.columns.isKnown(lies))) throw new Untold('changes_values', name)
    return isDay && own === 'moment' ? 'date' : own
  }

  /** True in the map exactly where it is true in DAX. What is missing there counts as "no". */
  condition(dax: Dax): Expr {
    this.work.step()
    switch (dax.is) {
      case 'yes': return yes(dax.value)
      case 'blank': return yes(false)
      case 'not': return not(this.condition(dax.of))
      case 'logic': return (dax.op === 'and' ? all : any)(this.condition(dax.left), this.condition(dax.right))
      case 'compare': return this.compared(dax.op, dax.like, this.side(dax.left), this.side(dax.right))
      case 'in': return this.within(dax)
      case 'vars': return this.withVars(dax).condition(dax.result)
      case 'call': {
        const [first, second] = dax.args
        switch (dax.name) {
          case 'ISBLANK': if (first && !second) return this.isBlank(this.side(first)); break
          case 'CONTAINSSTRING':
          case 'CONTAINSSTRINGEXACT': if (first && second) return this.contains(this.side(first), this.side(second), dax.name === 'CONTAINSSTRINGEXACT')
        }
        return this.truth(this.side(dax))
      }
      default: return this.truth(this.side(dax))
    }
  }

  private truth(side: Side): Expr {
    switch (side.is) {
      case 'yes': return yes(side.value)
      case 'blank': return yes(false)
      case 'condition': return side.expr
      case 'column': if (side.kind !== 'boolean') break; return column(side.column.table, side.column.field)
      case 'case': return side.when.reduceRight((rest, { on, then }) => either(on, this.truth(then), rest), this.truth(side.otherwise))
    }
    throw new Untold('not_readable', 'a value stands where a condition has to be')
  }

  private isBlank(side: Side): Expr {
    switch (side.is) {
      case 'blank': return yes(true)
      case 'column': if (side.kind === 'text' && this.canBeMissing(side.column)) this.notes.add('blank_text', side.column.field); return this.absent(side.column)
      case 'number': return this.gone(side.of)
      case 'case': return side.when.reduceRight((rest, { on, then }) => either(on, this.isBlank(then), rest), this.isBlank(side.otherwise))
      case 'year':
      case 'begin': throw new Untold('function', 'ISBLANK')
      default: return yes(false)
    }
  }

  private contains(of: Side, part: Side, isExact: boolean): Expr {
    if (of.is !== 'column' || of.kind !== 'text' || part.is !== 'text' || part.value.trim() === '') throw new Untold('function', 'CONTAINSSTRING')
    if (!isExact) { if (/[?*~]/.test(part.value)) throw new Untold('function', 'CONTAINSSTRING with ? or *'); this.notes.add('big_and_small', of.column.field) }
    return call('contains', column(of.column.table, of.column.field), text(part.value))
  }

  /** `in` tells a missing value from 0, other than `=`. */
  private within({ of, list, like = 'strict' }: Extract<Dax, { is: 'in' }>): Expr {
    const rows = this.setOf(list)
    if (rows === null) { if (list.is === 'call') refuseCall(list.name); throw new Untold('query_inside') }
    const sides = of.map((one) => this.side(one))
    if (rows.some((row) => row.length !== sides.length)) throw new Untold('not_readable', 'the list after IN has other columns')
    const [only] = sides
    const values = rows.map((row) => row.map((value) => this.side(value)))
    if (sides.length === 1 && only!.is === 'column' && values.length > 1 && values.every(([value]) => value!.is === (only as { kind: unknown; is: 'column' }).kind || (value!.is === 'number' && value!.expr.kind === 'literal' && isNumberKind((only as Extract<Side, { is: 'column' }>).kind)))) {
      const { column: name, kind } = only as Extract<Side, { is: 'column' }>
      if (kind === 'text' && like !== 'exact') this.notes.add('big_and_small', name.field)
      if (kind === 'text' || isNumberKind(kind)) return call('one_of', column(name.table, name.field), ...values.map(([value]) => (value!.is === 'text' ? text(value!.value) : (value as Extract<Side, { is: 'number' }>).expr)))
    }
    return any(...values.map((row) => all(...row.map((value, at) => this.compared('==', like, sides[at]!, value)))))
  }
  private setOf(dax: Dax): Dax[][] | null {
    if (dax.is === 'set') return dax.rows
    if (dax.is !== 'name') return null
    const variable = this.variables.find(dax.name)
    return variable?.value.is === 'set' ? variable.value.rows : null
  }

  private compared(op: Compare, like: Like | undefined, left: Side, right: Side): Expr {
    if (left.is === 'case') return left.when.reduceRight((rest, { on, then }) => either(on, this.compared(op, like, then, right), rest), this.compared(op, like, left.otherwise, right))
    if (right.is === 'case') return this.compared(FLIPPED[op], like, right, left)
    const isFixed = (side: Side) => side.is === 'blank' || side.is === 'text' || side.is === 'yes' || side.is === 'day' || side.is === 'today' || (side.is === 'number' && side.of.length === 0)
    if (isFixed(left) && !isFixed(right)) return this.compared(FLIPPED[op], like, right, left)
    if (isFixed(left)) return this.fixed(op, left, right)
    if (left.is === 'condition' || (left.is === 'column' && left.kind === 'boolean')) return this.flag(op, like !== undefined, left, right)
    if (left.is === 'begin') {
      if (right.is !== 'text' || (op !== '==' && op !== '!=') || [...right.value].length !== left.letters || right.value.trim() === '') throw new Untold('function', 'LEFT')
      if (like !== 'exact') this.notes.add('big_and_small', left.column.field)
      const is = call('starts_with', column(left.column.table, left.column.field), text(right.value))
      return op === '==' ? is : not(is)
    }
    if (left.is === 'year') return this.year(op, left.column, right)
    // nobody says what it holds: then the other side does
    if (left.is === 'column' && left.kind === undefined && right.is === 'number') { this.columns.learn(left.column, right.expr.kind === 'literal' && !String(right.expr.value).includes('.') ? 'integer' : 'decimal'); return this.withNumber(op, like !== undefined, left, right) }
    if (left.is === 'column' && left.kind === undefined && right.is === 'yes') { this.columns.learn(left.column, 'boolean'); return this.flag(op, like !== undefined, { ...left, kind: 'boolean' }, right) }
    if (left.is === 'column' && (isDayKind(left.kind) || (left.kind === undefined && (right.is === 'day' || right.is === 'today')))) return this.withDay(op, like !== undefined, left, right)
    if (left.is === 'column' && !isNumberKind(left.kind)) return this.withText(op, like, left, right)
    return this.withNumber(op, like !== undefined, left, right)
  }

  private fixed(op: Compare, left: Side, right: Side): Expr {
    if (left.is === 'number' && right.is === 'number' && left.expr.kind === 'literal' && right.expr.kind === 'literal') return yes(holds(op, Number(left.expr.value), Number(right.expr.value)))
    if (left.is === 'text' && right.is === 'text' && (op === '==' || op === '!=')) return yes((left.value.toLowerCase() === right.value.toLowerCase()) === (op === '=='))
    if (left.is === 'yes' && right.is === 'yes' && (op === '==' || op === '!=')) return yes((left.value === right.value) === (op === '=='))
    if (left.is === 'today' && right.is === 'day') return compare(op, call('today'), day(laterBy(right.value, -left.plus)))
    if (left.is === 'day' && right.is === 'today') return compare(op, day(laterBy(left.value, -right.plus)), call('today'))
    throw new Untold('not_readable', 'two values of different kinds are compared')
  }

  private flag(op: Compare, isStrict: boolean, left: Extract<Side, { is: 'condition' | 'column' }>, right: Side): Expr {
    if (op !== '==' && op !== '!=') throw new Untold('not_readable', 'yes and no have no order')
    const own = this.truth(left)
    const gone = left.is === 'column' ? this.absent(left.column) : yes(false)
    const is = ((): Expr => {
      if (right.is === 'yes') return right.value ? own : isStrict ? all(not(own), not(gone)) : not(own)
      if (right.is === 'blank') return isStrict ? gone : not(own)
      if (right.is === 'condition' || (right.is === 'column' && right.kind === 'boolean')) { const other = this.truth(right); return any(all(own, other), all(not(own), not(other))) }
      throw new Untold('not_readable', 'two values of different kinds are compared')
    })()
    return op === '==' ? is : not(is)
  }

  private withText(op: Compare, like: Like | undefined, { column: name, kind }: Extract<Side, { is: 'column' }>, right: Side): Expr {
    if (kind !== undefined && kind !== 'text' && kind !== 'uuid') throw new Untold('function', `a comparison of "${name.field}"`)
    if (op !== '==' && op !== '!=') throw new Untold('function', `${op} between two texts`)
    const own = column(name.table, name.field)
    const is = ((): Expr => {
      if (right.is === 'blank' || (right.is === 'text' && right.value === '')) {
        if (like && right.is === 'text') throw new Untold('empty_text')
        if (like) this.notes.add('blank_text', name.field)
        return this.absent(name)
      }
      if (right.is === 'text') {
        if (right.value.trim() === '') throw new Untold('changes_values', 'a text of spaces is no value here')
        if (like !== 'exact' && /\p{L}/u.test(right.value)) this.notes.add('big_and_small', name.field)
        return compare('==', own, text(right.value))
      }
      if (right.is === 'column' && right.kind === kind) { if (like !== 'exact') this.notes.add('big_and_small', name.field); return any(compare('==', own, column(right.column.table, right.column.field)), all(this.absent(name), this.absent(right.column))) }
      throw new Untold('not_readable', 'two values of different kinds are compared')
    })()
    return op === '==' ? is : not(is)
  }

  private withNumber(op: Compare, isStrict: boolean, left: Side, right: Side): Expr {
    const [own, other] = [this.numberIn(left), this.numberIn(right)]
    const there = all(not(this.gone(own.of)), not(this.gone(other.of)))
    // "a == b" is never true in the map when one of them is missing, and "a != b" always is
    const base = all(compare(op, own.expr, other.expr), ...(op === '!=' ? [there] : []))
    if (isStrict && other.of.length > 0 && (op === '==' || op === '!=')) { const is = any(compare('==', own.expr, other.expr), all(this.gone(own.of), this.gone(other.of))); return op === '==' ? is : not(is) }
    if (isStrict) return right.is === 'blank' ? (op === '==' ? this.gone(own.of) : not(this.gone(own.of))) : op === '!=' ? not(compare('==', own.expr, other.expr)) : base
    const against = (left: Expr, right: Expr): Expr => (left.kind === 'literal' && right.kind === 'literal' ? yes(holds(op, Number(left.value), Number(right.value))) : left.kind === 'literal' ? compare(FLIPPED[op], right, left) : compare(op, left, right))
    const [ownGone, otherGone] = [this.gone(own.of), this.gone(other.of)]
    const constant = other.of.length === 0
    if (constant && op === '!=' && other.expr.kind === 'literal' && Number(other.expr.value) !== 0) return compare('!=', own.expr, other.expr)
    return any(
      base,
      all(ownGone, ...(constant ? [] : [not(otherGone)]), against(ZERO, other.expr), ...(!constant && op === '!=' ? [not(otherGone)] : [])),
      ...(constant ? [] : [all(not(ownGone), otherGone, against(own.expr, ZERO)), all(ownGone, otherGone, against(ZERO, ZERO))]),
    )
  }
  private numberIn(side: Side): { expr: Expr; of: ColumnName[] } {
    if (side.is === 'blank') return { expr: ZERO, of: [] }
    if (side.is === 'number') return side
    if (side.is === 'column' && (isNumberKind(side.kind) || side.kind === undefined)) return { expr: column(side.column.table, side.column.field), of: [side.column] }
    throw new Untold('not_readable', 'two values of different kinds are compared')
  }

  private withDay(op: Compare, isStrict: boolean, { column: name, kind }: Extract<Side, { is: 'column' }>, right: Side): Expr {
    const own = column(name.table, name.field)
    const gone = this.absent(name)
    /** What is true for a row without a day. In the map, only "!=" is. */
    const withGone = (is: Expr, goneCounts: boolean): Expr => (goneCounts ? any(is, gone) : is)
    const early = !isStrict && (op === '<' || op === '<=' || op === '!=')
    switch (right.is) {
      case 'blank': return op === '==' ? gone : op === '!=' || op === '>' ? not(gone) : op === '<=' ? gone : op === '>=' ? yes(true) : yes(false)
      case 'text': { const value = dayIn(right.value); if (value === null) break; return this.withDay(op, isStrict, { is: 'column', column: name, kind }, { is: 'day', value }) }
      case 'day': {
        if (kind === 'moment' && (op === '>' || op === '<=')) { this.notes.add('from_midnight', name.field); return withGone(compare(op === '>' ? '>=' : '<', own, day(right.value)), early) }
        if (kind === 'moment' && (op === '==' || op === '!=')) throw new Untold('time_of_day')
        if (kind === undefined) this.notes.add('day_unknown', name.field)
        return op === '!=' ? compare(op, own, day(right.value)) : withGone(compare(op, own, day(right.value)), early)
      }
      case 'today': {
        if (kind === 'moment' && op !== '<' && op !== '>=') this.notes.add('from_midnight', name.field)
        const is = right.plus === 0 ? compare(op, own, call('today')) : compare(op, call('days_between', call('today'), own), number(String(right.plus))!)
        return op === '!=' ? is : withGone(is, early)
      }
      case 'column': {
        if (!isDayKind(right.kind)) break
        if (kind === 'moment' && right.kind === 'moment') throw new Untold('time_of_day')
        const other = this.absent(right.column)
        const both = column(right.column.table, right.column.field)
        if (op === '==') return any(compare(op, own, both), all(gone, other))
        if (op === '!=') return not(any(compare('==', own, both), all(gone, other)))
        return any(compare(op, own, both), op === '<' || op === '<=' ? all(gone, not(other)) : all(not(gone), other), ...(op === '<=' || op === '>=' ? [all(gone, other)] : []))
      }
    }
    throw new Untold('not_readable', 'two values of different kinds are compared')
  }

  private year(op: Compare, name: ColumnName, right: Side): Expr {
    const value = right.is === 'number' && right.expr.kind === 'literal' ? Number(right.expr.value) : Number.NaN
    if (!Number.isInteger(value) || value < 1900 || value > 9_998) throw new Untold('function', 'YEAR')
    const own = column(name.table, name.field)
    const [first, next] = [firstOf('year', `${value}-01-01`), nextOf('year', `${value}-01-01`)]
    // the year of a missing day is 1899
    const before = (one: string) => any(compare('<', own, day(one)), this.absent(name))
    const is = { '<': () => before(first), '<=': () => before(next), '>': () => compare('>=', own, day(next)), '>=': () => compare('>=', own, day(first)), '==': () => all(compare('>=', own, day(first)), compare('<', own, day(next))), '!=': () => not(all(compare('>=', own, day(first)), compare('<', own, day(next)))) }
    return is[op]()
  }

  private withVars(dax: Extract<Dax, { is: 'vars' }>): DaxRows { return new DaxRows(this.model, this.columns, this.notes, this.table, this.work, withVariables(dax, this.variables), this.depth + 1) }

  /** The value of a variable, when it is the same for every row: a number, a text, a day or today. */
  private variable(name: string): Side {
    const found = this.variables.find(name)
    if (!found) throw new Untold('not_in_file', name)
    if (readsMany(found.value, found.within)) throw new Untold(asksForDay(found.value, this.model) ? 'over_time' : 'own_result')
    return new DaxRows(this.model, this.columns, this.notes, this.table, this.work, found.within, this.depth + 1).side(found.value)
  }

  side(dax: Dax): Side {
    this.work.step()
    switch (dax.is) {
      case 'blank': return { is: 'blank' }
      case 'yes': return { is: 'yes', value: dax.value }
      case 'text': return { is: 'text', value: dax.text }
      case 'day': { const value = dayIn(dax.text); if (value === null) throw new Untold('not_readable', `dt"${dax.text}"`); return { is: 'day', value } }
      case 'name': return this.variable(dax.name)
      case 'vars': return this.withVars(dax).side(dax.result)
      case 'column': {
        const found = this.column(dax)
        if (found.formula) return this.inside(found.table).side(found.formula())
        const kind = this.kindOf(found)
        if (isDayKind(kind) && !found.isDay && !this.columns.isKnown(found.lies)) this.notes.add('day_unknown', found.lies.field)
        return { is: 'column', column: found.lies, kind }
      }
      case 'join': throw new Untold('function', '&')
      case 'set': if (dax.rows.length === 1 && dax.rows[0]!.length === 1) return this.side(dax.rows[0]![0]!); throw new Untold('query_inside')
      case 'call': return this.calledSide(dax)
      case 'math': {
        if (dax.op === '+' || dax.op === '-') {
          const [left, right] = [this.dayIn(dax.left), dax.right]
          if (left && right.is === 'number' && /^\d{1,5}$/.test(right.text)) {
            const by = (dax.op === '+' ? 1 : -1) * Number(right.text)
            return left.is === 'today' ? { is: 'today', plus: left.plus + by } : { is: 'day', value: laterBy(left.value, by) }
          }
        }
        return this.numberSide(dax)
      }
      case 'number':
      case 'minus': return this.numberSide(dax)
      default: return { is: 'condition', expr: this.condition(dax) }
    }
  }
  private dayIn(dax: Dax): Extract<Side, { is: 'today' | 'day' }> | null {
    if (dax.is !== 'call' && dax.is !== 'day' && dax.is !== 'math' && dax.is !== 'name') return null
    if (dax.is === 'call' && !/^(?:TODAY|DATE|DATEVALUE)$/.test(dax.name)) return null
    try { const side = this.side(dax); return side.is === 'today' || side.is === 'day' ? side : null } catch { return null }
  }

  private calledSide(dax: Extract<Dax, { is: 'call' }>): Side {
    const { name, args } = dax
    const cases = casesOf(dax)
    if (cases) return { is: 'case', when: cases.when.map(({ on, then }) => ({ on: this.condition(on), then: this.side(then) })), otherwise: this.side(cases.otherwise) }
    const whole = (at: number): number | null => { const arg = args[at]; return arg?.is === 'number' && /^\d+$/.test(arg.text) ? Number(arg.text) : null }
    switch (name) {
      case 'TODAY': if (args.length === 0) return { is: 'today', plus: 0 }; break
      case 'NOW':
      case 'UTCNOW': throw new Untold('time_of_day')
      case 'DATE': {
        const [year, month, date] = [whole(0), whole(1), whole(2)]
        if (year === null || month === null || date === null || year < 1900 || month < 1 || date < 1) throw new Untold(args.some((arg) => arg.is !== 'number') ? 'over_time' : 'function', name)
        // DATE(2026, 13, 1) is the first day of 2027
        const first = new Date(Date.UTC(year, month - 1, date))
        return { is: 'day', value: first.toISOString().slice(0, 10) }
      }
      case 'DATEVALUE': if (args[0]?.is === 'text') { const value = dayIn(args[0].text); if (value !== null) return { is: 'day', value } } break
      case 'YEAR': {
        const of = args.length === 1 ? this.side(args[0]!) : null
        if (of?.is === 'column' && isDayKind(of.kind)) return { is: 'year', column: of.column }
        if (of?.is === 'today') throw new Untold('over_time')
        break
      }
      case 'LEFT': {
        const of = args.length === 2 ? this.side(args[0]!) : null
        const letters = whole(1)
        if (of?.is === 'column' && of.kind === 'text' && letters !== null && letters > 0) return { is: 'begin', column: of.column, letters }
        break
      }
      case 'ISBLANK':
      case 'CONTAINSSTRING':
      case 'CONTAINSSTRINGEXACT': return { is: 'condition', expr: this.condition(dax) }
      // texts are compared without a look at their capitals anyway
      case 'UPPER':
      case 'LOWER': if (args.length === 1) { const of = this.side(args[0]!); if (of.is === 'column' && of.kind === 'text') return of } break
      case 'COALESCE': {
        const [first, second] = args
        if (first && second && args.length === 2) { const of = this.side(first); return { is: 'case', when: [{ on: this.isBlank(of), then: this.side(second) }], otherwise: of } }
      }
    }
    // a value over many rows inside of a condition: the last day of a calendar, or the average of all
    if (OVER_ROWS.test(name)) throw new Untold(asksForDay(dax, this.model) ? 'over_time' : 'query_inside')
    return this.numberSide(dax)
  }

  private numberSide(dax: Dax): Side {
    const terms = this.terms(dax)
    const [only, ...others] = terms
    if (!only) return { is: 'blank' }
    if (others.length > 0 || !isAlways(only.when)) {
      // without a missing value, a sum is one value
      const of = terms.flatMap((term) => term.of)
      if (terms.some(({ when }) => !isAlways(when)) || of.some((name) => this.canBeMissing(name))) throw new Untold('changes_values', 'a sum in which a part can be missing')
      return { is: 'number', expr: terms.reduce<Expr>((sum, { sign, value }) => math(sign === 1 ? '+' : '-', sum, value), ZERO), of }
    }
    return { is: 'number', expr: only.sign === 1 ? only.value : minus(only.value), of: only.of }
  }

  /** The parts whose sum is the value. A missing part is 0 in DAX, and the product of a missing value is missing. */
  terms(dax: Dax, when: Expr = yes(true)): Term[] {
    this.work.step()
    const some = (found: Term[]): Term[] => { if (found.length > MOST_TERMS) throw new Untold('too_large'); return found }
    switch (dax.is) {
      case 'number': { const value = number(dax.text); if (!value) throw new Untold('not_readable', dax.text); return [{ sign: 1, value, of: [], when }] }
      case 'blank': return []
      case 'minus': return this.terms(dax.of, when).map((term) => ({ ...term, sign: -term.sign as 1 | -1 }))
      case 'vars': return this.withVars(dax).terms(dax.result, when)
      case 'name': {
        const found = this.variables.find(dax.name)
        if (!found) throw new Untold('not_in_file', dax.name)
        if (readsMany(found.value, found.within)) throw new Untold('own_result')
        return new DaxRows(this.model, this.columns, this.notes, this.table, this.work, found.within, this.depth + 1).terms(found.value, when)
      }
      case 'column': {
        const found = this.column(dax)
        if (found.formula) return this.inside(found.table).terms(found.formula(), when)
        const kind = this.kindOf(found)
        if (kind !== undefined && !isNumberKind(kind)) throw new Untold(kind === 'boolean' ? 'changes_values' : 'no_number', kind === 'boolean' ? found.name : undefined)
        return [{ sign: 1, value: column(found.lies.table, found.lies.field), of: [found.lies], when }]
      }
      case 'math': {
        const left = this.terms(dax.left, when)
        if (dax.op === '+' || dax.op === '-') return some([...left, ...this.terms(dax.right, when).map((term) => (dax.op === '+' ? term : { ...term, sign: -term.sign as 1 | -1 }))])
        const right = this.terms(dax.right, when)
        if (dax.op === '*') {
          const whole = [this.together(left), this.together(right)]
          return some((whole[0] ?? left).flatMap((a) => (whole[1] ?? right).map((b): Term => ({ sign: (a.sign * b.sign) as 1 | -1, value: math('*', a.value, b.value), of: [...a.of, ...b.of], when: all(a.when, b.when) }))))
        }
        return this.divided(this.together(left) ?? left, right)
      }
      case 'call': break
      case 'yes':
      case 'compare':
      case 'logic':
      case 'not':
      case 'in': throw new Untold('no_number')
      case 'text':
      case 'day':
      case 'join': throw new Untold('no_number')
      case 'set': throw new Untold('query_inside')
    }
    const { name, args } = dax
    const cases = casesOf(dax)
    if (cases) {
      const before: Expr[] = []
      const found: Term[] = []
      for (const { on, then } of cases.when) { const is = this.condition(on); found.push(...this.terms(then, all(when, ...before, is))); before.push(not(is)) }
      return some([...found, ...this.terms(cases.otherwise, all(when, ...before))]).filter((term) => !isNever(term.when))
    }
    if (name === 'DIVIDE' && args.length >= 2 && args.length <= 3) {
      if (args[2] && args[2].is !== 'blank') throw new Untold('changes_values', 'DIVIDE with another value instead')
      const left = this.terms(args[0]!, when)
      return this.divided(this.together(left) ?? left, this.terms(args[1]!, when))
    }
    if (name === 'COALESCE' && args.length === 2) {
      const of = this.terms(args[0]!, when)
      if (of.length !== 1) throw new Untold('changes_values', name)
      return [...of, ...this.terms(args[1]!, all(when, any(this.gone(of[0]!.of), not(of[0]!.when))))].filter((term) => !isNever(term.when))
    }
    if (name === 'DATEDIFF' && args.length === 3 && args[2]!.is === 'name' && args[2]!.name.toUpperCase() === 'DAY') {
      const [from, to] = [this.side(args[0]!), this.side(args[1]!)]
      const of: ColumnName[] = []
      const end = (side: Side): Expr => {
        if (side.is === 'today' && side.plus === 0) return call('today')
        if (side.is === 'day') return day(side.value)
        if (side.is !== 'column' || !isDayKind(side.kind)) throw new Untold('function', name)
        // a missing day is one of the year 1899, and no person wants to count from there
        if (this.canBeMissing(side.column)) this.notes.add('day_missing', side.column.field)
        of.push(side.column)
        return column(side.column.table, side.column.field)
      }
      return [{ sign: 1, value: call('days_between', end(from), end(to)), of, when }]
    }
    return refuseCall(name)
  }

  /** `price - discount` stays one value when none of its columns can be missing, because it reads better. */
  private together(terms: readonly Term[]): Term[] | null {
    if (terms.length < 2 || terms.some(({ of, when }) => of.some((name) => this.canBeMissing(name)) || JSON.stringify(when) !== JSON.stringify(terms[0]!.when))) return null
    return [{ sign: 1, value: terms.reduce<Expr>((sum, { sign, value }) => math(sign === 1 ? '+' : '-', sum, value), ZERO), of: terms.flatMap(({ of }) => of), when: terms[0]!.when }]
  }

  private divided(left: readonly Term[], right: readonly Term[]): Term[] {
    const [by, ...others] = this.together(right) ?? right
    if (!by) return []
    if (others.length > 0) throw new Untold('changes_values', 'a division by a sum in which a part can be missing')
    if (isNumber(by.value) && Number((by.value as { value: string }).value) === 0) throw new Untold('not_readable', 'it divides by 0')
    return left.map((term): Term => ({ sign: (term.sign * by.sign) as 1 | -1, value: math('/', term.value, by.value), of: [...term.of, ...by.of], when: all(term.when, by.when) }))
  }

  /** The rows in which the value is there. */
  thereIn(terms: readonly Term[]): Expr { return any(...terms.map(({ of, when }) => all(when, not(this.gone(of))))) }
}

const isAlways = (expr: Expr): boolean => expr.kind === 'literal' && expr.type === 'boolean' && expr.value === true
const isNever = (expr: Expr): boolean => expr.kind === 'literal' && expr.type === 'boolean' && expr.value === false

export function withVariables({ vars }: Extract<Dax, { is: 'vars' }>, around: Variables): Variables {
  return vars.reduce<Variables>((within, { name, value }) => ({ find: (wanted) => (wanted.toLowerCase() === name.toLowerCase() ? { value, within } : within.find(wanted)) }), around)
}

function* partsOf(dax: Dax): Generator<Dax> {
  yield dax
  for (const value of Object.values(dax)) for (const part of Array.isArray(value) ? (value as unknown[]).flat() : [value]) {
    if (typeof part !== 'object' || part === null) continue
    if ('is' in part) yield* partsOf(part as Dax)
    else if ('value' in part && typeof (part as { value: unknown }).value === 'object') yield* partsOf((part as { value: Dax }).value)
  }
}
/** A value that is worked out over many rows, and not the same number in every one. */
function readsMany(dax: Dax, within: Variables, seen = new Map<Dax, boolean>()): boolean {
  const before = seen.get(dax)
  if (before !== undefined) return before
  seen.set(dax, false)
  const does = readsManyIn(dax, within, seen)
  seen.set(dax, does)
  return does
}
function readsManyIn(dax: Dax, within: Variables, seen: Map<Dax, boolean>): boolean {
  for (const part of partsOf(dax)) {
    if (part.is === 'column' || part.is === 'set') return true
    if (part.is === 'call' && !/^(?:DATE|TODAY|DATEVALUE|IF|SWITCH|DIVIDE|YEAR)$/.test(part.name)) return true
    if (part.is === 'name') { const other = within.find(part.name); if (!other || readsMany(other.value, other.within, seen)) return true }
  }
  return false
}
const asksForDay = (dax: Dax, model: Model): boolean => [...partsOf(dax)].some((part) => part.is === 'column' && part.table !== undefined && isDayKind(model.columnOf(model.tableOf(part.table) ?? '', part.name)?.kind))
