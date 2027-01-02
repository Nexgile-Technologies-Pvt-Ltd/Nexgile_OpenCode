/**
 * "Invoices of more than 10,000 euros" as `net_ct > 10000` counts those of more than 100 euros (#2539). The list looks as right as the other one, so here is what a query holds against an amount in cents.
 * Whoever knows the question says whether the limit was meant like this.
 */
import type { Expr } from '../expr/tree.ts'
import { partsOf } from '../meanings/index.ts'
import type { Askable } from './askable.ts'
import { centsIn, type CentsAt, centsOfNumber, isKeptInCents, numberOf } from './cents.ts'
import { type CheckedQuestion, everyTableOf } from './check.ts'

/** "Above 500 cents": whoever says so means cents. */
const OF_CENTS = /(?<!\p{L})(?:cents?|ct|pfennige?|rappen|centimes?|c(?:é|e|ê)ntimos?|centavos?|centesim[oi])(?!\p{L})|セント|센트|सेंट|سنت/iu
export const speaksOfCents = (asking: string): boolean => OF_CENTS.test(asking.replace(/(?<!\p{L})(?:per|pro|pour|por|par)\s+cent(?!\p{L})/giu, ''))

export interface CentsLimit {
  /** What is held against it: "Net in cents". */
  title: string
  /** As the query has it, in cents. */
  cents: number
}
/** A limit of nothing is the same in both. */
export function centsLimits(question: CheckedQuestion, askable: Askable): CentsLimit[] {
  const tables = new Map(everyTableOf(question).map(({ as, id }) => [as, askable.tables.find((one) => one.id === id)]))
  let title = ''
  const at: CentsAt = ([path, id, place]) => {
    if (place !== undefined) {
      const objects = askable.overThings?.map.objects ?? {}
      const isCents = (object: string, name: string): boolean => { const field = objects[object]?.fields[name]; return field !== undefined && isKeptInCents(name, field) }
      title ||= askable.overThings?.numbers.find((one) => one.id === id)?.title ?? id!
      return centsOfNumber(question.across!.asked[Number(place)]!.number, isCents)
    }
    const dot = path!.indexOf('.')
    const [name, field] = [path!.slice(dot + 1), tables.get(path!.slice(0, dot))?.fields[path!.slice(dot + 1)]]
    if (field === undefined || !isKeptInCents(name, field)) return 0
    title ||= field.title ?? name
    return 1
  }
  const found: CentsLimit[] = []
  const hold = (amount: Expr, limit: Expr): void => {
    const cents = numberOf(limit)
    title = ''
    if (cents !== null && cents !== 0 && centsIn(amount, at) === 1 && !found.some((one) => one.title === title && one.cents === Math.abs(cents))) found.push({ title, cents: Math.abs(cents) })
  }
  const formulas = question.columns.flatMap(({ from }) => ('formula' in from ? [from.formula] : []))
  for (const expr of [question.where, question.having, ...(question.chosen ?? []).map(({ where }) => where), ...formulas]) {
    if (expr === null) continue
    for (const part of partsOf(expr)) if (part.kind === 'compare') { hold(part.left, part.right); hold(part.right, part.left) }
  }
  return found
}
