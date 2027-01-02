/**
 * The question of whoever heard that "Turnover cannot be split by class", with the number worked out of its lines and all else in its own words (#2481). A small model that reads how the number is added up
 * by its lines gets that one right. But "the share of each class in percent" and "which class grew most" it has to put together from there by itself, and it gave up in every try.
 */
import type { AskedExpr, AskedQuery } from './parse.ts'
import type { QueryProblem } from './problem.ts'
import { DAY_PARTS, isOwnSpan } from './rows.ts'
import { wordOf } from './scope.ts'
import { childrenOf } from './walk.ts'

/** What a refusal hands over for it. */
export interface ByItsLines {
  /** The last words of the refusal: how the number is asked for by its lines, and nothing of the question. The whole question comes in place of `SELECT …`, before `: that is …`. */
  tail: string
  ends: string
  /** How its time is said, for a question that says none. */
  time: string
  name: string
  isNumber: (expr: AskedExpr) => boolean
  /** The number over its lines. `only`: with this condition for each of its sums. */
  sum: (only: string | null) => string
  from: string
  where: string | null
  day: string | null
  /** The names of the tables in `from`, by what the question calls them. */
  tables: ReadonlyMap<string, string>
}

/** Beside the problem and not in it: nobody outside of this folder has anything of it. */
export const handedOver = new WeakMap<QueryProblem, ByItsLines>()

class NotSo extends Error {}

/** Null: it cannot be said in its own words. Nobody has looked yet whether it can be asked: some of its tables may not be there any more. */
export function askedByLines(text: string, query: AskedQuery, { name, isNumber, sum, from, where, day, tables }: ByItsLines): string | null {
  // a class without any line would be missing, and a query around another one has names of its own
  if (query.from === null || query.isDistinct || query.joins.some(({ isLeft }) => isLeft) || query.around !== undefined) return null
  const called = new Set(query.items.flatMap(({ expr, as }) => (as !== null ? [wordOf(as)] : isNumber(expr) ? [wordOf(name)] : [])))
  const ownDay = (): string => { if (day === null) throw new NotSo(); return day }
  const bracket = (one: string, isAlone: boolean): string => (isAlone ? one : `(${one})`)
  /** What stands from one place of the text to another, with these parts of it said in another way. */
  const said = (begin: number, end: number, parts: readonly AskedExpr[], isOfAnswer = false): string => {
    let [words, at] = ['', begin]
    for (const { from: first, to, now } of parts.flatMap((part) => changes(part, isOfAnswer))) {
      // what the reader of the query has put twice into one place, such as both sides of nullif
      if (first < at) throw new NotSo()
      words += `${text.slice(at, first)}${now}`
      at = to
    }
    return words + text.slice(at, end)
  }
  /** `isOfAnswer`: behind HAVING and ORDER BY, where a column of the answer goes by its name. */
  const changes = (expr: AskedExpr, isOfAnswer: boolean): Array<{ from: number; to: number; now: string }> => {
    const as = (now: string) => [{ from: expr.from, to: expr.to, now }]
    if (expr.kind === 'rows') throw new NotSo()
    if (expr.kind === 'name' && expr.table === null && isOfAnswer && called.has(wordOf(expr.name))) return []
    if (isNumber(expr)) {
      const only = expr.kind === 'call' ? expr.only : null
      return as(bracket(sum(only && bracket(whole(only), only.kind !== 'logic' || only.op === 'and')), query.items.some((item) => item.expr === expr)))
    }
    if (expr.kind === 'name' && expr.table !== null) {
      const table = tables.get(wordOf(expr.table))
      if (table === undefined) throw new NotSo()
      return as(`${table}${text.slice(text.indexOf('.', expr.from), expr.to)}`)
    }
    if (expr.kind === 'call' && expr.name === 'during' && expr.args[0]?.kind === 'text') return [{ from: expr.args[0].from, to: expr.args[0].from, now: `${ownDay()}, ` }]
    if (expr.kind === 'call' && expr.args.length === 0 && Object.hasOwn(DAY_PARTS, expr.name)) return as(`${expr.name}(${ownDay()})`)
    if (isOwnSpan(expr)) return as(`${expr.name}(${text.slice(expr.args[0]!.from, expr.args[0]!.to)}, ${ownDay()})`)
    return childrenOf(expr).flatMap((one) => changes(one, isOfAnswer)).sort((a, b) => a.from - b.from)
  }
  const whole = (one: AskedExpr, isOfAnswer = false): string => said(one.from, one.to, [one], isOfAnswer)
  const nameOf = (as: string): string => (/^[a-z_]\w*$/i.test(as) ? as : `"${as.replaceAll('"', '""')}"`)
  const { items, groupBy, having, kept, orderBy, limit } = query
  try {
    const rules = [where, query.where && bracket(whole(query.where), query.where.kind !== 'logic' || query.where.op === 'and')].filter((one) => one !== null)
    return [
      `SELECT ${items.map(({ expr, as }) => `${whole(expr)}${as !== null ? ` AS ${nameOf(as)}` : isNumber(expr) ? ` AS ${name}` : ''}`).join(', ')}${from}`,
      ...(rules.length > 0 ? [`WHERE ${rules.join(' AND ')}`] : []),
      ...(groupBy.length > 0 ? [`GROUP BY ${groupBy.map((one) => whole(one)).join(', ')}`] : []),
      ...(having ? [`HAVING ${whole(having, true)}`] : []),
      ...(kept ? [`QUALIFY ${whole(kept, true)}`] : []),
      ...(orderBy.length > 0 ? [`ORDER BY ${orderBy.map(({ expr, isDescending }) => `${whole(expr, true)}${isDescending ? ' DESC' : ''}`).join(', ')}`] : []),
      ...(limit !== null ? [`LIMIT ${limit}`] : []),
    ].join(' ')
  } catch (error) {
    if (error instanceof NotSo) return null
    throw error
  }
}
