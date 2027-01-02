/**
 * The lines of a query about numbers over several sources (#2462), from what was worked out for it: its formulas, its HAVING, its order and its first lines, all with exact fractions. They
 * look like those of every other question, so nobody who reads an answer has to know how this one was made.
 */
import { type CheckedColumn, type CheckedKey, type CheckedQuestion, FROM_NOTHING } from '@nexgile/agent-spec/asked'
import type { Expr } from '@nexgile/agent-spec/expr'
import { type AcrossNumber, isCycle } from '@nexgile/agent-spec/meanings'
import { exactOf, minus, type Exact } from '../questions/exact.ts'
import { numberRead } from '../questions/read.ts'
import { NoNumber } from './ask.ts'
import { workFormula, type NoValue, type Worked, type WorkedLine, type WorkedValue } from './work-out.ts'

export interface NumbersAnswer {
  columns: CheckedColumn[]
  /** One value for each column, as the answer of one database has them. */
  rows: Array<Array<string | null>>
  more: boolean
  /** With `more`: the first line behind them. */
  next?: Array<string | null>
  /** For whoever reads it, and for the model: why a line has no number, and what is missing in one. */
  notes: string[]
}
export interface Titles {
  number(id: string): string
  object(id: string): string
}
export type AcrossQuestion = CheckedQuestion & { across: NonNullable<CheckedQuestion['across']> }

const AS_OF: Readonly<Record<'==' | '!=' | '<' | '<=' | '>' | '>=', (sign: bigint) => boolean>> = {
  '==': (sign) => sign === 0n, '!=': (sign) => sign !== 0n, '<': (sign) => sign < 0n, '<=': (sign) => sign <= 0n, '>': (sign) => sign > 0n, '>=': (sign) => sign >= 0n,
}
const pathOf = (expr: Expr): readonly string[] | null => (expr.kind === 'reference' && expr.reference.root === 'row' ? expr.reference.path : null)
const isBelow = (a: string, b: string): number => (a === b ? 0 : a < b ? -1 : 1)

/** `letters`: a language whose order the texts have, such as `de`. Null: by the number of each sign. */
export function answerOf(question: AcrossQuestion, worked: Worked, titles: Titles, letters: string | null = null): NumbersAnswer {
  const { across: { asked, places }, keys, columns, having, order, limit } = question
  const valueOf = (expr: Expr, line: WorkedLine): WorkedValue => workFormula(expr, (path) => line.values[Number(path[2])] ?? { value: null, why: 'nothing' })
  const keyAt = (line: WorkedLine, at: number): string | null => line.keys[places[at]!] ?? null

  const holds = (expr: Expr, line: WorkedLine): boolean => {
    switch (expr.kind) {
      case 'not': return !holds(expr.of, line)
      case 'logic': return expr.op === 'and' ? holds(expr.left, line) && holds(expr.right, line) : holds(expr.left, line) || holds(expr.right, line)
      case 'compare': {
        const [a, b] = [valueOf(expr.left, line).value, valueOf(expr.right, line).value]
        // as in every question: what is empty is different from everything, and nothing else
        return a && b ? AS_OF[expr.op](minus(a, b).over) : expr.op === '!='
      }
      default: throw new NoNumber('HAVING needs a comparison.')
    }
  }
  const collator = letters === null ? null : new Intl.Collator(letters.replace('_', '-'))
  const ofKeys = (at: number) => (a: WorkedLine, b: WorkedLine): number | null => {
    const [left, right] = [keyAt(a, at), keyAt(b, at)]
    if (left === null || right === null) return left === right ? 0 : null
    const key = keys[at] as CheckedKey
    const kind = columns.find(({ from }) => 'key' in from && from.key === at)?.kind
    // October stands behind September, and not behind January
    if ((key.kind === 'field' && (kind === 'number' || kind === 'whole')) || (key.kind === 'part' && isCycle(key.part))) return Number(minus(exactOf(left)!, exactOf(right)!).over > 0n) - Number(minus(exactOf(left)!, exactOf(right)!).over < 0n)
    return (kind === 'text' && collator?.compare(left, right)) || isBelow(left, right)
  }
  const ofValues = (left: Exact | null, right: Exact | null): number | null => {
    if (!left || !right) return left === right ? 0 : null
    const sign = minus(left, right).over
    return sign < 0n ? -1 : sign > 0n ? 1 : 0
  }
  /** What a line is put in its order by is worked out once: of 20,000 lines each is looked at some thirty times. */
  interface Placed { line: WorkedLine; values: ReadonlyArray<Exact | null> }
  const placed = (line: WorkedLine): Placed => ({ line, values: order.map(({ by }) => ('key' in by ? null : valueOf(by.formula, line).value)) })
  const all = [...order, ...keys.map((_, key) => ({ by: { key }, isDescending: false }))].map(({ by, isDescending }, at) => {
    const ofKey = 'key' in by ? ofKeys(by.key) : null
    const isEmpty = ({ line, values }: Placed): boolean => ('key' in by ? keyAt(line, by.key) : values[at]!) === null
    return (a: Placed, b: Placed): number => {
      const found = ofKey ? ofKey(a.line, b.line) : ofValues(a.values[at]!, b.values[at]!)
      // what is empty stands at the end, whichever way it goes
      return found === null ? Number(isEmpty(a)) - Number(isEmpty(b)) : isDescending ? -found : found
    }
  })

  /** What belongs to no line, such as the claims of somebody whom the other system does not know. It is none of the largest: it stands behind all that have a name, and where it is cut off, a note says so. */
  const isNameless = (line: WorkedLine): boolean => keys.length > 0 && keys.every((_, at) => keyAt(line, at) === null)
  const [named, nameless]: [Placed[], Placed[]] = [[], []]
  for (const line of worked.lines) if (having === null || holds(having, line)) (isNameless(line) ? nameless : named).push(placed(line))
  const inOrder = (a: Placed, b: Placed): number => { for (const compare of all) { const found = compare(a, b); if (found !== 0) return found } return 0 }
  const lines = [...named.sort(inOrder), ...nameless.sort(inOrder)].map(({ line }) => line)
  const shown = lines.slice(0, limit)
  const cut = lines.slice(limit).find(isNameless)
  const divided = new Map(asked.map(({ number }, at) => [String(at), isDivided(number)]))
  const isDividedIn = (expr: Expr): boolean => {
    const path = pathOf(expr)
    return path ? divided.get(path[2]!) === true : expr.kind === 'minus' ? isDividedIn(expr.of) : expr.kind === 'math' && (expr.op === '/' || isDividedIn(expr.left) || isDividedIn(expr.right))
  }
  const rowOf = (line: WorkedLine) => columns.map((column) => ('key' in column.from ? keyAt(line, column.from.key) : numberRead(column, valueOf(column.from.formula, line).value, isDividedIn(column.from.formula))))
  return { columns: [...columns], rows: shown.map(rowOf), more: lines.length > limit, ...(lines[limit] && !isNameless(lines[limit]) && { next: rowOf(lines[limit]) }), notes: [...why(question, shown, valueOf), ...(cut ? beside(columns, rowOf(cut)) : []), ...about(worked, titles)] }
}

/** Two amounts that are changed or divided have more digits than somebody reads. */
function isDivided({ parts, values }: AcrossNumber): boolean {
  const isIn = (expr: Expr): boolean => (expr.kind === 'math' ? expr.op === '/' || isIn(expr.left) || isIn(expr.right) : expr.kind === 'minus' && isIn(expr.of))
  return values.some(({ formula }) => isIn(formula)) || parts.some((part) => part.with !== null || part.calls.some(({ name, args }) => name === 'average' || name === 'percentile' || args.some(isIn)))
}

const WHY: Readonly<Record<NoValue, string>> = {
  nothing: 'nothing is there that counts', divided_by_zero: 'it is divided by something that is 0 there', from_nothing: FROM_NOTHING, not_begun: 'one of its sources has nothing of that time yet, and that is not 0',
}
/** An empty place without a word about it looks like a mistake, or like a 0. */
function why({ columns }: CheckedQuestion, lines: readonly WorkedLine[], valueOf: (expr: Expr, line: WorkedLine) => WorkedValue): string[] {
  return columns.flatMap(({ title, from }) => {
    if (!('formula' in from)) return []
    const reasons = new Map<NoValue, number>()
    for (const line of lines) { const found = valueOf(from.formula, line); if (found.why !== null) reasons.set(found.why, (reasons.get(found.why) ?? 0) + 1) }
    return [...reasons].map(([reason, count]) => `"${title}" has no number${lines.length === 1 ? '' : ` in ${count} of these ${lines.length} lines`}, because ${WHY[reason]}. Say so, and do not write 0.`)
  })
}
/** What is in none of the lines, because nobody knows to which one it belongs. */
function beside(columns: readonly CheckedColumn[], row: ReadonlyArray<string | null>): string[] {
  const names = columns.flatMap(({ title, from }) => ('key' in from ? [`"${title}"`] : []))
  const values = columns.flatMap(({ title, unit, from }, at) => ('key' in from || row[at] === null ? [] : [`"${title}" ${row[at]}${unit ? ` ${unit}` : ''}`]))
  return values.length === 0 ? [] : [`What belongs to no ${listed(names)} is in none of these lines: ${listed(values)}. Say so.`]
}
const listed = (names: readonly string[]): string => (names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`)
/** So begins the note that says since when a number is known. */
export const KNOWN_SINCE = 'The first row of "'
function about({ begins, changed }: Worked, titles: Titles): string[] {
  const known = new Set<string>()
  return [
    ...begins.map(({ number, first }) => `${KNOWN_SINCE}${titles.number(number)}" is of ${first}. Before that day nothing is known of it, so a part of the time that was asked about is missing in this number. Say so.`),
    ...changed.map(({ from, into, with: object }) => `Amounts in ${listed(from)} were changed into ${into} with the rates of "${titles.object(object)}".`),
  ].filter((note) => !known.has(note) && known.add(note))
}
