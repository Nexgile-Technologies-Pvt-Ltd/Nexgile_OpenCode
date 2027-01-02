/**
 * "A bill is overdue when it is not paid 14 days after it was due" (#2481). A small model writes `is_missing(paid_on) or days_between(due_on, paid_on) > 14`, and then a bill that was sent yesterday is overdue
 * as well: nobody asks how long it has been waiting. What is still missing is late once the same days have passed until today.
 */
import type { Expr } from '@nexgile/agent-spec/expr'
import { columnIn, everyPart, parsed } from './parts.ts'

/** What is late now, in place of what has ever been late. In the languages in which papers are written most. */
const OF_NOW = /(?<!\p{L})(?:overdue|outstanding|open|unpaid|owed|unsettled|pending|waiting|still|(?:über|ueber)f(?:ä|ae)llig\w*|offene?[nrs]?|unbezahlte?[nrs]?|ausstehend\w*|impay(?:é|e)e?s?|en attente|en retard|pendientes?|vencid[ao]s?|scadut[oaie]|insolut[oaie])(?![\p{L}])/iu

const alternativesOf = (expr: Expr): Expr[] => (expr.kind === 'logic' && expr.op === 'or' ? [...alternativesOf(expr.left), ...alternativesOf(expr.right)] : [expr])
const missingIn = (expr: Expr): string | null => (expr.kind === 'call' && expr.name === 'is_missing' && expr.args[0] ? columnIn(expr.args[0]) : null)
/** That `done` came too late after another day, and the same of today. */
function lateIn(expr: Expr, done: string, text: string): string | null {
  if (expr.kind !== 'compare') return null
  const [left, right] = [columnIn(expr.left), columnIn(expr.right)]
  if (left === done && right !== null && right !== done && (expr.op === '>' || expr.op === '>=')) return `today() ${expr.op} ${right}`
  if (right === done && left !== null && left !== done && (expr.op === '<' || expr.op === '<=')) return `${left} ${expr.op} today()`
  if (expr.left.kind !== 'call' || expr.left.name !== 'days_between' || (expr.op !== '>' && expr.op !== '>=') || expr.right.kind !== 'literal') return null
  const [from, to] = expr.left.args.map(columnIn)
  return from == null || from === done || to !== done ? null : `days_between(${from}, today()) ${expr.op} ${text.slice(expr.right.from, expr.right.to)}`
}

/**
 * `title` and `day`: of a number that is called "Overdue bills" only what is late now counts, and not what was paid late years ago. "How much is overdue today?" was 187,349.82 in place of 57,088.26 because the
 * number goes by the day on which a bill was due (#2481). Only a share of each month stays one of all that came late in it: else every old month has none.
 */
export function lateByToday(text: string, { title, day }: { title: string; day: string }): string {
  const changes: { from: number; to: number; text: string }[] = []
  const whole = parsed(text)
  const isOfNow = OF_NOW.test(title) && (day === '' || !text.includes('/'))
  for (const part of everyPart(whole)) {
    const all = alternativesOf(part)
    if (all.length !== 2) continue
    for (const [one, other] of [[all[0]!, all[1]!], [all[1]!, all[0]!]] as const) {
      const done = missingIn(one)
      const late = done === null ? null : lateIn(other, done, text)
      if (late === null) continue
      const now = `is_missing(${done}) and ${late}`
      changes.push(isOfNow ? { from: part.from, to: part.to, text: part === whole ? now : `(${now})` } : { from: one.from, to: one.to, text: `(${now})` })
    }
  }
  return changes.toSorted((one, other) => other.from - one.from).reduce((now, one) => `${now.slice(0, one.from)}${one.text}${now.slice(one.to)}`, text)
}
