/**
 * From SQL over one row to the language of the map: conditions, and numbers of a row.
 *
 * SQL knows three answers, yes, no and "nobody knows", and the map knows two. So each condition is written for what it is asked for: that it is true, or
 * that it is false. `state <> 'open'` says nothing about a row without a state in SQL, and is true for it in the map, so the translation asks for the state too.
 */
import type { ColumnKind } from '../../from-sql/describe.ts'
import type { CompareOp, Expr } from '@nexgile/agent-spec/expr'
import { dayIn, firstOf, laterBy, nextOf, unitOf, type Unit } from '../days.ts'
import { isDayKind, isNumberKind, Work, type Columns, type Found, type Names, type Notes } from '../scope.ts'
import { all, any, call, column, compare, day, either, math, minus, missing, not, number, text, yes, type ColumnName } from '../tree.ts'
import { Untold } from '../why.ts'
import { dayOfDigits, digitDay, firstAfter, isNoDay, monthOfDigits, type DigitDay } from './digit-days.ts'
import { partsIn, withNames, type Sql } from './parse.ts'

/** One side of a comparison. */
type Side =
  | { is: 'nothing' }
  | { is: 'number'; expr: Expr; of: ColumnName[] }
  | { is: 'text'; value: string }
  | { is: 'yes'; value: boolean }
  | { is: 'day'; value: string }
  /** So many days after the day of the question. */
  | { is: 'today'; plus: number }
  /** `byDay`: a time that was cut to its day before it is compared. */
  | { is: 'column'; column: ColumnName; byDay?: true }
  | { is: 'cut'; unit: Unit; column: ColumnName }
  /** The year of a day, as a number. */
  | { is: 'year'; column: ColumnName }
  | { is: 'condition'; sql: Sql; names: Names<Sql> }
  | { is: 'case'; when: { on: Sql; then: Side }[]; otherwise: Side; names: Names<Sql> }
  /** `coalesce(a, 0)` */
  | { is: 'or_else'; of: Side; other: Side }

const FLIPPED: Record<CompareOp, CompareOp> = { '==': '==', '!=': '!=', '<': '>', '<=': '>=', '>': '<', '>=': '<=' }
const OPPOSITE: Record<CompareOp, CompareOp> = { '==': '!=', '!=': '==', '<': '>=', '<=': '>', '>': '<=', '>=': '<' }

/** Functions that give the second value when the first one is missing. */
export const OR_ELSE: ReadonlySet<string> = new Set(['coalesce', 'ifnull', 'nvl'])
const TODAY: ReadonlySet<string> = new Set(['current_date', 'curdate', 'today'])
const NOW: ReadonlySet<string> = new Set(['current_timestamp', 'now', 'getdate', 'sysdate', 'sysdatetime', 'localtimestamp'])
const DAY_OF: ReadonlySet<string> = new Set(['date', 'to_date', 'try_to_date', 'dateonly'])
const SAME_LETTERS: ReadonlySet<string> = new Set(['lower', 'upper', 'lcase', 'ucase', 'initcap'])
/** Functions over many rows. Inside of another one, they add up by groups first. */
const OVER_ROWS = /^(?:sum|avg|average|count|min|max|median|stddev|variance|measure|agg)(?:$|_)/
const IF: ReadonlySet<string> = new Set(['iff', 'if'])

/** `case` of a condition that is written as a function: `iff(a, b, c)`, `nvl2(a, b, c)` and `decode(a, 1, b, 2, c)`. */
export function asCase(sql: Sql): Extract<Sql, { is: 'case' }> | null {
  if (sql.is === 'case') return sql
  if (sql.is !== 'call' || sql.isDistinct || sql.only) return null
  const { name, args } = sql
  if (IF.has(name) && args.length === 3) return { is: 'case', when: [{ on: args[0]!, then: args[1]! }], otherwise: args[2]! }
  if (name === 'nvl2' && args.length === 3) return { is: 'case', when: [{ on: { is: 'not', of: { is: 'missing', of: args[0]! } }, then: args[1]! }], otherwise: args[2]! }
  if (name !== 'decode' || args.length < 3) return null
  const pairs = Array.from({ length: Math.floor((args.length - 1) / 2) }, (_, at) => ({ on: { is: 'same', left: args[0]!, right: args[1 + 2 * at]! } as Sql, then: args[2 + 2 * at]! }))
  return { is: 'case', when: pairs, otherwise: args.length % 2 === 0 ? args.at(-1)! : { is: 'nothing' } }
}

/** A condition that is written as a function. */
function asCondition({ name, args }: Extract<Sql, { is: 'call' }>): Sql | null {
  const [first, second] = args
  if (args.length === 1 && (name === 'isnull' || name === 'is_null')) return { is: 'missing', of: first! }
  if (args.length === 1 && (name === 'isnotnull' || name === 'is_not_null')) return { is: 'not', of: { is: 'missing', of: first! } }
  if (args.length !== 2) return null
  if (name === 'equal_null') return { is: 'same', left: first!, right: second! }
  if (name === 'startswith' || name === 'starts_with') return { is: 'like', of: first!, pattern: second!, how: 'starts' }
  return name === 'contains' ? { is: 'like', of: first!, pattern: second!, how: 'holds' } : null
}
/** `day` and `'day'`. */
const wordIn = (sql: Sql | undefined): string => (sql?.is === 'text' ? sql.text : sql?.is === 'name' && sql.parts.length === 1 ? sql.parts[0]!.text : '')

/** `30`, and an interval of so many days. */
function daysIn(sql: Sql): number | null {
  const number = sql.is === 'call' && sql.name === 'interval' ? sql.args[0]! : sql
  return number.is === 'number' && /^\d{1,6}$/.test(number.text) ? Number(number.text) : null
}

/** So many fields that are each made of the next one. */
const DEEPEST = 20

/** The database whose SQL it is, when the format says so. `datediff(a, b)` counts from `b` to `a` in Databricks, and has a unit in front elsewhere. All of them divide whole numbers exactly, and the open language of Apache Ossie asks for it. */
export type Engine = 'snowflake' | 'databricks' | 'ossie'
/** A DECIMAL without a size has no place behind the point there. In others it has all of them, or the language does not say it. */
export const cutsDecimals = (engine: Engine | null): boolean => engine === 'snowflake' || engine === 'databricks'

export class Rows {
  readonly names: Names<Sql>
  readonly columns: Columns
  readonly notes: Notes
  readonly engine: Engine | null
  /** The formulas of the fields in which this stands, from the outside to the inside. */
  private readonly around: readonly Sql[]
  private readonly work: Work

  constructor(names: Names<Sql>, columns: Columns, notes: Notes, engine: Engine | null = null, around: readonly Sql[] = [], work: Work = new Work()) {
    if (around.length > DEEPEST) throw new Untold('too_large')
    this.names = names
    this.columns = columns
    this.notes = notes
    this.engine = engine
    this.around = around
    this.work = work
  }

  /** The same with the names that count inside of a field that is made by a formula. */
  inside(names: Names<Sql>, around = this.around): Rows { return new Rows(names, this.columns, this.notes, this.engine, around, this.work) }
  private into({ tree, names }: { tree: Sql; names: Names<Sql> }): Rows {
    if (this.around.includes(tree)) throw new Untold('circle')
    return this.inside(names, [...this.around, tree])
  }

  found(sql: Extract<Sql, { is: 'name' | 'hole' }>): Found<Sql> {
    if (sql.found) return sql.found
    this.work.step()
    if (sql.is === 'name') return this.names.find(sql.parts.map(({ text: part }) => part), true)
    if (!this.names.hole) throw new Untold('macro')
    return this.names.hole(sql.at, true)
  }

  /** The same formula with the formulas of its fields in the place of their names, so that all of it can be taken apart. */
  whole(sql: Sql): Sql {
    for (const part of partsIn(sql)) if (part.is === 'call' && OVER_ROWS.test(part.name)) throw new Untold('by_group')
    return withNames(sql, (name) => {
      const found = this.found(name)
      return found.is === 'made' ? this.into(found).whole(found.tree) : { ...name, found }
    })
  }

  /** What a column holds, when nothing is known and a formula uses it so. */
  private as(name: ColumnName, kind: ColumnKind): Expr {
    if (this.columns.kindOf(name) === undefined) this.columns.learn(name, kind)
    return column(name.table, name.field)
  }

  /** True when the column has no value. A text without a letter counts as none in the map. */
  absent(name: ColumnName): Expr {
    if (!this.columns.canBeMissing(name)) return yes(false)
    if (this.columns.kindOf(name) === 'text') this.notes.add('blank_text', name.field)
    return missing(column(name.table, name.field))
  }
  there(names: readonly ColumnName[]): Expr { return all(...names.map((name) => not(this.absent(name)))) }

  /** A condition that is true in the map exactly when SQL says `wanted` about this one. */
  condition(sql: Sql, wanted = true): Expr {
    switch (sql.is) {
      case 'yes': return yes(sql.value === wanted)
      case 'nothing': return yes(false)
      case 'not': return this.condition(sql.of, !wanted)
      case 'logic': { const both = [this.condition(sql.left, wanted), this.condition(sql.right, wanted)]; return (sql.op === 'and') === wanted ? all(...both) : any(...both) }
      case 'compare': return this.compared(wanted ? sql.op : OPPOSITE[sql.op], this.side(sql.left), this.side(sql.right))
      case 'truth': { const is = this.condition(sql.of, sql.value); return wanted ? is : not(is) }
      case 'missing': { const is = this.isNothing(this.side(sql.of)); return wanted ? is : not(is) }
      case 'same': { const [left, right] = [this.side(sql.left), this.side(sql.right)]; const is = any(this.compared('==', left, right), all(this.isNothing(left), this.isNothing(right))); return wanted ? is : not(is) }
      case 'between': {
        const [of, low, high] = [this.side(sql.of), this.side(sql.low), this.side(sql.high)]
        return wanted ? all(this.compared('>=', of, low), this.compared('<=', of, high)) : any(this.compared('<', of, low), this.compared('>', of, high))
      }
      case 'in': {
        const of = this.side(sql.of)
        const list = sql.list.map((one) => this.side(one))
        // "not in (1, null)" is true for nothing
        if (list.some(({ is }) => is === 'nothing') && !wanted) return yes(false)
        return this.oneOf(of, list, wanted)
      }
      case 'like': return this.like(this.side(sql.of), this.side(sql.pattern), wanted, sql.how)
      case 'call': { const is = asCondition(sql); return is ? this.condition(is, wanted) : this.truthOf(this.side(sql), wanted) }
      case 'name':
      case 'hole':
      case 'case':
      case 'cast': return this.truthOf(this.side(sql), wanted)
      default: throw new Untold('not_readable', 'a value stands where a condition has to be')
    }
  }

  /** A side alone as a condition: a column of yes and no, or a field that is made by a condition. */
  private truthOf(side: Side, wanted: boolean): Expr {
    switch (side.is) {
      case 'yes': return yes(side.value === wanted)
      case 'nothing': return yes(false)
      case 'condition': return this.inside(side.names).condition(side.sql, wanted)
      case 'column': { const flag = this.as(side.column, 'boolean'); return wanted ? flag : all(not(flag), this.there([side.column])) }
      case 'case': return this.branches(side, (value) => this.truthOf(value, wanted))
      case 'or_else': return any(this.truthOf(side.of, wanted), all(this.isNothing(side.of), this.truthOf(side.other, wanted)))
      default: throw new Untold('not_readable', 'a value stands where a condition has to be')
    }
  }

  /** The branch that counts is the first one whose condition is true. */
  private branches({ when, otherwise, names }: Extract<Side, { is: 'case' }>, ask: (value: Side) => Expr): Expr {
    const inside = this.inside(names)
    return when.reduceRight((rest, { on, then }) => either(inside.condition(on), ask(then), rest), ask(otherwise))
  }

  private isNothing(side: Side): Expr {
    switch (side.is) {
      case 'nothing': return yes(true)
      case 'column':
      case 'cut':
      case 'year': return this.absent(side.column)
      case 'number': return any(...side.of.map((name) => this.absent(name)))
      case 'case': return this.branches(side, (value) => this.isNothing(value))
      case 'or_else': return all(this.isNothing(side.of), this.isNothing(side.other))
      case 'condition': throw new Untold('not_readable', 'nobody can ask whether a condition is missing')
      default: return yes(false)
    }
  }

  private oneOf(of: Side, list: readonly Side[], wanted: boolean): Expr {
    const given = list.filter(({ is }) => is !== 'nothing')
    // a short list reads better as one
    if (of.is === 'column' && !this.columns.writtenOf?.(of.column) && given.length > 1 && given.every(({ is }) => is === 'text' || is === 'number') && new Set(given.map(({ is }) => is)).size === 1) {
      const isText = given[0]!.is === 'text'
      const left = this.as(of.column, isText ? 'text' : 'decimal')
      const is = call('one_of', left, ...given.map((one) => (one.is === 'text' ? this.textValue(one.value) : (one as { expr: Expr }).expr)))
      return wanted ? is : all(not(is), this.there([of.column]))
    }
    const parts = given.map((one) => this.compared(wanted ? '==' : '!=', of, one))
    return wanted ? any(...parts) : all(...parts)
  }

  private like(of: Side, pattern: Side, wanted: boolean, how?: 'starts' | 'holds'): Expr {
    if (of.is !== 'column' || pattern.is !== 'text') throw new Untold('function', 'like')
    // budat like '2026%'
    if (this.columns.writtenOf?.(of.column)) {
      const [, begin] = (how === 'starts' ? /^([\d-]+)$/ : how === undefined ? /^([\d-]+)%$/ : /^(?!)$/).exec(pattern.value) ?? []
      const isYear = begin?.length === 4
      if (begin === undefined || (!isYear && monthOfDigits(begin) === null)) throw new Untold('function', 'like')
      return this.compared(wanted ? '==' : '!=', isYear ? { is: 'year', column: of.column } : { is: 'cut', unit: 'month', column: of.column }, { is: 'text', value: begin })
    }
    if (how) {
      if (pattern.value === '') return wanted ? this.there([of.column]) : yes(false)
      const is = call(how === 'starts' ? 'starts_with' : 'contains', this.as(of.column, 'text'), this.textValue(pattern.value))
      return wanted ? is : all(not(is), this.there([of.column]))
    }
    // Snowflake takes the backslash for a letter, unless "escape" says something else
    if (this.engine === 'snowflake' && pattern.value.includes('\\')) throw new Untold('function', 'like with a backslash')
    const parts = /^(%?)((?:\\[%_\\]|[^%_\\])*)(%?)$/.exec(pattern.value)
    if (!parts) throw new Untold('function', 'like with _ or with several %')
    const [, before, inside, after] = parts
    const value = inside!.replace(/\\(.)/g, '$1')
    if (value === '') return wanted ? this.there([of.column]) : yes(false)
    const left = this.as(of.column, 'text')
    if (before && !after) throw new Untold('function', 'like with an ending')
    const is = before ? call('contains', left, this.textValue(value)) : after ? call('starts_with', left, this.textValue(value)) : compare('==', left, this.textValue(value))
    return wanted ? is : all(not(is), this.there([of.column]))
  }

  private textValue(value: string): Expr {
    if (value.trim() === '') throw new Untold('changes_values', 'an empty text is no value here')
    return text(value)
  }

  compared(op: CompareOp, left: Side, right: Side): Expr {
    if (left.is === 'nothing' || right.is === 'nothing') return yes(false)
    if (left.is === 'case') return this.branches(left, (value) => this.compared(op, value, right))
    if (right.is === 'case') return this.branches(right, (value) => this.compared(op, left, value))
    if (left.is === 'or_else') return any(this.compared(op, left.of, right), all(this.isNothing(left.of), this.compared(op, left.other, right)))
    if (right.is === 'or_else') return any(this.compared(op, left, right.of), all(this.isNothing(right.of), this.compared(op, left, right.other)))
    const isFixed = ({ is }: Side) => is === 'number' || is === 'text' || is === 'yes' || is === 'day' || is === 'today'
    if (isFixed(left) && !isFixed(right)) return this.compared(FLIPPED[op], right, left)
    if (left.is === 'yes' && right.is === 'yes') return yes(op === '==' ? left.value === right.value : op === '!=' ? left.value !== right.value : this.noOrder())
    if (right.is === 'yes' || left.is === 'condition') {
      if (right.is !== 'yes' || (op !== '==' && op !== '!=')) return this.noOrder()
      return this.truthOf(left, (op === '==') === right.value)
    }
    if (left.is === 'cut') return this.cut(op, left, right)
    if (left.is === 'year') {
      const year = right.is === 'number' && right.expr.kind === 'literal' ? Number(right.expr.value) : right.is === 'text' && this.columns.writtenOf?.(left.column) ? Number(right.value) : Number.NaN
      if (!Number.isInteger(year) || year < 1000 || year > 9998) throw new Untold('function', 'year')
      return this.cut(op, { is: 'cut', unit: 'year', column: left.column }, { is: 'day', value: `${year}-01-01` })
    }
    if (left.is === 'column') return this.withColumn(op, left, right)
    if (left.is === 'number' && right.is === 'number' && left.expr.kind === 'literal' && right.expr.kind === 'literal') { const [a, b] = [Number(left.expr.value), Number(right.expr.value)]; return yes({ '==': a === b, '!=': a !== b, '<': a < b, '<=': a <= b, '>': a > b, '>=': a >= b }[op]) }
    if (left.is === 'number' && right.is === 'number') return this.guarded(op, left.expr, right.expr, [...left.of, ...right.of])
    if (left.is === 'number' && right.is === 'column') return this.guarded(op, left.expr, this.as(right.column, 'decimal'), [...left.of, right.column])
    if (left.is === 'text' && right.is === 'text') return op === '==' || op === '!=' ? yes((left.value === right.value) === (op === '==')) : this.noOrder()
    throw new Untold('not_readable', 'two values of different kinds are compared')
  }

  private noOrder(): never { throw new Untold('not_readable', 'these values have no order') }

  /** An empty column fits "!=" in the map, and nothing in SQL. */
  private guarded(op: CompareOp, left: Expr, right: Expr, of: readonly ColumnName[]): Expr {
    return all(compare(op, left, right), ...(op === '!=' ? [this.there(of)] : []))
  }

  private withColumn(op: CompareOp, { column: name, byDay }: Extract<Side, { is: 'column' }>, right: Side): Expr {
    const kind = this.columns.kindOf(name)
    if (this.columns.writtenOf?.(name) && (right.is === 'text' || (right.is === 'number' && right.expr.kind === 'literal'))) {
      const said = this.withDigits(op, name, right.is === 'text' ? right.value : String((right.expr as Extract<Expr, { kind: 'literal' }>).value))
      if (said) return said
    }
    switch (right.is) {
      case 'number': {
        // SQL Server has 1 and 0 for yes and no
        if (kind === 'boolean' && (op === '==' || op === '!=') && right.expr.kind === 'literal' && (right.expr.value === '1' || right.expr.value === '0')) return this.truthOf({ is: 'column', column: name }, (op === '==') === (right.expr.value === '1'))
        // a text with digits is another thing than a number, and only the database knows what it makes of it
        return this.guarded(op, this.as(name, right.expr.kind === 'literal' && !right.expr.value.toString().includes('.') ? 'integer' : 'decimal'), right.expr, [name, ...right.of])
      }
      case 'text': {
        const isOrder = op !== '==' && op !== '!='
        const date = kind === undefined ? (isOrder ? dayIn(right.value) : null) : isDayKind(kind) ? dayIn(right.value) : null
        if (date !== null) return this.withDay(op, name, date, byDay === true)
        if (isOrder) throw new Untold('function', `${op} between two texts`)
        return this.guarded(op, this.as(name, 'text'), this.textValue(right.value), [name])
      }
      case 'day': return this.withDay(op, name, right.value, byDay === true)
      case 'today': {
        if (kind === 'moment' && !byDay && (op === '>' || op === '<=' || op === '==' || op === '!=')) this.notes.add('from_midnight', name.field)
        const of = this.as(name, 'date')
        if (right.plus === 0) return this.guarded(op, of, call('today'), [name])
        // "in the last 90 days" reads better with the day first
        return right.plus < 0 ? this.guarded(FLIPPED[op], call('days_between', of, call('today')), number(String(-right.plus))!, [name]) : this.guarded(op, call('days_between', call('today'), of), number(String(right.plus))!, [name])
      }
      case 'column': {
        const other = this.columns.kindOf(right.column)
        const known = kind ?? other
        if (kind === 'moment' && other === 'moment' && !(byDay && right.byDay)) throw new Untold('time_of_day')
        const use: ColumnKind = known ?? (op === '==' || op === '!=' ? 'text' : 'decimal')
        if (known === undefined && op !== '==' && op !== '!=') throw new Untold('does_not_fit', `nobody knows whether "${name.field}" holds days or numbers`)
        return this.guarded(op, this.as(name, use), this.as(right.column, use), [name, right.column])
      }
      case 'cut':
      case 'year': throw new Untold('function', 'date_trunc on both sides')
      default: throw new Untold('not_readable', 'two values of different kinds are compared')
    }
  }

  /** In SQL, a day beside a time is its first moment. In the map, a time counts by its day. */
  private withDay(op: CompareOp, name: ColumnName, value: string, byDay: boolean): Expr {
    const kind = this.columns.kindOf(name)
    const of = this.as(name, 'date')
    if (byDay || (kind === 'date' && !this.columns.isLearned(name)) || op === '>=' || op === '<') return this.guarded(op, of, day(value), [name])
    if (kind === undefined || kind === 'date') { this.notes.add('day_unknown', name.field); return this.guarded(op, of, day(value), [name]) }
    // only the very first moment of the day is on the other side now, and it is said
    if (op === '==' || op === '!=') throw new Untold('time_of_day')
    this.notes.add('from_midnight', name.field)
    return compare(op === '>' ? '>=' : '<', of, day(value))
  }

  private cut(op: CompareOp, { unit, column: name }: Extract<Side, { is: 'cut' }>, right: Side): Expr {
    const digits = this.columns.writtenOf?.(name) ? (right.is === 'text' ? right.value : right.is === 'number' && right.expr.kind === 'literal' ? String(right.expr.value) : null) : null
    const value = (digits === null ? null : monthOfDigits(digits)) ?? (right.is === 'day' ? right.value : right.is === 'text' ? dayIn(right.value) : null)
    if (value === null) throw new Untold('function', 'date_trunc')
    const of = this.as(name, 'date')
    const [first, next] = [firstOf(unit, value), nextOf(unit, value)]
    const isFirst = first === value
    const from = (one: string) => compare('>=', of, day(one))
    const before = (one: string) => compare('<', of, day(one))
    switch (op) {
      case '>=': return from(isFirst ? value : next)
      case '>': return from(next)
      case '<': return before(isFirst ? value : next)
      case '<=': return before(next)
      case '==': return isFirst ? (unit === 'day' ? compare('==', of, day(value)) : all(from(first), before(next))) : yes(false)
      case '!=': return isFirst ? any(before(first), from(next)) : this.there([name])
    }
  }

  side(sql: Sql): Side {
    const digits = sql.is === 'name' ? null : this.digits(sql)
    if (digits) { const { column: name, unit } = digits; return unit === 'day' ? { is: 'column', column: name, byDay: true } : unit === 'year' ? { is: 'year', column: name } : { is: 'cut', unit, column: name } }
    switch (sql.is) {
      case 'nothing': return { is: 'nothing' }
      case 'yes': return { is: 'yes', value: sql.value }
      case 'text': return { is: 'text', value: sql.text }
      case 'day': { const value = dayIn(sql.text); if (value === null) throw new Untold('not_readable', `"${sql.text}" is no day`); return { is: 'day', value } }
      case 'name':
      case 'hole': {
        const found = this.found(sql)
        if (found.is === 'number') throw new Untold('own_result')
        if (found.is === 'made') return this.into(found).side(found.tree)
        return found.is === 'cut' ? (found.unit === 'day' ? { is: 'column', column: found.column, byDay: true } : found) : { is: 'column', column: found.column }
      }
      case 'case':
      case 'call': {
        const cases = asCase(sql)
        if (cases) return { is: 'case', when: cases.when.map(({ on, then }) => ({ on, then: this.side(then) })), otherwise: this.side(cases.otherwise), names: this.names }
        return this.calledSide(sql as Extract<Sql, { is: 'call' }>)
      }
      case 'cast': return this.castSide(sql)
      case 'math': {
        // current_date - 30
        if (sql.op === '+' || sql.op === '-') {
          const [left, days] = [this.maybeToday(sql.left), daysIn(sql.right)]
          if (left && days !== null) return { is: 'today', plus: left.plus + (sql.op === '+' ? 1 : -1) * days }
        }
        return this.numberSide(sql)
      }
      case 'number':
      case 'minus': return this.numberSide(sql)
      case 'star': throw new Untold('not_readable', '"*" is no value')
      default: return { is: 'condition', sql, names: this.names }
    }
  }

  /** `REDAT / 100`, where days stand in REDAT as digits. */
  private digits(sql: Sql): DigitDay | null {
    return digitDay(sql, (name) => {
      const found = this.found(name)
      const written = found.is === 'column' ? this.columns.writtenOf?.(found.column) : undefined
      return written && found.is === 'column' ? { column: found.column, written } : null
    })
  }
  /** `REDAT >= 20260101`, and `ABGDAT = 0` of what has not left. Null: these digits say nothing of a day. */
  private withDigits(op: CompareOp, name: ColumnName, digits: string): Expr | null {
    const isNone = missing(this.as(name, 'date'))
    // no day is smaller than every day, and the nines are larger
    if (digits.trim() === '' || isNoDay(digits)) return op === '==' || (digits.startsWith('9') ? op === '>=' : op === '<=') ? isNone : op === '!=' || op === (digits.startsWith('9') ? '<' : '>') ? not(isNone) : null
    const value = dayOfDigits(digits)
    if (value !== null) return this.withDay(op, name, value, true)
    const first = op === '==' || op === '!=' ? null : firstAfter(digits)
    return first === null ? null : this.withDay(op === '>' || op === '>=' ? '>=' : '<', name, first, true)
  }

  private maybeToday(sql: Sql): { plus: number } | null {
    if (sql.is !== 'call' && sql.is !== 'math' && sql.is !== 'cast') return null
    if (sql.is === 'call' && !TODAY.has(sql.name)) return null
    try { const side = this.side(sql); return side.is === 'today' ? side : null } catch { return null }
  }

  private numberSide(sql: Sql): Side {
    const of: ColumnName[] = []
    return { is: 'number', expr: this.number(sql, of), of }
  }

  private calledSide(sql: Extract<Sql, { is: 'call' }>): Side {
    const { name, args } = sql
    const is = asCondition(sql)
    if (is) return { is: 'condition', sql: is, names: this.names }
    if (TODAY.has(name)) return { is: 'today', plus: 0 }
    if (NOW.has(name)) throw new Untold('time_of_day')
    if (DAY_OF.has(name) && args.length === 1) return this.asDay(this.side(args[0]!))
    if ((name === 'date_trunc' || (name === 'trunc' && args[1]?.is === 'text')) && args.length >= 2) {
      // BigQuery names the column first, and so does trunc(ordered_on, 'mm')
      const [first, second] = args as [Sql, Sql]
      const isUnitFirst = name !== 'trunc' && (first.is === 'text' || this.engine !== null)
      const word = wordIn(isUnitFirst ? first : second)
      const unit = unitOf(word)
      if (unit === null) throw new Untold('function', `date_trunc ${word}`.trim())
      const of = this.asDay(this.side(isUnitFirst ? second : first))
      if (of.is === 'column') return unit === 'day' ? of : { is: 'cut', unit, column: of.column }
      if (of.is === 'day') return { is: 'day', value: firstOf(unit, of.value) }
      throw new Untold('over_time')
    }
    if ((name === 'year' && args.length === 1) || ((name === 'extract' || name === 'date_part') && args.length === 2 && unitOf(wordIn(args[0])) === 'year')) {
      const of = this.asDay(this.side(args.at(-1)!))
      if (of.is !== 'column') throw new Untold('over_time')
      return { is: 'year', column: of.column }
    }
    // dateadd(day, -30, current_date), and date_sub(current_date, 30) of Databricks
    const isShort = args.length === 2 && /^date_?(?:add|sub)$/.test(name)
    if (isShort || ((name === 'dateadd' || name === 'date_add') && args.length === 3 && unitOf(wordIn(args[0])) === 'day')) {
      const [side, by] = [this.side(args[isShort ? 0 : 2]!), this.number(args[1]!.is === 'call' && args[1]!.name === 'interval' ? args[1]!.args[0]! : args[1]!, [])]
      const days = by.kind === 'literal' ? Number(by.value) * (name.endsWith('sub') ? -1 : 1) : Number.NaN
      if (!Number.isInteger(days) || Math.abs(days) > 99_999) throw new Untold('function', name)
      if (side.is === 'today') return { is: 'today', plus: side.plus + days }
      if (side.is === 'day') return { is: 'day', value: laterBy(side.value, days) }
      throw new Untold('function', name)
    }
    if (OR_ELSE.has(name) && args.length === 2) return { is: 'or_else', of: this.side(args[0]!), other: this.side(args[1]!) }
    if (SAME_LETTERS.has(name)) throw new Untold('any_case')
    return this.numberSide(sql)
  }

  /** A time that is cut to its day, or a text that is one. */
  private asDay(side: Side): Side {
    if (side.is === 'column') { this.as(side.column, 'date'); return { ...side, byDay: true } }
    if (side.is === 'text') { const value = dayIn(side.value); if (value !== null) return { is: 'day', value } }
    if (side.is === 'day' || side.is === 'today' || side.is === 'nothing') return side
    throw new Untold('function', 'date')
  }

  private castSide(sql: Extract<Sql, { is: 'cast' }>): Side {
    const type = sql.type.replace(/\(.*/, '')
    if (type === 'date') return this.asDay(this.side(sql.of))
    const of = this.side(sql.of)
    if (/^(?:timestamp|datetime)/.test(type)) {
      if (of.is === 'text') { const value = dayIn(of.value); if (value !== null) return { is: 'day', value } }
      if (of.is === 'day' || (of.is === 'column' && (this.columns.kindOf(of.column) === undefined || isDayKind(this.columns.kindOf(of.column))))) return of
      throw new Untold('changes_values', sql.type)
    }
    if (/^(?:varchar|text|string|char|character|nvarchar)/.test(type) && type === sql.type && (of.is === 'text' || (of.is === 'column' && this.columns.kindOf(of.column) === 'text'))) return of
    if (type === 'boolean' && (of.is === 'yes' || (of.is === 'column' && this.columns.kindOf(of.column) === 'boolean'))) return of
    return this.numberSide(sql)
  }

  /** The number of one row. `of` gets the columns without which there is none. */
  number(sql: Sql, of: ColumnName[]): Expr {
    switch (sql.is) {
      case 'number': { const value = number(sql.text); if (!value) throw new Untold('not_readable', sql.text); return value }
      case 'minus': return minus(this.number(sql.of, of))
      case 'math': {
        // one day less another one is the number of days between them in PostgreSQL and others
        if (sql.op === '-' && this.isDay(sql.left) && this.isDay(sql.right)) return this.calledNumber({ is: 'call', name: 'datediff', args: [{ is: 'text', text: 'day' }, sql.right, sql.left] }, of)
        const left = this.number(sql.left, of)
        // the map divides by nothing where SQL would stop
        const right = this.number(sql.op === '/' ? this.divisor(sql.right) : sql.right, of)
        if (sql.op === '/' && this.engine === null && this.isWhole(left) && this.isWhole(right)) this.notes.add('whole_division')
        return math(sql.op, left, right)
      }
      case 'name':
      case 'hole': {
        const found = this.found(sql)
        if (found.is === 'number') throw new Untold('own_result')
        if (found.is === 'made') return this.into(found).number(found.tree, of)
        if (found.is === 'cut') throw new Untold('no_number')
        const kind = this.columns.kindOf(found.column)
        if (kind !== undefined && !isNumberKind(kind)) throw new Untold(isDayKind(kind) ? 'no_number' : 'does_not_fit', isDayKind(kind) ? undefined : `"${found.column.field}" is no number in its table`)
        of.push(found.column)
        return this.as(found.column, 'decimal')
      }
      case 'cast': {
        const inside = this.number(sql.of, of)
        const [, type, , after] = /^([a-z0-9 ]+)(?:\((\d+)(?:,(\d+))?\))?$/.exec(sql.type) ?? []
        if (type === undefined || !/^(?:decimal|numeric|number|float\d*|double(?: precision)?|real|money|bignumeric|(?:big|small|tiny)?int(?:eger)?\d*|signed)$/.test(type)) throw new Untold('changes_values', sql.type)
        // decimal(18) has no place behind the point, and so has int: each row is rounded
        const isWhole = /int|signed/.test(type) || (/^(?:decimal|numeric|number)$/.test(type) && (after === undefined ? sql.type.includes('(') || type !== 'numeric' || cutsDecimals(this.engine) : after === '0'))
        if ((isWhole || (after !== undefined && after !== '0')) && !this.isWhole(inside)) {
          if (isWhole || Number(after) < 4) throw new Untold('changes_values', sql.type)
        }
        return inside
      }
      case 'call': if (asCase(sql)) throw new Untold('changes_values', 'case'); return this.calledNumber(sql, of)
      case 'case': throw new Untold('changes_values', 'case')
      case 'text':
      case 'day':
      case 'yes':
      case 'nothing': throw new Untold('no_number')
      case 'star': throw new Untold('not_readable', '"*" is no value')
      default: throw new Untold('not_readable', 'a condition stands where a number has to be')
    }
  }

  /** A column with days, and not with times: their difference would be hours and minutes too. */
  private isDay(sql: Sql): boolean {
    if (sql.is === 'cast') return sql.type === 'date'
    if (sql.is === 'call') return TODAY.has(sql.name)
    if (sql.is !== 'name') return false
    const found = this.found(sql)
    // 20261104 less 20261001 is 103, and no number of days
    return found.is === 'column' && this.columns.kindOf(found.column) === 'date' && this.columns.writtenOf?.(found.column) === undefined
  }

  /** `nullif(b, 0)` under a fraction says what the map does by itself. */
  divisor(sql: Sql): Sql {
    if (sql.is === 'cast' && sql.of.is === 'call') return { ...sql, of: this.divisor(sql.of) }
    if (sql.is === 'call' && sql.name === 'nullif' && sql.args.length === 2 && sql.args[1]!.is === 'number' && Number(sql.args[1].text) === 0) return sql.args[0]!
    return sql.is === 'call' && sql.name === 'nullifzero' && sql.args.length === 1 ? sql.args[0]! : sql
  }

  private isWhole(expr: Expr): boolean {
    if (expr.kind === 'literal') return expr.type === 'whole'
    if (expr.kind === 'reference' && expr.reference.root === 'row') return this.columns.kindOf({ table: expr.reference.path[0]!, field: expr.reference.path[1]! }) === 'integer'
    if (expr.kind === 'minus') return this.isWhole(expr.of)
    return expr.kind === 'math' && expr.op !== '/' && this.isWhole(expr.left) && this.isWhole(expr.right)
  }

  private calledNumber(sql: Extract<Sql, { is: 'call' }>, of: ColumnName[]): Expr {
    const { name, args } = sql
    if (/^(?:datediff|date_diff|timestampdiff)$/.test(name)) {
      const isDay = (arg: Sql | undefined) => unitOf(wordIn(arg)) === 'day'
      const [from, to] = args.length === 3 && isDay(args[0]) ? [args[1]!, args[2]!] : args.length === 2 && this.engine === 'databricks' ? [args[1]!, args[0]!] : args.length === 3 && isDay(args[2]) ? [args[1]!, args[0]!] : [null, null]
      if (from === null || to === null) throw new Untold('function', name)
      const days = [from, to].map((one) => {
        const side = this.asDay(this.side(one))
        if (side.is === 'day') return day(side.value)
        if (side.is === 'today' && side.plus === 0) return call('today')
        if (side.is !== 'column') throw new Untold('function', name)
        of.push(side.column)
        return this.as(side.column, 'date')
      })
      return call('days_between', ...days)
    }
    if (name === 'nullif' || name === 'nullifzero' || OR_ELSE.has(name) || name === 'zeroifnull') throw new Untold('changes_values', name)
    if (OVER_ROWS.test(name)) throw new Untold('by_group')
    throw new Untold('function', name)
  }
}
