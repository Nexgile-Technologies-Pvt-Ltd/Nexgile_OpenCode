/**
 * From SQL with sums and counts to the formula of a number. Each function of it gets the condition of its rows, and what all of them have in common
 * becomes the `where` of the number later (`../formula.ts`).
 */
import type { Expr, Share } from '@nexgile/agent-spec/expr'
import { MIDDLE } from '@nexgile/agent-spec/meanings'
import type { Columns, Found, Names, Notes } from '../scope.ts'
import { hasDivision, isSum } from '../formula.ts'
import { all, any, call, column, columnName, count, isYes, math, minus, not, number, placeAmong, shareOf, ZERO, type ColumnName } from '../tree.ts'
import { Untold } from '../why.ts'
import { partsIn, type Sql } from './parse.ts'
import { asCase, cutsDecimals, OR_ELSE, Rows, type Engine } from './rows.ts'

/** One value of a row with the rows for which it counts. A value of null is left out, as every function of SQL does. */
interface Piece {
  value: Sql
  /** Besides its own columns, these have to be filled. */
  when: Expr
  sign: 1 | -1
}

const AVERAGE: ReadonlySet<string> = new Set(['avg', 'average', 'mean', 'try_avg'])
const SUM: ReadonlySet<string> = new Set(['sum', 'try_sum'])
/** The value first, and its share behind it. */
const PLACES: ReadonlySet<string> = new Set(['percentile', 'quantile', 'quantile_cont', 'approx_percentile', 'percentile_approx', 'approx_quantile'])
/** Functions over many rows that no formula of the map has. */
const OTHER_FUNCTIONS = /^(?:median|percentile|approx|quantile|stddev|std|var|corr|covar|regr|mode|skew|kurtosis|any_value|first|last|hll|max_by|min_by|arg_max|arg_min|bool_|every|bit_)/
const LISTS = /^(?:array_agg|string_agg|listagg|group_concat|collect_|list$|json_agg|object_agg|top)/

export class Formula {
  private readonly rows: Rows
  private readonly names: Names<Sql>
  private readonly notes: Notes
  /** The table whose rows count when a formula names no column: `count(*)`. */
  private readonly table: string

  constructor(table: string, names: Names<Sql>, columns: Columns, notes: Notes, engine: Engine | null = null) {
    this.table = table
    this.names = names
    this.notes = notes
    this.rows = new Rows(names, columns, notes, engine)
  }

  condition(sql: Sql): Expr { return this.rows.condition(sql) }

  /** The formula of a whole expression: `sum(a) / nullif(count(*), 0)`. */
  outside(sql: Sql, when: Expr): Expr {
    switch (sql.is) {
      case 'number': { const value = number(sql.text); if (!value) throw new Untold('not_readable', sql.text); return value }
      case 'minus': return minus(this.outside(sql.of, when))
      case 'math':
        if (sql.op === '/' && this.rows.engine === null && this.isWhole(sql.left) && this.isWhole(sql.right)) this.notes.add('whole_division')
        return math(sql.op, this.outside(sql.left, when), this.outside(sql.op === '/' ? this.rows.divisor(sql.right) : sql.right, when))
      case 'name':
      case 'hole': {
        const found: Found<Sql> = sql.is === 'name' ? this.names.find(sql.parts.map(({ text }) => text), false) : this.names.hole ? this.names.hole(sql.at, false) : (() => { throw new Untold('macro') })()
        if (found.is === 'number') return withCondition(found.formula, when)
        throw new Untold('not_readable', `"${sql.is === 'name' ? sql.parts.map(({ text }) => text).join('.') : 'a field'}" has another value in each row, and nothing says what to make of them`)
      }
      case 'cast': {
        if (/^(?:numeric|float\d*|double(?: precision)?|real|money)$/.test(sql.type) && (!cutsDecimals(this.rows.engine) || sql.type !== 'numeric')) return this.outside(sql.of, when)
        // without a size it has all digits in some databases, and none behind the point in others
        if (/^(?:decimal|numeric|number)$/.test(sql.type)) { this.notes.add('rounded', cutsDecimals(this.rows.engine) ? '0 places' : '0 places in some databases'); return this.outside(sql.of, when) }
        const places = /^(?:decimal|numeric|number)\(\d+,(\d+)\)$/.exec(sql.type)?.[1] ?? (/^(?:big|small|tiny)?int|^decimal\(\d+\)$|^numeric\(\d+\)$/.test(sql.type) ? '0' : null)
        if (places === null) throw new Untold('no_number')
        this.notes.add('rounded', `${places} places`)
        return this.outside(sql.of, when)
      }
      case 'call': return this.called(sql, when)
      case 'case': throw new Untold('own_result')
      case 'text':
      case 'day':
      case 'yes':
      case 'nothing': throw new Untold('no_number')
      default: throw new Untold('not_readable', 'a condition stands where a number has to be')
    }
  }

  /** `count(*) / count(*)` is 0 or 1 in some databases, and `count(*) * 1.0 / count(*)` is not. */
  private isWhole(sql: Sql): boolean {
    switch (sql.is) {
      case 'number': return /^\d+$/.test(sql.text)
      case 'minus': return this.isWhole(sql.of)
      case 'math': return this.isWhole(sql.left) && this.isWhole(sql.right)
      case 'cast': return /^(?:big|small|tiny)?int/.test(sql.type)
      case 'case': return [...sql.when.map(({ then }) => then), sql.otherwise].every((value) => value.is === 'nothing' || this.isWhole(value))
      case 'name': {
        const found = this.names.find(sql.parts.map(({ text }) => text), false)
        return found.is === 'number' ? this.isWholeNumber(found.formula) : found.is === 'column' ? this.rows.columns.kindOf(found.column) === 'integer' : false
      }
      case 'call': return /^count/.test(sql.name) || (/^(?:sum|min|max|nullif|coalesce|ifnull|nvl|zeroifnull|abs)$/.test(sql.name) && sql.args.every((arg) => this.isWhole(arg)))
      default: return false
    }
  }
  private isWholeNumber(formula: Expr): boolean {
    switch (formula.kind) {
      case 'literal': return formula.type === 'whole'
      case 'reference': { const name = columnName(formula); return name !== null && this.rows.columns.kindOf(name) === 'integer' }
      case 'minus': return this.isWholeNumber(formula.of)
      case 'math': return formula.op !== '/' && this.isWholeNumber(formula.left) && this.isWholeNumber(formula.right)
      case 'call': return formula.name.startsWith('count') || (formula.name !== 'average' && formula.name !== 'percentile' && this.isWholeNumber(formula.args[0]!))
      default: return false
    }
  }

  private called(sql: Extract<Sql, { is: 'call' }>, before: Expr): Expr {
    const { name, args, isDistinct, only } = sql
    const when = only ? all(before, this.condition(only)) : before
    const [first, second, third] = args
    /** What counts in each row, with the formulas of its fields in it. */
    const each = () => this.rows.whole(first!)
    if (SUM.has(name) && args.length === 1 && !isDistinct) return this.sum(each(), when)
    if (AVERAGE.has(name) && args.length === 1 && !isDistinct) return this.average(each(), when)
    if (name === 'count') {
      if (args.length === 0 || (first!.is === 'star' && first!.of === undefined)) return count(when, this.own())
      if (args.length > 1) return this.no('count over several fields')
      if (first!.is === 'star') return this.no(`count(${first!.of}.*)`)
      const one = each()
      return isDistinct ? this.different(one, when) : count(all(when, this.there(one)), this.tableIn(one))
    }
    if (/^(?:count_if|countif)$/.test(name) && args.length === 1) { const one = each(); return count(all(when, this.condition(one)), this.tableIn(one)) }
    if (name === 'sum_if' || name === 'sumif') return args.length === 2 ? this.sum(each(), all(when, this.condition(second!))) : this.no(name)
    if ((name === 'min' || name === 'max') && args.length === 1) return this.end(name, each(), when)
    if (!isDistinct) {
      const among = placeIn(sql)
      if (among) {
        if (name.includes('approx')) this.notes.add('estimated')
        const pieces = [...this.pieces(this.rows.whole(among.of), when)].filter(({ value }) => value.is !== 'nothing')
        const [only] = pieces
        if (pieces.length !== 1) throw new Untold('changes_values', 'case')
        const each = this.rows.number(only!.value, [])
        return placeAmong(among.share, only!.sign === 1 ? each : minus(each), only!.when)
      }
    }
    if ((name === 'measure' || name === 'agg') && args.length === 1) {
      const asked = first!.is === 'name' ? first!.parts.map(({ text }) => text) : null
      if (asked && this.names.find(asked, false).is !== 'number') throw new Untold('not_in_file', asked.join('.'))
      return this.outside(first!, when)
    }
    if (name === 'div0' || name === 'div0null') { this.notes.add('zero_instead'); return this.divided(args, when, name) }
    if (name === 'try_divide' || name === 'safe_divide') return this.divided(args, when, name)
    if (name === 'round' || name === 'truncate' || name === 'ceil' || name === 'floor') {
      if (name !== 'round' || !first || (second && second.is !== 'number') || third) return this.no(name)
      this.notes.add('rounded', `${second?.is === 'number' ? second.text : '0'} places`)
      return this.outside(first, when)
    }
    if ((OR_ELSE.has(name) && args.length === 2 && second!.is === 'number' && Number(second!.text) === 0) || (name === 'zeroifnull' && args.length === 1)) {
      const inside = this.outside(first!, when)
      // the sum of nothing is 0 in the map too
      if (!isSum(inside)) this.notes.add(hasDivision(inside) ? 'zero_instead' : 'empty_is_zero')
      return inside
    }
    if (name === 'nullif' || name === 'nullifzero') throw new Untold('own_result')
    if (asCase(sql)) throw new Untold('own_result')
    if (LISTS.test(name)) throw new Untold('list')
    if (OTHER_FUNCTIONS.test(name)) throw new Untold('function', name)
    return this.no(name)
  }

  private no(name: string): never { throw new Untold('function', name) }

  private divided(args: readonly Sql[], when: Expr, name: string): Expr {
    return args.length === 2 ? math('/', this.outside(args[0]!, when), this.outside(this.rows.divisor(args[1]!), when)) : this.no(name)
  }

  /** What a value is made of: the branches of a `case`, and the parts of a sum where one of them counts as 0 when it is missing. */
  private *pieces(sql: Sql, when: Expr): Generator<Piece> {
    const { rows } = this
    if (sql.is === 'minus') { for (const piece of this.pieces(sql.of, when)) yield { ...piece, sign: -piece.sign as 1 | -1 }; return }
    if (sql.is === 'cast' && asCase(sql.of) && /^(?:decimal|numeric|float\d*|double(?: precision)?|real|(?:big|small|tiny)?int(?:eger)?)$/.test(sql.type)) return yield* this.pieces(sql.of, when)
    const cases = asCase(sql)
    if (cases) {
      const before: Expr[] = []
      for (const { on, then } of cases.when) {
        const is = rows.condition(on)
        yield* this.pieces(then, all(when, ...before, is))
        before.push(not(is))
      }
      return yield* this.pieces(cases.otherwise, all(when, ...before))
    }
    if (sql.is === 'call' && ((OR_ELSE.has(sql.name) && sql.args.length === 2) || (sql.name === 'zeroifnull' && sql.args.length === 1))) {
      const [value, other = { is: 'number', text: '0' } as Sql] = sql.args as [Sql, Sql?]
      yield* this.pieces(value, when)
      return yield* this.pieces(other, all(when, not(this.there(value))))
    }
    // `coalesce(nullif(rate, 0), 1)`: a row with 0 has no value
    const wanted = givesNothing(sql)
    if (wanted) return yield* this.pieces(wanted.of, all(when, not(rows.condition(wanted.is))))
    // amount * case when … end
    if (sql.is === 'math' && (sql.op === '*' || sql.op === '/') && holdsCase(sql.left) !== holdsCase(sql.right) && !(sql.op === '/' && holdsCase(sql.right))) {
      const isLeft = holdsCase(sql.left)
      for (const piece of this.pieces(isLeft ? sql.left : sql.right, when)) {
        yield { ...piece, value: piece.value.is === 'nothing' ? piece.value : isLeft ? { ...sql, left: piece.value } : { ...sql, right: piece.value } }
      }
      return
    }
    // coalesce(a, 0) + b: a row without b has no value, one without a has
    if (sql.is === 'math' && (sql.op === '+' || sql.op === '-') && (holdsCase(sql.left) || holdsCase(sql.right))) {
      const [left, right] = [this.there(sql.left), this.there(sql.right)]
      yield* this.pieces(sql.left, all(when, right))
      for (const piece of this.pieces(sql.right, all(when, left))) yield { ...piece, sign: (sql.op === '-' ? -piece.sign : piece.sign) as 1 | -1 }
      return
    }
    yield { value: sql, when, sign: 1 }
  }

  /** The table whose rows are counted when no column says it. */
  private own(): string { if (this.table === '') throw new Untold('not_readable', 'nothing says whose rows count'); return this.table }

  /** The table of the first column in it: `count(orders.id)` counts orders, whoever holds the number. */
  private tableIn(sql: Sql): string {
    for (const part of partsIn(sql)) {
      if (part.is !== 'name' && part.is !== 'hole') continue
      const found = this.rows.found(part)
      if (found.is === 'column' || found.is === 'cut') return found.column.table
    }
    return this.own()
  }

  /** True where a value is there. */
  private there(sql: Sql): Expr {
    const { rows } = this
    if (sql.is === 'nothing') return not(all())
    if (sql.is === 'number' || sql.is === 'text' || sql.is === 'day' || sql.is === 'yes' || sql.is === 'star') return all()
    if (sql.is === 'name' || sql.is === 'hole') {
      const found = rows.found(sql)
      if (found.is === 'made') return this.there(rows.whole(sql))
      if (found.is === 'number') throw new Untold('own_result')
      return rows.there([found.column])
    }
    if (sql.is === 'minus' || sql.is === 'cast') return this.there(sql.of)
    if (sql.is === 'math') return all(this.there(sql.left), this.there(sql.right))
    const cases = asCase(sql)
    if (cases) {
      const before: Expr[] = []
      const ways = cases.when.map(({ on, then }) => { const is = rows.condition(on); const way = all(...before, is, this.there(then)); before.push(not(is)); return way })
      return any(...ways, all(...before, this.there(cases.otherwise)))
    }
    if (sql.is === 'call' && OR_ELSE.has(sql.name)) return any(...sql.args.map((arg) => this.there(arg)))
    const wanted = givesNothing(sql)
    if (wanted) return all(this.there(wanted.of), not(rows.condition(wanted.is)))
    if (sql.is === 'call' && sql.name === 'zeroifnull') return all()
    if (sql.is === 'call') { const of: ColumnName[] = []; rows.number(sql, of); return rows.there(of) }
    // a condition: it is missing when nobody knows
    return any(rows.condition(sql, true), rows.condition(sql, false))
  }

  private sum(sql: Sql, when: Expr): Expr {
    let whole: Expr = ZERO
    for (const { value, when: own, sign } of this.pieces(sql, when)) {
      if (value.is === 'nothing' || isNought(value) || isYes(own, false)) continue
      if (value.is === 'yes' || isCondition(value)) throw new Untold('no_number')
      const of: ColumnName[] = []
      const each = this.rows.number(value, of)
      const part = of.length === 0 ? math('*', each, count(own, this.tableIn(sql))) : call('sum', each, ...(isYes(own, true) ? [] : [own]))
      whole = math(sign === 1 ? '+' : '-', whole, part)
    }
    return whole
  }

  private average(sql: Sql, when: Expr): Expr {
    const pieces = [...this.pieces(sql, when)].filter(({ value }) => value.is !== 'nothing')
    const [only] = pieces
    if (pieces.length === 1 && only!.sign === 1) {
      const of: ColumnName[] = []
      const each = this.rows.number(only!.value, of)
      if (of.length > 0) return call('average', each, ...(isYes(only!.when, true) ? [] : [only!.when]))
    }
    return math('/', this.sum(sql, when), count(all(when, this.there(sql)), this.tableIn(sql)))
  }

  /** The smallest or the largest one. Of a day it is a day, and no number. */
  private end(name: 'min' | 'max', sql: Sql, when: Expr): Expr {
    const pieces = [...this.pieces(sql, when)].filter(({ value }) => value.is !== 'nothing')
    const [only] = pieces
    if (pieces.length !== 1 || only!.sign !== 1) throw new Untold('changes_values', 'case')
    return call(name, this.rows.number(only!.value, []), ...(isYes(only!.when, true) ? [] : [only!.when]))
  }

  private different(sql: Sql, when: Expr): Expr {
    const pieces = [...this.pieces(sql, when)].filter(({ value }) => value.is !== 'nothing')
    const [only] = pieces
    if (pieces.length !== 1 || (only!.value.is !== 'name' && only!.value.is !== 'hole')) throw new Untold('changes_values', 'count(distinct …)')
    const found = this.rows.found(only!.value as Extract<Sql, { is: 'name' | 'hole' }>)
    if (found.is !== 'column') throw new Untold('changes_values', 'count(distinct …)')
    return differentIn(found.column, only!.when, this.rows.columns, this.notes)
  }
}

/** The value whose place among all is wanted. `percentile_disc` takes one of the values itself, and a formula of the map lies between two of them, so it is none. */
function placeIn({ name, args }: Extract<Sql, { is: 'call' }>): { of: Sql; share: Share } | null {
  const [first, second, third] = args
  if (name === 'median' && args.length === 1) return { of: first!, share: MIDDLE }
  const [of, share, isLargestFirst] = name === 'percentile_cont' && second !== undefined ? [second, first!, third !== undefined] : PLACES.has(name) && args.length === 2 ? [first!, second!, false] : []
  const at = share?.is === 'number' ? shareOf(share.text, isLargestFirst) : null
  return of && at ? { of, share: at } : null
}

/** `0`, and `0 * c`: a row without a value is none, and every other one gives nothing. */
const isNought = (sql: Sql): boolean => (sql.is === 'number' ? Number(sql.text) === 0 : sql.is === 'minus' || sql.is === 'cast' ? isNought(sql.of) : sql.is === 'math' && sql.op === '*' && (isNought(sql.left) || isNought(sql.right)))

export function differentIn(name: ColumnName, when: Expr, columns: Columns, notes: Notes): Expr {
  const kind = columns.kindOf(name)
  if (kind === 'moment') throw new Untold('time_of_day')
  if (kind === undefined) columns.learn(name, 'text')
  if (kind === 'text' && columns.canBeMissing(name)) notes.add('blank_text', name.field)
  return call('count_different', column(name.table, name.field), ...(isYes(when, true) ? [] : [when]))
}

const isCondition = ({ is }: Sql): boolean => is === 'compare' || is === 'logic' || is === 'not' || is === 'in' || is === 'between' || is === 'missing' || is === 'truth' || is === 'like'

/** `nullif(rate, 0)`: nothing where it is this number. */
function givesNothing(sql: Sql): { of: Sql; is: Sql } | null {
  if (sql.is !== 'call' || sql.name !== 'nullif' || sql.args.length !== 2 || sql.args[1]!.is !== 'number') return null
  return { of: sql.args[0]!, is: { is: 'compare', op: '==', left: sql.args[0]!, right: sql.args[1]! } as Sql }
}

/** A `case` or a `coalesce` stands somewhere in it, outside of any other function. */
function holdsCase(sql: Sql): boolean {
  if (asCase(sql)) return true
  if (sql.is === 'call') return OR_ELSE.has(sql.name) || sql.name === 'zeroifnull' || givesNothing(sql) !== null
  if (sql.is === 'minus' || sql.is === 'cast') return holdsCase(sql.of)
  return sql.is === 'math' && (holdsCase(sql.left) || holdsCase(sql.right))
}

/** A formula over fewer rows: each of its functions gets one more condition. */
export function withCondition(formula: Expr, when: Expr): Expr {
  if (isYes(when, true)) return formula
  switch (formula.kind) {
    case 'minus': return minus(withCondition(formula.of, when))
    case 'math': return math(formula.op, withCondition(formula.left, when), withCondition(formula.right, when))
    case 'call': {
      const at = formula.name === 'count' ? 0 : 1
      const both = formula.args[at] ? all(formula.args[at], when) : when
      if (isYes(both, false) && (formula.name === 'sum' || formula.name.startsWith('count'))) return ZERO
      return { ...formula, args: [...formula.args.slice(0, at), ...(isYes(both, true) ? [] : [both])] }
    }
    default: return formula
  }
}
