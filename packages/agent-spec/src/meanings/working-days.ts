/**
 * `working_days_between(ordered_on, shipped_on)` in a formula or a condition over rows. It stands there as somebody has written it, and here it becomes what a database can work out: the number of the
 * working day of the one column less that of the other (`working-days`). The days themselves go along as a text, so whoever asks a source needs no map for them.
 */
import type { Expr, ExprProblem } from '../expr/index.ts'
import { daysCounted, numberOfWorkingDay, type SaidDays, whyNoWorkingDays, writeWorkingDays } from '../working-days/index.ts'

export const WORKING_DAYS = 'working_days_between'
/** `working_day_of(shipped_on, "mon tue wed thu fri; de-be; -")`: how many working days there are up to this day, since a Monday long ago. */
export const WORKING_DAY_IN_ROW = 'working_day_of'
type Call = Extract<Expr, { kind: 'call' }>
/** Whether a number names them anywhere: whoever asks what the map says of them asks only then. */
export const countsWorkingDays = (number: object): boolean => {
  const { formula, where, known } = number as { formula?: unknown; where?: unknown; known?: unknown }
  return /\bworking_days_between\b/.test(JSON.stringify([formula, where, known]))
}

/** What lies between two days, each of a row or a fixed one. */
export function workingDaysOf([first, last]: readonly [Expr, Expr], counted: string, { from, to }: Pick<Expr, 'from' | 'to'>): Expr {
  const at = (of: Expr): Expr => {
    if (of.kind === 'literal') { const value = numberOfWorkingDay(counted, String(of.value)); return { kind: 'literal', type: 'whole', value: String(value), from: of.from, to: of.to } }
    return { kind: 'call', name: WORKING_DAY_IN_ROW, args: [of, { kind: 'literal', type: 'text', value: counted, from, to }], from: of.from, to: of.to }
  }
  return { kind: 'math', op: '-', left: at(last), right: at(first), from, to }
}

const isOfDay = (expr: Expr): boolean => expr.kind === 'call' && expr.name === WORKING_DAY_IN_ROW
/** Whether this is what `workingDaysOf` has made: one time between two days, and no sum of two values. */
export const isInWorkingDays = (expr: Expr): boolean => expr.kind === 'math' && expr.op === '-' && (isOfDay(expr.left) || isOfDay(expr.right)) && [expr.left, expr.right].every((one) => one.kind === 'literal' || isOfDay(one))

function mapped(expr: Expr, to: (one: Call) => Expr): Expr {
  switch (expr.kind) {
    case 'minus':
    case 'not': return { ...expr, of: mapped(expr.of, to) }
    case 'math':
    case 'compare':
    case 'logic': return { ...expr, left: mapped(expr.left, to), right: mapped(expr.right, to) }
    case 'call': return expr.name === WORKING_DAYS ? to(expr) : { ...expr, args: expr.args.map((arg) => mapped(arg, to)) }
    default: return expr
  }
}
/** The same without the title of a word, as the language checks it: there the third value is a list of holidays. */
export const withoutKind = (expr: Expr): Expr => mapped(expr, (one) => (one.args[2]?.kind === 'literal' && one.args[2].type === 'text' ? { ...one, args: one.args.slice(0, 2) } : one))

/** The third value is the title of a word, and nothing else. */
export const wrongKind = (expr: Expr): ExprProblem[] => {
  const found: ExprProblem[] = []
  mapped(expr, (one) => {
    const kind = one.args[2]
    if (one.args.length > 3 || (kind !== undefined && !(kind.kind === 'literal' && kind.type === 'text'))) found.push({ code: 'wrong_arguments', message: 'Write working_days_between(start, end). Only where the map has more than one kind of working days, the title of its word stands behind them: working_days_between(start, end, "Working day of the warehouse").', from: one.from, to: one.to })
    return one
  })
  return found
}

export interface InWorkingDays { expr: Expr; /** The words by which was counted. Null: nobody has said anything. */ by: Array<SaidDays | null>; problems: ExprProblem[] }
/** The tree as a database can work it out. */
export function withWorkingDays(expr: Expr, said: readonly SaidDays[]): InWorkingDays {
  const by = new Set<SaidDays | null>()
  const problems: ExprProblem[] = []
  const made = mapped(expr, (one) => {
    const [first, last, kind] = one.args
    const named = kind?.kind === 'literal' ? String(kind.value) : null
    const found = daysCounted(said, named)
    if (found === null) { problems.push({ code: 'wrong_arguments', message: whyNoWorkingDays(named, said), from: one.from, to: one.to }); return one }
    by.add(found.of)
    return workingDaysOf([first!, last!], writeWorkingDays(found.days), one)
  })
  return { expr: made, by: [...by], problems }
}
