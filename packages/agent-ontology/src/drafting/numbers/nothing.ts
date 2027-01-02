/**
 * "A sleeping customer has no order for 90 days" (DRF-2). A model writes it over the orders as `days_between(ordered_on, today()) > 90`, and this counts everybody with an old order, also who ordered
 * yesterday. Or it takes the one day that a customer has, which is the day on which they came. Only a column with the day of the last one says since when nothing happened. Pure.
 */
import type { Expr } from '@nexgile/agent-spec/expr'
import { TURNED } from './back.ts'
import { columnIn } from './parts.ts'

/** "No", "without", "never" and their like, as whole words in writings with spaces. "Plus" of French is "more" as well, and is not among them. */
const NONE = new RegExp(`(?<![\\p{L}\\p{M}])(?:${[
  "no|not|none|never|nothing|nobody|without|\\p{L}+n['’]t", 'ohne|kein\\p{L}{0,2}|nicht|nichts|nie|niemand|niemals', 'sans|aucun\\p{L}{0,2}|pas|rien|jamais', 'sin|ning[uú]n\\p{L}{0,2}|nada|nunca', 'senza|nessun\\p{L}?|non|mai',
  'sem|nenhum\\p{L}?|n[aã]o', 'zonder|geen|niet|nooit', 'bez|nie|żadn\\p{L}+', 'без|не|нет|ни', 'و?(?:بدون|دون|لم|لا|ليس|ليست|لن)', 'बिना|नहीं',
].join('|')})(?![\\p{L}\\p{M}])|n['’]a pas|ない|なく|なかった|なし|無し|ません|未|[没沒无無不]|없|않|못|ไม่`, 'iu')
const LAST = new RegExp(`(?<![\\p{L}\\p{M}])(?:${[
  'last|latest|most recent|previous', 'letzt\\p{L}{0,2}|j[uü]ngst\\p{L}{0,2}', 'derni[eè]re?s?', '[uú]ltim[oaie]s?', 'laatste', 'ostatni\\p{L}{0,3}', 'последн\\p{L}{1,3}', 'ال?[آا]?خر|[آا]خر|الأخيرة?|[اأ]خير', 'अंतिम|आख़िरी|पिछला',
].join('|')})(?![\\p{L}\\p{M}])|最終|最後|最后|最近|最新|直近|前回|上次|마지막|최근|최종|ล่าสุด`, 'iu')

/** Whether a sentence speaks of something that did not happen, or since when it last did. */
export const speaksOfNone = (text: string): boolean => NONE.test(text) || LAST.test(text)
/** Whether the words of a column say that it has the day of the last one. */
export const isOfLast = (words: readonly string[]): boolean => words.some((one) => LAST.test(one.replaceAll('_', ' ')))

const OTHERWISE: Readonly<Record<string, string>> = { '<': '>=', '<=': '>', '>': '<=', '>=': '<' }
const isToday = (expr: Expr | undefined): boolean => expr?.kind === 'call' && expr.name === 'today'
/** Each "this lies more than 90 days back" in a formula or a condition, with its column. */
export function longAgoIn(expr: Expr, isNot = false): Array<{ column: string; days: number }> {
  if (expr.kind === 'not') return longAgoIn(expr.of, !isNot)
  if (expr.kind === 'minus') return longAgoIn(expr.of, isNot)
  if (expr.kind === 'call') return expr.args.flatMap((one) => longAgoIn(one, isNot))
  if (expr.kind !== 'compare') return 'left' in expr ? [...longAgoIn(expr.left, isNot), ...longAgoIn(expr.right, isNot)] : []
  const isTurned = expr.left.kind === 'literal'
  const [left, right, said] = isTurned ? [expr.right, expr.left, TURNED[expr.op]] : [expr.left, expr.right, expr.op as string]
  const op = isNot ? OTHERWISE[said ?? ''] : said
  if (left.kind !== 'call' || left.name !== 'days_between' || !isToday(left.args[1]) || right.kind !== 'literal' || right.type !== 'whole' || (op !== '>' && op !== '>=') || Number(right.value) < 2) return []
  const column = columnIn(left.args[0]!)
  return column === null ? [] : [{ column, days: Number(right.value) }]
}
/** The columns beside these of which something else is said: that they are empty, or which text they have or have not. */
export function saidBeside(expr: Expr, columns: ReadonlySet<string>, isNot = false): Array<{ column: string; isEmpty: boolean; text: string | null }> {
  if (expr.kind === 'not') return saidBeside(expr.of, columns, !isNot)
  if (expr.kind === 'call' && expr.name === 'is_missing') {
    const empty = columnIn(expr.args[0]!)
    return isNot || empty === null || columns.has(empty) ? [] : [{ column: empty, isEmpty: true, text: null }]
  }
  if (expr.kind === 'call') return expr.args.flatMap((one) => saidBeside(one, columns, isNot))
  if (expr.kind !== 'compare') return 'left' in expr ? [...saidBeside(expr.left, columns, isNot), ...saidBeside(expr.right, columns, isNot)] : []
  const [of, value] = expr.left.kind === 'literal' ? [expr.right, expr.left] : [expr.left, expr.right]
  const column = columnIn(of)
  return column === null || columns.has(column) || value.kind !== 'literal' ? [] : [{ column, isEmpty: false, text: value.type === 'text' ? value.value : null }]
}
