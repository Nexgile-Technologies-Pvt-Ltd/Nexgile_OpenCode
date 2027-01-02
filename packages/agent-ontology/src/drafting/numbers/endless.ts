/**
 * "On average a contract runs for 385,588 days" (#2519): many systems write 31 December 9999 for "without an end", and a length up to that day has 7,972 years (docs/agents/questions.md). Nothing in the
 * catalogue says that it stands there, and a few of them among many make an average that looks right. So each length is looked at once: how long is the longest one?
 */
import { WORKING_DAYS } from '@nexgile/agent-spec/meanings'
import type { Expr } from '@nexgile/agent-spec/expr'
import type { SaidNumber } from '../../from-queries/index.ts'
import { columnIn, conditionsIn, everyPart, parsed } from './parts.ts'

/** A hundred years. Nothing that a company counts in days takes longer, and nothing without an end is shorter. */
export const LONGEST_LENGTH = 36_525
const NO_END = '9999-12-31'

/** A time between two columns that a number adds up or takes the average of. */
export interface Length {
  /** What the longest one is, over the rows of this number. */
  longest: SaidNumber
  end: string
}
/** The lengths that a number adds up, each once. */
export function lengthsIn(said: SaidNumber): Length[] {
  const calls = [...everyPart(parsed(said.formula))].flatMap((part) => (part.kind === 'call' && OVER_ROWS.has(part.name) ? part.args : [])).flatMap((arg) => [...everyPart(arg)])
  const all = calls.flatMap((part): Length[] => {
    const [from, to] = part.kind === 'call' && (part.name === 'days_between' || part.name === 'minutes_between' || part.name === WORKING_DAYS) ? part.args.map(nameIn) : []
    return from == null || to == null || to === TODAY ? [] : [{ end: to, longest: { ...said, formula: `max(days_between(${from}, ${to}))` } }]
  })
  return [...new Map(all.map((one) => [one.longest.formula, one])).values()]
}
const OVER_ROWS: ReadonlySet<string> = new Set(['sum', 'average', 'median', 'percentile', 'min', 'max'])
const TODAY = 'today()'
const nameIn = (expr: Expr): string | null => (expr.kind === 'call' && expr.name === 'today' ? TODAY : columnIn(expr))

/** The number without the rows that have no end. */
export function withEnd(said: SaidNumber, end: string): SaidNumber {
  const isPlain = said.where === undefined || conditionsIn(said.where)!.length > 1 || parsed(said.where).kind !== 'logic'
  return { ...said, where: `${said.where === undefined ? '' : `${isPlain ? said.where : `(${said.where})`} and `}${end} < ${NO_END}` }
}
