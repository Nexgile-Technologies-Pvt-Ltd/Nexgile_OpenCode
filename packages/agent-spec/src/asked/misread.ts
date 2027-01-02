/**
 * Queries that are understood, count something, and show it as what it is not (#2481). `turnover_of_products AS margin` was the turnover with "margin" above it, and
 * `100 * turnover FILTER (WHERE channel = '10') / turnover … GROUP BY channel` said that the web has 100 per cent of the turnover and everything else nothing. Pure.
 */
import type { Askable, AskableAcross } from './askable.ts'
import { MEASURES } from './functions.ts'
import { shareTakenWrong } from './of-hundred.ts'
import type { AskedExpr, AskedQuery } from './parse.ts'
import type { QueryProblem } from './problem.ts'
import { wordOf } from './scope.ts'
import { wordsOf } from './words.ts'

type Call = Extract<AskedExpr, { kind: 'call' }>
type Name = Extract<AskedExpr, { kind: 'name' }>
type Named = Pick<AskableAcross, 'name' | 'title' | 'also'>

/** What an expression is worked out of, and what its FILTERs say. */
function walk(expr: AskedExpr, seen: (one: Call | Name) => void): void {
  switch (expr.kind) {
    case 'name': return seen(expr)
    case 'call': seen(expr); return expr.args.forEach((arg) => walk(arg, seen))
    case 'math': walk(expr.left, seen); return walk(expr.right, seen)
    case 'minus': return walk(expr.of, seen)
  }
}
const spoken = (text: string): string[] => wordsOf(text.replaceAll('_', ' '))
const namesOf = ({ name, title, also }: Named): string[][] => [name, title, ...also].map(spoken)

/** The number of the company that a column is called after, where it shows others and not this one. Null: it is called what it is, or something of it is, as "turnover" is for the turnover of products. */
function calledAfter(as: string, expr: AskedExpr, all: readonly Named[]): { other: Named; shown: Named } | null {
  const said = spoken(as)
  const other = said.length === 0 ? undefined : all.find((one) => namesOf(one).some((own) => own.join(' ') === said.join(' ')))
  if (other === undefined) return null
  const shown = new Set<Named>()
  walk(expr, (one) => {
    const name = one.kind === 'call' && MEASURES.has(one.name) && one.args[0]?.kind === 'text' ? one.args[0].value : one.name
    const number = all.find((own) => wordOf(own.name) === wordOf(name))
    if (number) shown.add(number)
  })
  const [first] = shown
  const own = new Set([...shown].flatMap(namesOf).flat())
  return first === undefined || shown.has(other) || said.some((word) => own.has(word)) ? null : { other, shown: first }
}

const partsOfAnd = (expr: AskedExpr): AskedExpr[] => (expr.kind === 'logic' && expr.op === 'and' ? [...partsOfAnd(expr.left), ...partsOfAnd(expr.right)] : [expr])
/** A FILTER that takes one value of a column by which the query groups: each line has one of them already, so the number is whole in one line and nothing in the others. */
function oneLineOf(expr: AskedExpr, groups: readonly Name[]): { filter: AskedExpr; by: Name } | null {
  const found: Array<{ filter: AskedExpr; by: Name }> = []
  walk(expr, (one) => {
    if (one.kind !== 'call' || one.only === null) return
    for (const filter of partsOfAnd(one.only)) {
      if (filter.kind !== 'compare' || filter.op !== '=') continue
      const [name, value] = filter.left.kind === 'name' ? [filter.left, filter.right] : [filter.right, filter.left]
      if (name.kind !== 'name' || (value.kind !== 'text' && value.kind !== 'number')) continue
      const by = groups.find((group) => wordOf(group.name) === wordOf(name.name) && (group.table === null || name.table === null || wordOf(group.table) === wordOf(name.table)))
      if (by) found.push({ filter, by })
    }
  })
  return found[0] ?? null
}

/** `100 * turnover FILTER (WHERE TRUE) / turnover` is 100 in every line, and was meant as the share of each channel. */
function everyRowOf(expr: AskedExpr): AskedExpr | null {
  let found: AskedExpr | null = null
  walk(expr, (one) => { if (found === null && one.kind === 'call' && one.only !== null && partsOfAnd(one.only).every((part) => part.kind === 'flag' && part.value)) found = one.only })
  return found
}

/** `mayWorkOn`: the question may also ask for what comes out of its lines (over-lines.ts). */
export function misreadIn(text: string, query: AskedQuery, { numbers, overThings }: Pick<Askable, 'numbers' | 'overThings'>, mayWorkOn = false): QueryProblem[] {
  const { items, groupBy } = query
  const all: Array<Named & Pick<AskableAcross, 'unit' | 'written'>> = [...numbers, ...(overThings?.numbers ?? [])]
  const written = ({ from, to }: { from: number; to: number }): string => text.slice(from, to).replace(/\s+/g, ' ')
  // without GROUP BY the query groups by each column that stands beside its sums
  const groups = (groupBy.length > 0 ? groupBy : items.map(({ expr }) => expr)).flatMap((one): Name[] => {
    // GROUP BY 1, and the name of a column of the answer
    const item = one.kind === 'number' ? items[Number(one.value) - 1] : one.kind === 'name' && one.table === null ? items.find(({ as }) => as !== null && wordOf(as) === wordOf(one.name)) : undefined
    const expr = item?.expr ?? one
    return expr.kind === 'name' ? [expr] : []
  })
  for (const { as, expr, from, to } of items) {
    const called = as === null ? null : calledAfter(as, expr, all)
    if (called) return [{ code: 'two_meanings', message: `"${as}" is the name of another number of the company, and this column shows ${called.shown.name}. Write ${called.other.name} when that is meant: where it cannot be counted in this way, nobody has it so. Else give the column the name of what it shows.`, from, to }]
    const every = everyRowOf(expr)
    if (every) return [{ code: 'not_allowed', message: `FILTER (WHERE TRUE) takes every row, so it changes nothing, and a share that is worked out with it is 100 in every line. Say which rows count. For the share of each one in the whole, ${mayWorkOn ? 'write 100 * turnover / sum(turnover) OVER () beside GROUP BY.' : 'give each of them a column of its own in one line, such as 100 * count(*) FILTER (WHERE channel = \'web\') / count(*) AS web, and group by nothing.'}`, from, to }]
    const one = oneLineOf(expr, groups)
    if (one) return [{ code: 'not_allowed', message: `Each line has one ${written(one.by)} already, so FILTER (WHERE ${written(one.filter)}) gives everything in one line and nothing in the others. For a line each, leave FILTER out. For each of them out of the whole, ${mayWorkOn ? 'divide by the sum of all lines: 100 * turnover / sum(turnover) OVER ().' : `take ${written(one.by)} out of SELECT and of GROUP BY: then they stand in one line, each in a column of its own.`}`, from, to }]
  }
  const wrong = shareTakenWrong(query, all)
  return wrong === null ? [] : [wrong]
}
