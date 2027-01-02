/**
 * "How many customers have a running service contract and ordered nothing in the last 180 days?" was answered with those who had ordered something before these days: `EXISTS (… ordered_on < …)`, and nothing
 * in the query said "nothing" any more (#2481). Whoever says "nothing" or "never" asks for those of whom there is none. When nothing in the query says it, besides what every good query leaves out anyway,
 * the model hears it once, and the card says it when the query stays as it is.
 */
import { type Askable, type AskedExpr, type AskedQuery, type CheckedQuestion, columnsNamed, conditionsOf, everyTableOf, isMark, parseQuery, usualOf } from '@nexgile/agent-spec/asked'

/** "Non hanno mai ordinato". In German and French the same word is May. */
const MAI = String.raw`(?<=(?<!\p{L})(?:non|senza|nessuno)\s(?:\p{L}+['’\s]\s?){0,4})mai(?!\p{L})`
/** Only the words that leave nothing over. "Not paid" can be a state that says so, and "without tax" is a kind of amount. */
const NONE = new RegExp([
  String.raw`(?<![\p{L}\p{M}])(?:nothing|never|nobody|no one|nichts|nie(?:mals)?|niemand|rien|jamais|personne n(?:e|['’])|nada|nunca|jam[áa]s|nadie|niente|nulla|nessuno|ningu[ée]m|niets|nooit|कभी नहीं|कुछ (?:भी )?नहीं|أبدا|أبدًا|قط|أي شيء)(?![\p{L}\p{M}])`,
  MAI,
  '一度も|何も|誰も|从未|從未|从来没|從來沒|什么都没|什麼都沒|한 ?번도|전혀|아무것도|아무도',
].join('|'), 'iu')
/** "Never missed a month" says that there is one in each, and "never mind" says nothing. */
const AND_YET = /^\s+(?:\p{L}+\s+)?(?:miss|fail|skip|mind|gefehlt|fehl|verpasst|ausgelassen|manqu|rat[ée]|falt|fall|manc|salt|perd)/iu
/** The day on which something left. */
const LEFT = /^(?:left|gone|merged)(?:_(?:on|at|date|into|day))?$/i

/** As the map writes it. */
const A_TEXT = /"(?:[^"\\]|\\.)*"/g

/** What is asked for being empty, as SQL says it and as the map does. Null: nothing is. */
export const emptyIn = (expr: AskedExpr): AskedExpr | null => (expr.kind === 'missing' ? expr.of : expr.kind === 'call' && /^is_missing$/i.test(expr.name) ? (expr.args[0] ?? null) : null)
const isNumber = (expr: AskedExpr, value: number): boolean => expr.kind === 'number' && Number(expr.value) === value
function partsOf(expr: AskedExpr): AskedExpr[] {
  switch (expr.kind) {
    case 'call': return [...expr.args, ...(expr.only === null ? [] : [expr.only])]
    case 'compare': case 'math': case 'logic': return [expr.left, expr.right]
    case 'not': case 'minus': case 'missing': case 'like': return [expr.of]
    case 'between': return [expr.of, expr.low, expr.high]
    case 'in': return [expr.of, ...expr.values]
    case 'over': return expr.of === null ? [] : [expr.of]
    default: return []
  }
}
const namesIn = (expr: AskedExpr): string[] => (expr.kind === 'name' ? [expr.name.toLowerCase()] : partsOf(expr).flatMap(namesIn))

/** Whether the query says somewhere that there is none of something. `isUsual`: a column by which nearly every query leaves something out. What is hard to read counts as said. */
function saysNone(query: AskedQuery, isUsual: (name: string) => boolean): boolean {
  const isOfMore = (expr: AskedExpr): boolean => namesIn(expr).some((name) => !isUsual(name))
  const says = (expr: AskedExpr, beside: readonly string[] = []): boolean => {
    const empty = emptyIn(expr)
    if (empty !== null) return namesIn(empty).some((name) => !isUsual(name) && !beside.includes(name))
    switch (expr.kind) {
      // "no end, or one that is still to come": a contract that runs
      case 'logic': return expr.op === 'and' ? says(expr.left) || says(expr.right) : says(expr.left, namesIn(expr.right)) || says(expr.right, namesIn(expr.left))
      case 'not': return emptyIn(expr.of) === null && (expr.of.kind === 'rows' || isOfMore(expr.of))
      case 'compare': {
        const [left, right] = [expr.left, expr.right]
        if (['=', '<='].includes(expr.op) ? isNumber(right, 0) : expr.op === '<' && isNumber(right, 1)) return true
        // the last day on which there was one lies before another day
        if ([left, right].some((side) => side.kind === 'call' && /^(?:max|min)$/i.test(side.name))) return true
        return (expr.op === '<>' || [left, right].some((side) => side.kind === 'flag' && !side.value)) ? isOfMore(expr) : partsOf(expr).some((one) => says(one))
      }
      case 'case': case 'over': case 'place': return true
      // all of them less those who have one
      case 'math': return expr.op === '-' || partsOf(expr).some((one) => says(one))
      case 'rows': return saysNone(expr.query, isUsual)
      default: return partsOf(expr).some((one) => says(one))
    }
  }
  const all = [query.where, query.having, query.kept ?? null, ...query.joins.map(({ on }) => on), ...query.items.map(({ expr }) => expr)]
  for (let around = query.around; around !== undefined; around = around.before) all.push(around.where, ...around.items.map(({ expr }) => expr))
  return all.some((expr) => expr !== null && says(expr))
}

/** The word that says "none", as the question has it, when the query says it nowhere. Null: it says it, or a number of the company does, or nobody asks for none. */
export function noneLeftOut(asking: string, text: string, question: CheckedQuestion, askable: Askable): string | null {
  const plain = asking.normalize('NFC')
  const found = NONE.exec(plain)
  if (found === null || AND_YET.test(plain.slice(found.index + found[0].length))) return null
  const parsed = parseQuery(text, { mayChoose: true, mayWorkOn: true })
  if (!parsed.ok) return null
  const ids = new Set(everyTableOf(question).map(({ id }) => id))
  const marks = new Set(askable.tables.flatMap(({ id, fields }) => (ids.has(id) ? [...Object.entries(fields).flatMap(([name, field]) => (isMark(name, field) ? [name.toLowerCase()] : [])), ...usualOf(askable, id).flatMap((one) => [...columnsNamed(one)])] : [])))
  const isUsual = (name: string): boolean => marks.has(name) || LEFT.test(name)
  const used = new Set(question.used.numbers)
  const isSaid = [...askable.numbers, ...(askable.overThings?.numbers ?? [])].some(({ id, title, description, written }) => used.has(id) && (NONE.test(`${title} ${description ?? ''}`) || /\bis_missing\b/.test(written.formula)
    || conditionsOf(written.where ?? '').some((one) => /\bnot\b|!=|\bis_missing\b|<|== 0/.test(one) && [...columnsNamed(one.replace(A_TEXT, "''"))].some((name) => !isUsual(name)))))
  return isSaid || saysNone(parsed.query, isUsual) ? null : found[0]
}
