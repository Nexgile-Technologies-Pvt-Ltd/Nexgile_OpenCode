/**
 * A formula of a company that takes an amount times the rate of its row, and says itself what an invoice in the currency of the company is worth: `amount * coalesce(nullif(kurs, 0), 1)`, or
 * `case when currency = 'EUR' then amount else amount * kurs end`. In the map the field says that it is a rate, and there such a row has the rate 1 whatever stands in it. So both halves are one sum.
 */
import type { CompareOp, Expr } from '@nexgile/agent-spec/expr'
import type { ObjectField } from '@nexgile/agent-spec/schema'
import { all, bare, call, columnName, columnsOf, everyPart, math, minus, partsOf, same, type ColumnName } from './tree.ts'

/** One side of a rate: a currency, or the column that names it. */
type Side = string | ColumnName
export interface RateOfRow { from: Side; to: Side }
/** Null: this column is no rate. */
export type RateOfColumn = (name: ColumnName) => RateOfRow | null

/** `amount * kurs`: the amount alone, and its rate. Null: it has none, or more than one. */
function withoutRate(expr: Expr, rateOf: RateOfColumn): { amount: Expr; rate: ColumnName; of: RateOfRow } | null {
  if (expr.kind !== 'math' || (expr.op !== '*' && expr.op !== '/')) return null
  const [left, right] = [columnName(expr.left), columnName(expr.right)]
  const own = right && rateOf(right)
  const other = expr.op === '*' && left ? rateOf(left) : null
  if (own && other) return null
  if (own) return { amount: expr.left, rate: right!, of: own }
  if (other) return { amount: expr.right, rate: left!, of: other }
  const [inLeft, inRight] = [withoutRate(expr.left, rateOf), expr.op === '*' ? withoutRate(expr.right, rateOf) : null]
  if (inLeft && inRight) return null
  return inLeft ? { ...inLeft, amount: math(expr.op, inLeft.amount, expr.right) } : inRight && { ...inRight, amount: math('*', expr.left, inRight.amount) }
}

const keyOf = ({ table, field }: ColumnName): string => JSON.stringify([table, field])
/** What stands in a row, by column. Undefined: nothing stands there. */
type Row = ReadonlyMap<string, string | number | undefined>
const COMPARES: Readonly<Record<CompareOp, (one: string | number, other: string | number) => boolean>> = {
  '==': (one, other) => one === other, '!=': (one, other) => one !== other, '<': (one, other) => one < other, '<=': (one, other) => one <= other, '>': (one, other) => one > other, '>=': (one, other) => one >= other,
}
/** Whether a condition about these columns holds in a row. Null: it says something else. */
function holdsIn(expr: Expr, row: Row): boolean | null {
  const valueOf = (one: Expr): { is: string | number | undefined } | null => {
    const name = columnName(one)
    if (name !== null) return row.has(keyOf(name)) ? { is: row.get(keyOf(name)) } : null
    return one.kind !== 'literal' ? null : one.type === 'text' ? { is: String(one.value) } : one.type === 'whole' || one.type === 'decimal' ? { is: Number(one.value) } : null
  }
  switch (expr.kind) {
    case 'literal': return expr.type === 'boolean' ? expr.value === true : null
    case 'not': { const of = holdsIn(expr.of, row); return of === null ? null : !of }
    case 'logic': {
      const [left, right] = [holdsIn(expr.left, row), holdsIn(expr.right, row)]
      return left === null || right === null ? null : expr.op === 'and' ? left && right : left || right
    }
    case 'compare': {
      const [left, right] = [valueOf(expr.left), valueOf(expr.right)]
      if (left === null || right === null) return null
      return left.is === undefined || right.is === undefined ? expr.op === '!=' && left.is !== right.is : typeof left.is === typeof right.is ? COMPARES[expr.op](left.is, right.is) : null
    }
    case 'call': {
      const first = expr.args[0] ? valueOf(expr.args[0]) : null
      if (first === null) return null
      if (expr.name === 'is_missing') return first.is === undefined
      if (expr.name !== 'one_of') return null
      const others = expr.args.slice(1).map(valueOf)
      return others.some((one) => one === null) ? null : others.some((one) => one!.is === first.is)
    }
    default: return null
  }
}

/** Each row counts in one of the two halves: as it stands where both currencies are the same, and with its rate where they are not. */
function areHalves(plain: Expr, changed: Expr, { rate, of }: { rate: ColumnName; of: RateOfRow }): boolean {
  const said = [plain, changed].flatMap((one) => [...everyPart(one)].flatMap((part) => (part.kind === 'literal' && part.type === 'text' ? [String(part.value)] : [])))
  // where each company has its own one, the condition has to fit for all of them
  const fixed = [of.from, of.to].find((one) => typeof one === 'string')
  const counts = (home: string, currency: string, worth: number | undefined): [boolean, boolean] | null => {
    const row = new Map<string, string | number | undefined>([[keyOf(rate), worth]])
    // the foreign one is where the map has a column for it, and the own one may have a column too
    const [foreign, own] = typeof of.from === 'string' ? [of.to, of.from] : [of.from, of.to]
    if (typeof foreign !== 'string') row.set(keyOf(foreign), currency)
    if (typeof own !== 'string') row.set(keyOf(own), home)
    const [inPlain, inChanged] = [holdsIn(plain, row), holdsIn(changed, row)]
    // an amount times nothing is nothing, and no sum counts it
    return inPlain === null || inChanged === null ? null : [inPlain, inChanged && worth !== undefined]
  }
  const all = [...new Set(['EUR', 'USD', 'JPY', ...said])]
  return (fixed === undefined ? all : [fixed]).every((home) =>
    all.every((one) => one === home || [0.5, 1.5, 150].every((worth) => { const found = counts(home, one, worth); return found !== null && !found[0] && found[1] }))
    // a row without any rate may count in none: a query that asks for 0 alone has not thought of it
    && [0, 1, undefined].every((worth) => { const found = counts(home, home, worth); return found !== null && (worth === undefined ? !(found[0] && found[1]) : found[0] !== found[1]) }))
}

interface Half { sign: 1 | -1; expr: Expr }
function oneSum(plain: Expr, changed: Expr, rateOf: RateOfColumn): Expr | null {
  if (![plain, changed].every((one) => one.kind === 'call' && one.name === 'sum')) return null
  const [[amount, when = all()], [value, other = all()]] = [(plain as { args: Expr[] }).args, (changed as { args: Expr[] }).args] as [[Expr, Expr?], [Expr, Expr?]]
  const found = withoutRate(value, rateOf)
  if (found === null || !same(found.amount, amount)) return null
  const [mine, its] = [partsOf(when), partsOf(other)]
  const both = new Set(mine.map(bare).filter((one) => its.some((part) => bare(part) === one)))
  const rest = (parts: readonly Expr[]): Expr => all(...parts.filter((part) => !both.has(bare(part))))
  if (!areHalves(rest(mine), rest(its), found)) return null
  const common = mine.filter((part) => both.has(bare(part)) && !(part.kind === 'literal' && part.value === true))
  return call('sum', value, ...(common.length === 0 ? [] : [all(...common)]))
}

/** The same formula with one sum wherever two halves of it say what the rate of a row is worth. Any other formula stays as it is. */
export function withRateOfRow(expr: Expr, rateOf: RateOfColumn): Expr {
  if (!columnsOf(expr).some((name) => rateOf(name) !== null)) return expr
  const halves = (one: Expr, sign: 1 | -1): Half[] => {
    if (one.kind === 'minus') return halves(one.of, -sign as 1 | -1)
    if (one.kind === 'math' && (one.op === '+' || one.op === '-')) return [...halves(one.left, sign), ...halves(one.right, (one.op === '-' ? -sign : sign) as 1 | -1)]
    return [{ sign, expr: withRateOfRow(one, rateOf) }]
  }
  if (expr.kind === 'math' && (expr.op === '*' || expr.op === '/')) return math(expr.op, withRateOfRow(expr.left, rateOf), withRateOfRow(expr.right, rateOf))
  if (expr.kind !== 'minus' && expr.kind !== 'math') return expr
  const left = halves(expr, 1)
  const made: Half[] = []
  while (left.length > 0) {
    const one = left.shift()!
    const at = left.findIndex((other) => other.sign === one.sign && (oneSum(one.expr, other.expr, rateOf) ?? oneSum(other.expr, one.expr, rateOf)) !== null)
    if (at < 0) { made.push(one); continue }
    const [other] = left.splice(at, 1)
    made.push({ sign: one.sign, expr: (oneSum(one.expr, other!.expr, rateOf) ?? oneSum(other!.expr, one.expr, rateOf))! })
  }
  const [first, ...more] = made
  return more.reduce((whole, one) => math(one.sign === 1 ? '+' : '-', whole, one.expr), first!.sign === 1 ? first!.expr : minus(first!.expr))
}

/** What the fields of a table say of a rate. `columnOf`: how the formula calls one of its fields. */
export function rateOfField(field: ObjectField | undefined, fields: Readonly<Record<string, ObjectField>>, columnOf: (name: string) => ColumnName): RateOfRow | null {
  if (field?.type !== 'string' || field.rate === undefined) return null
  const side = (one: string): Side => (Object.hasOwn(fields, one) ? columnOf(one) : one)
  return { from: side(field.rate.from), to: side(field.rate.to) }
}
