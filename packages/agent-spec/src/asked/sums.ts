/**
 * What a small model writes again and again in place of a number of the company, also after it was told not to (PRV-7, #2515). Where the two can only mean the same, a program takes the number: it was
 * approved, it needs no second way of counting, and nobody has to ask once more.
 */
import type { Askable, AskableAcross, AskableNumber, AskableTable } from './askable.ts'
import { parseExpression } from '../expr/parse.ts'
import type { Expr } from '../expr/tree.ts'
import { FUNCTIONS, MEASURES } from './functions.ts'
import { calledIn, insideAll } from './numbers.ts'
import type { AskedExpr, AskedItem, AskedQuery } from './parse.ts'
import { DAY_PARTS, isOwnSpan, numbersOfRows } from './rows.ts'
import { wordOf } from './scope.ts'

type Call = Extract<AskedExpr, { kind: 'call' }>
type Name = Extract<AskedExpr, { kind: 'name' }>
/** Sums and counts of rows, what they are together, and a fixed part of it: added up over the lines they give the whole. A share, an average and how many different ones there are do not. */
function addsUp(expr: Expr): boolean {
  if (expr.kind === 'call') return expr.name === 'sum' || expr.name === 'count'
  if (expr.kind === 'minus') return addsUp(expr.of)
  if (expr.kind !== 'math') return false
  const { op, left, right } = expr
  return op === '+' || op === '-' ? addsUp(left) && addsUp(right) : (addsUp(left) && right.kind === 'literal') || (op === '*' && left.kind === 'literal' && addsUp(right))
}

const tablesOf = ({ from, joins }: AskedQuery, { tables }: Askable): Array<{ called: string; table: AskableTable }> =>
  [...(from ? [from] : []), ...joins].flatMap(({ name, as }) => tables.filter((one) => wordOf(one.name) === wordOf(name)).map((table) => ({ called: as ?? name, table })))
/** A column that is called like the number is the column. */
const isColumnOf = (tables: ReadonlyArray<{ table: AskableTable }>, name: string): boolean => tables.some(({ table: { fields } }) => Object.keys(fields).some((one) => wordOf(one) === wordOf(name)))

/** Whether a name in the query is a column of one of its tables. One that a number of the company has too is the number, unless its table stands in front. */
export function columnsAsked(query: AskedQuery, askable: Askable): (name: Name) => boolean {
  const tables = tablesOf(query, askable)
  const numbers = new Set([...askable.numbers, ...(askable.overThings?.numbers ?? [])].map(({ name }) => wordOf(name)))
  return ({ table, name }) => (table !== null || !numbers.has(wordOf(name))) && isColumnOf(table === null ? tables : tables.filter(({ called }) => wordOf(called) === wordOf(table)), name)
}

/** The query with another thing in the place of some of its functions over rows, or of names outside of them. `change` and `named` say null for one that stays. */
function changed(query: AskedQuery, change: (call: Call) => AskedExpr | null, named: (name: Name) => AskedExpr | null = () => null): AskedQuery {
  const made = (expr: AskedExpr): AskedExpr => {
    switch (expr.kind) {
      case 'name': return named(expr) ?? expr
      case 'call': return change(expr) ?? { ...expr, args: expr.args.map(made) }
      case 'math': case 'compare': case 'logic': return { ...expr, left: made(expr.left), right: made(expr.right) }
      case 'minus': case 'not': return { ...expr, of: made(expr.of) }
      case 'between': return { ...expr, of: made(expr.of), low: made(expr.low), high: made(expr.high) }
      default: return expr
    }
  }
  return { ...query, items: query.items.map((item) => ({ ...item, expr: made(item.expr) })), having: query.having && made(query.having), orderBy: query.orderBy.map((one) => ({ ...one, expr: made(one.expr) })) }
}
/** The number, with the FILTER that stood behind the function. */
const inPlaceOf = (call: Call, name: string): AskedExpr => (call.only === null ? { kind: 'name', table: null, name, from: call.from, to: call.to } : { ...call, name, args: [], isDistinct: false })

/**
 * `sum(turnover)`, where turnover is a number of the company and adds up already. Nothing else can be meant, because a number brings its own rows. Not for a share, an average or how many different ones
 * there are: those cannot be added up, and the refusal says so. `date_trunc('quarter', turnover)`, `month(turnover)`: of the day by which it counts, which goes without its name.
 */
export function withoutDoubleSums(query: AskedQuery, askable: Askable): AskedQuery {
  const numbers = [...askable.numbers, ...(askable.overThings?.numbers ?? [])]
  const known = new Set(numbers.map(({ name }) => wordOf(name)))
  if (known.size === 0) return query
  const adding = new Set(numbers.filter(({ written }) => { const parsed = parseExpression(written.formula, { inRows: true, ofTables: true }); return parsed.ok && addsUp(parsed.expr) }).map(({ name }) => wordOf(name)))
  const tables = tablesOf(query, askable)
  const isNumber = (name: string): boolean => known.has(wordOf(name)) && !isColumnOf(tables, name)
  const made = changed(query, (call) => numberInSum(call, (name) => isNumber(name) && adding.has(wordOf(name))) ?? ownDayIn(call, isNumber))
  return { ...made, groupBy: made.groupBy.map((expr) => (expr.kind === 'call' ? (ownDayIn(expr, isNumber) ?? expr) : expr)) }
}
/** `sum(turnover)`, `sum(turnover())`: the number, with the FILTER of the sum. */
export function numberInSum(call: Call, isNumber: (name: string) => boolean): AskedExpr | null {
  const [of, ...more] = call.args
  if (call.name !== 'sum' || call.isDistinct || more.length > 0) return null
  const isBare = of?.kind === 'name' ? of.table === null : of?.kind === 'call' && of.args.length === 0 && of.only === null
  return isBare && isNumber((of as Name | Call).name) ? inPlaceOf(call, (of as Name | Call).name) : null
}
/** The same function without the number. */
export function ownDayIn(call: Call, isNumber: (name: string) => boolean): AskedExpr | null {
  const isPart = Object.hasOwn(DAY_PARTS, call.name) && call.args.length === 1
  const of = isPart ? call.args[0] : call.args[1]
  if (of?.kind !== 'name' || of.table !== null || !isNumber(of.name)) return null
  const own: AskedExpr = { ...call, args: isPart ? [] : call.args.slice(0, 1) }
  return isPart || isOwnSpan(own) ? own : null
}

/**
 * `SELECT region, turnover FILTER (WHERE during('2026-12')) AS turnover … HAVING turnover > 1000000`: what stands behind AS is meant, as in ORDER BY, and not the number of the company that has the same
 * name. That one is of all days: the regions of all years stood there, each with a turnover of December that is far below (#2478).
 */
export function withNamesInHaving(query: AskedQuery): AskedQuery {
  return query.having === null ? query : { ...query, having: withNames(query.having, query.items) }
}
/** `SELECT region, sum(net) AS now, count(*) AS orders, now / orders AS each`: what stands behind AS, further on in the same SELECT. A column of this name comes first, and so does a number of the company. */
export function withNamesInItems(query: AskedQuery, askable: Askable): AskedQuery {
  const tables = tablesOf(query, askable)
  const numbers = new Set([...askable.numbers, ...(askable.overThings?.numbers ?? [])].map(({ name }) => wordOf(name)))
  const items: AskedItem[] = []
  for (const item of query.items) items.push({ ...item, expr: withNames(item.expr, items.filter(({ as }) => as !== null && !isColumnOf(tables, as) && !numbers.has(wordOf(as)))) })
  return { ...query, items }
}
function withNames(whole: AskedExpr, items: readonly AskedItem[]): AskedExpr {
  const made = (expr: AskedExpr): AskedExpr => {
    switch (expr.kind) {
      case 'name': {
        const item = expr.table === null ? items.find(({ as }) => as !== null && wordOf(as) === wordOf(expr.name)) : undefined
        return item === undefined ? expr : { ...item.expr, from: expr.from, to: expr.to }
      }
      case 'math': case 'compare': case 'logic': return { ...expr, left: made(expr.left), right: made(expr.right) }
      case 'minus': case 'not': return { ...expr, of: made(expr.of) }
      case 'between': return { ...expr, of: made(expr.of), low: made(expr.low), high: made(expr.high) }
      // inside of max(amount) stands a column of the rows, and not what came out of them
      case 'call': return calledIn(expr) !== null || MEASURES.has(expr.name) || Object.hasOwn(FUNCTIONS, expr.name) ? expr : { ...expr, args: expr.args.map(made) }
      default: return expr
    }
  }
  return made(whole)
}

/**
 * "stars" is a column of the claims, and a number of the company too. The place says which one is meant: inside of `avg(stars)` the column, and beside GROUP BY the number, because a column that stands in
 * no group has another value in each row of it. Only in a query without groups it can be both, and then it stays a question back (`numberOf` in check.ts).
 */
export function withOneMeaning(query: AskedQuery, askable: Askable): AskedQuery {
  const tables = tablesOf(query, askable)
  const numbers = [...askable.numbers, ...(askable.overThings?.numbers ?? [])]
  const both = (expr: AskedExpr): expr is Name => expr.kind === 'name' && expr.table === null && numbers.some(({ name }) => wordOf(name) === wordOf(expr.name)) && isColumnOf(tables, expr.name)
  const column = (expr: Name): AskedExpr => {
    const [of, ...more] = tables.filter((one) => isColumnOf([one], expr.name))
    return of === undefined || more.length > 0 ? expr : { ...expr, table: of.called }
  }
  const { items, groupBy } = query
  const itemAs = (expr: AskedExpr): AskedExpr | undefined => (expr.kind === 'number' ? items[Number(expr.value) - 1] : expr.kind === 'name' && expr.table === null ? items.find(({ as }) => as !== null && wordOf(as) === wordOf(expr.name)) : undefined)?.expr
  const inGroups = new Set(groupBy.flatMap((one) => insideAll(itemAs(one) ?? one)).flatMap((one) => (one.kind === 'name' ? [wordOf(one.name)] : [])))
  const made = changed(
    query,
    (call) => (Object.hasOwn(FUNCTIONS, call.name) ? { ...call, args: call.args.map((one) => (both(one) ? column(one) : one)) } : MEASURES.has(call.name) ? call : null),
    (name) => (!both(name) || groupBy.length === 0 ? null : inGroups.has(wordOf(name.name)) ? column(name) : { kind: 'call', name: name.name, args: [], isDistinct: false, only: null, from: name.from, to: name.to }),
  )
  // behind ORDER BY a name is first of all what stands behind AS
  const isOfItem = (expr: AskedExpr): boolean => { const of = expr.kind === 'name' ? itemAs(expr) : undefined; return of !== undefined && !(of.kind === 'name' && expr.kind === 'name' && wordOf(of.name) === wordOf(expr.name)) }
  return { ...made, groupBy: groupBy.map((one) => (both(one) ? column(one) : one)), orderBy: made.orderBy.map((one, at) => (isOfItem(query.orderBy[at]!.expr) ? query.orderBy[at]! : one)) }
}

/** "claims" is the plural of "claim", and "new customers" is none of "customer". */
function isCalledLike(one: string, other: string): boolean {
  const [a, b] = [wordOf(one), wordOf(other)].sort((left, right) => left.length - right.length) as [string, string]
  return a.length >= 4 && b.length - a.length <= 3 && b.startsWith(a.slice(0, Math.max(4, a.length - 1)))
}
const dayOfNumber = (number: AskableNumber | AskableAcross): string | null => ('day' in number ? number.day : (number.number?.parts[0]?.day?.field ?? null))

/**
 * `count(DISTINCT claim.claim_no)`, where "Claims" counts every claim: the same lines, and the number also knows by what it can be split. Null: nothing of the query is one. A number with a condition
 * counts other rows. And "New customers" counts every customer too, by the day on which they came: it is the same only for whoever asks about this day.
 */
export function withOwnCounts(text: string, query: AskedQuery, askable: Askable): AskedQuery | null {
  const tables = tablesOf(query, askable)
  const said = wordOf(text)
  const rowsOf = ({ name, isDistinct, args: [of, ...more] }: Call): AskableTable | undefined => {
    if (name !== 'count' || more.length > 0) return undefined
    if (!isDistinct) return (of === undefined || of.kind === 'all') && tables.length === 1 ? tables[0]!.table : undefined
    if (of?.kind !== 'name') return undefined
    const own = tables.filter(({ called, table }) => (of.table === null ? Object.hasOwn(table.fields, of.name) : wordOf(called) === wordOf(of.table)))
    return own.length === 1 && own[0]!.table.key.length === 1 && own[0]!.table.key[0] === of.name ? own[0]!.table : undefined
  }
  let isOne = false
  const made = changed(query, (call) => {
    const table = rowsOf(call)
    const [number, ...others] = table === undefined ? [] : numbersOfRows(askable, table).filter((one) => one.written.where === null && (isCalledLike(one.name, table.name) || said.includes(wordOf(dayOfNumber(one) ?? '\0'))) && !isColumnOf(tables, one.name))
    if (!number || others.length > 0) return null
    isOne = true
    return inPlaceOf(call, number.name)
  })
  return isOne ? made : null
}
