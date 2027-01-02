/**
 * "Claims for each day from 28 November to 2 December", and on the first of December nobody wrote one: four lines come, and a chart puts the second beside the thirtieth (PRV-6, #2481). Whoever reads
 * the lines has to hear which days are not there.
 */
import { type Expr, type Reference, referencesOf } from '../expr/index.ts'
import { allOf } from '../meanings/index.ts'
import type { CheckedQuestion, DayPart } from './check.ts'
import type { AnswerLine } from './facts.ts'
import { OWN_DAY } from './outside.ts'
import { dayMoved, type Days, nameOfUnit, PERIOD_UNITS, periodOf, type PeriodUnit, unitAround } from './periods.ts'
import { DAY_PARTS } from './rows.ts'

type Asked = Pick<CheckedQuestion, 'keys' | 'columns' | 'isGrouped' | 'having' | 'today' | 'where' | 'across'>
/** More of them are counted, and not named. */
const MOST_NAMED = 12
/** Days of more than ten years. Whoever asks for so many looks at no single one. */
const MOST_UNITS = 4_000
const isUnit = (part: DayPart): part is PeriodUnit => (PERIOD_UNITS as readonly string[]).includes(part)

export type Ends = { from: string | null; to: string | null }
/** The days that are left of a time. Null: a condition takes some out of its middle, such as the weekends, so what has no line may only not have been asked for. */
export function endsOf({ where, across, today }: Asked, field: string): Ends | null {
  const ends: Ends = { from: null, to: null }
  const cut = ({ from, to }: Partial<Ends>): void => {
    if (from && (ends.from === null || from > ends.from)) ends.from = from
    if (to && (ends.to === null || to < ends.to)) ends.to = to
  }
  const isField = (one: Reference): boolean => one.root === 'row' && one.path.join('.') === field
  const isIt = (expr: Expr): boolean => expr.kind === 'reference' && isField(expr.reference)
  const wanted = across?.asked.map((one) => one.wanted) ?? []
  for (const one of [where, ...wanted.map((each) => each.where?.expr ?? null)].flatMap((each) => (each === null ? [] : allOf(each)))) {
    const year = one.kind === 'compare' && one.op === '==' && one.left.kind === 'call' && one.left.name === DAY_PARTS.year && isIt(one.left.args[0]!) && one.right.kind === 'literal' ? periodOf(String(one.right.value), today) : null
    if (year) { cut(year); continue }
    if (hasDayPart(one)) return null
    if (one.kind === 'compare' && isIt(one.left) && one.right.kind === 'literal' && one.right.type === 'date' && one.op !== '!=') {
      const day = one.right.value
      if (one.op !== '<' && one.op !== '<=') cut({ from: one.op === '>' ? dayMoved(day, 'day', 1) : day })
      if (one.op !== '>' && one.op !== '>=') cut({ to: one.op === '<' ? dayMoved(day, 'day', -1) : day })
    } else if ([...referencesOf(one)].some(isField)) return null
  }
  if (field !== OWN_DAY) return ends
  // each number has its own days, and only where all have the same ones a day without a line has nothing in any of them
  const spans = new Set(wanted.map(({ days }) => JSON.stringify(days?.map(({ from, to }) => [from, to]) ?? null)))
  const [days] = wanted.map((one) => one.days)
  if (spans.size > 1 || (days && days.length !== 1)) return null
  if (days) cut({ from: days[0]!.from, to: days[0]!.to })
  return ends
}
const PARTS: ReadonlySet<string> = new Set(Object.values(DAY_PARTS))
function hasDayPart(expr: Expr): boolean {
  switch (expr.kind) {
    case 'call': return PARTS.has(expr.name) || expr.args.some(hasDayPart)
    case 'compare': case 'logic': case 'math': return hasDayPart(expr.left) || hasDayPart(expr.right)
    case 'not': case 'minus': return hasDayPart(expr.of)
    default: return false
  }
}

/**
 * One sentence, or none. Only of times that are over, and only where no line was left out on purpose. `isSaid`: the answer says already since when or up to when its source knows anything, so nothing is
 * said here of what lies before the first line or behind the last one.
 */
export function timesWithoutLine(asked: Asked, rows: readonly AnswerLine[], isMore: boolean, isSaid: { begin?: boolean; end?: boolean } = {}): string[] {
  if (!asked.isGrouped || asked.having !== null || isMore || rows.length === 0) return []
  const units = asked.keys.flatMap((key, index) => {
    const at = asked.columns.findIndex(({ from }) => 'key' in from && from.key === index)
    return key.kind === 'part' ? [{ part: key.part, field: key.field, at }] : []
  })
  const [only] = units
  if (units.length !== 1 || !only || only.at < 0 || !isUnit(only.part)) return []
  const { part } = only
  const ends = endsOf(asked, only.field)
  const there = new Map(rows.flatMap((row) => { const name = row[only.at]; return name == null ? [] : [[name, periodOf(name, asked.today)] as const] }))
  const known = [...there.values()].filter((days): days is Days => days !== null).map(({ from }) => from).sort()
  if (ends === null || known.length === 0 || known.length < there.size) return []
  // what was asked for only in part, such as the first week of a month, and what is not over yet, can have nothing for that reason alone
  const [begin, end] = [ends.from === null ? null : unitAround(ends.from, part), ends.to === null ? null : unitAround(ends.to, part)]
  const before = begin && (begin.from === ends.from ? begin.from : dayMoved(begin.from, part, 1))
  const after = end && (end.to === ends.to ? end.from : dayMoved(end.from, part, -1))
  const open = unitAround(asked.today, part)
  const lastOver = open && dayMoved(open.from, part, -1)
  const first = before && !isSaid.begin && before < known[0]! ? before : known[0]!
  const until = after && lastOver && after > lastOver ? lastOver : after
  const last = until && !isSaid.end && until > known.at(-1)! ? until : known.at(-1)!
  const starts = new Set(known), missing: string[] = []
  let all = 0
  for (let day: string | null = first; day !== null && day <= last; day = dayMoved(day, part, 1)) {
    if (++all > MOST_UNITS) return []
    if (!starts.has(day)) missing.push(nameOfUnit(day, part))
  }
  if (missing.length === 0) return []
  if (missing.length <= MOST_NAMED) return [`Nothing was found for ${missing.map((name) => `"${name}"`).join(', ')}.`]
  return [`Nothing was found for ${missing.length} of ${all} from "${nameOfUnit(first, part)}" to "${nameOfUnit(last, part)}", so they have no line.`]
}
