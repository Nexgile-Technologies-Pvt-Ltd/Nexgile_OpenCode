/**
 * "How many pieces of lamp L-20 did we sell" came as 0, because the query looked for the name "L-20", and nothing is called so (PRV-2, #2477). Whether a 0 comes from a text that stands in no row is for
 * the sources to say. They are asked like by any other question, with the rights of whoever asks.
 */
import { type AskedExpr, checkQuestion, type CheckedQuestion, isSameWritten, ONE_LINE, parseQuery, SEVERAL_WAYS } from '@nexgile/agent-spec/asked'
import type { Expr } from '@nexgile/agent-spec/expr'
import { allOf, partsOf as allParts } from '@nexgile/agent-spec/meanings'
import { neverLeftOut, neverThere as sayNeverThere, neverThereAny, noLineFor } from '@nexgile/shared/databases/answer-notes'
import { memberNow } from '../../authz/own-roles.ts'
import type { DataEnv } from '../../data-connections/env.ts'
import type { AcrossAnswer } from '../across/ask.ts'
import { openMap } from '../across/map.ts'
import { READ_AGAIN } from './what-stands-there.ts'
import type { AskingMap } from './with-map.ts'

/** So many texts are looked for, and no more: each is a question to a source. */
const MOST_TEXTS = 3
/** `others`: the rest of a list of which a row has to have one. */
interface Compared { object: string; field: string; text: string; others?: string[] }

/** `t0.status == 'cancelled'`, either way round: the column and the text. In a question for numbers over several sources a column is `[object, field]`, in every other one `t0.field`. */
function textOf(one: Expr, op: '==' | '!=', ids: ReadonlyMap<string, string>): Compared | null {
  if (one.kind !== 'compare' || one.op !== op) return null
  const [column, text] = one.left.kind === 'reference' ? [one.left, one.right] : [one.right, one.left]
  if (column.kind !== 'reference' || column.reference.root !== 'row' || text.kind !== 'literal' || text.type !== 'text' || !/\p{L}/u.test(text.value)) return null
  const path = column.reference.path
  const [table, field] = path.length === 2 ? [path[0]!, path[1]!] : [path[0]!.slice(0, path[0]!.lastIndexOf('.')), path[0]!.slice(path[0]!.lastIndexOf('.') + 1)]
  return { object: ids.get(table) ?? table, field, text: text.value }
}
const idsIn = ({ tables, chosen = [] }: CheckedQuestion): Map<string, string> => new Map([...tables, ...chosen.flatMap((one) => one.tables)].map(({ as, id }) => [as, id]))

const isDifference = (formula: Expr): boolean => [...allParts(formula)].some((one) => one.kind === 'math' && (one.op === '+' || one.op === '-'))
/** What each row fulfils that a sum or a count of a formula goes through: `count(state == "open")`. */
const insideOf = (formula: Expr): Expr[] => [...allParts(formula)].flatMap((one) => (one.kind === 'call' ? one.args[one.name === 'count' ? 0 : 1] ?? [] : []))
/**
 * The texts by which an approved number chooses its rows. They are the company's, and a source that writes its words in another way since makes the number 0 (../watch/words.ts). Of a difference nobody
 * knows which side makes it 0.
 */
function comparedInNumbers(question: CheckedQuestion): Compared[] {
  const formulas = question.columns.flatMap(({ from }) => ('formula' in from && !isDifference(from.formula) ? [from.formula] : []))
  const parts = (question.across?.asked ?? []).flatMap(({ number }) => (number.values.some(({ formula }) => isDifference(formula)) ? [] : number.parts))
  const conditions = [...formulas.flatMap(insideOf), ...parts.flatMap(({ calls, where }) => [...calls.flatMap(insideOf), ...(where ? [where] : [])])]
  const ids = idsIn(question)
  return conditions.flatMap(allOf).flatMap((one) => textOf(one, '==', ids) ?? [])
}

/**
 * "The North and the South", asked as `name IN ('North', 'South')` of a column that holds their German names: a list makes the 0 when none of its texts is there. Only when each part of it is a text
 * of the same column, because any other part can have let rows through.
 */
function listOf(expr: Expr, ids: ReadonlyMap<string, string>): Compared | null {
  const ways = (one: Expr): Expr[] => (one.kind === 'logic' && one.op === 'or' ? [...ways(one.left), ...ways(one.right)] : [one])
  const texts = ways(expr).map((one) => textOf(one, '==', ids))
  const first = texts[0]
  if (!first || !texts.every((one) => one !== null && one.object === first.object && one.field === first.field)) return null
  const others = [...new Set(texts.map((one) => one!.text))].filter((text) => text !== first.text)
  return others.length === 0 ? first : { ...first, others }
}
/** The texts of which a row has to have one exactly. One of several (`IN`, `OR`) can be missing without a loss, and all of them cannot. */
function comparedIn(question: CheckedQuestion): Compared[] {
  const [ids, { where, chosen = [], across }] = [idsIn(question), question]
  const wanted = [where, ...chosen.filter(({ isNot }) => !isNot).map((one) => one.where), ...(across?.asked ?? []).map((one) => one.wanted.where?.expr ?? null)]
  return wanted.flatMap((one) => (one === null ? [] : allOf(one))).flatMap((one) => listOf(one, ids) ?? [])
}
/** The texts that it leaves out anywhere, also inside of `FILTER` and of `NOT IN`. */
function leftOutIn(question: CheckedQuestion): Compared[] {
  const [ids, { where, columns, chosen = [], across }] = [idsIn(question), question]
  const inside = (one: Expr, isNot: boolean): Compared[] => {
    if (one.kind === 'not') return inside(one.of, !isNot)
    if (one.kind === 'call') return one.args.flatMap((part) => inside(part, isNot))
    if (one.kind === 'logic' || one.kind === 'math') return [...inside(one.left, isNot), ...inside(one.right, isNot)]
    const own = textOf(one, isNot ? '==' : '!=', ids)
    return own === null ? [] : [own]
  }
  const all = [where, ...chosen.map((one) => one.where), ...columns.map(({ from }) => ('formula' in from ? from.formula : null)), ...(across?.asked ?? []).map((one) => one.wanted.where?.expr ?? null)]
  return all.flatMap((one) => (one === null ? [] : inside(one, false)))
}

/** The texts of a list (`IN`, or the same with `OR`) that one column of a row can have. */
function listIn(expr: AskedExpr): string[] {
  const textIn = (one: AskedExpr): string[] => (one.kind === 'text' ? [one.value] : [])
  const ways = (one: AskedExpr): AskedExpr[] => (one.kind === 'logic' && one.op === 'or' ? [...ways(one.left), ...ways(one.right)] : [one])
  const columns = new Set<string>()
  const texts = ways(expr).map((one) => {
    const [column, values] = one.kind === 'in' ? [one.of, one.values] : one.kind === 'compare' && one.op === '=' ? [one.left, [one.right]] : [null, []]
    if (column?.kind === 'name') columns.add(`${column.table ?? ''}.${column.name}`)
    return column?.kind === 'name' ? values.flatMap(textIn) : []
  })
  return columns.size === 1 && texts.every((one) => one.length > 0) ? [...new Set(texts.flat())] : []
}
const partsOf = (expr: AskedExpr): AskedExpr[] => (expr.kind === 'logic' && expr.op === 'and' ? [...partsOf(expr.left), ...partsOf(expr.right)] : [expr])

/**
 * Five customers were named, and four lines came: one of them had sent no claim. Whoever reads the four has to hear of the fifth. Only where a column shows others of the same list, and where no line
 * was cut off. "BERLIN" is not missing where the answer says that it is in the line of "Berlin" (#2481).
 */
export function withoutLine(query: string, { rows, isCut, notes }: Pick<AcrossAnswer, 'rows' | 'isCut' | 'notes'>): string[] {
  const parsed = rows.length === 0 || isCut ? null : parseQuery(query, { mayChoose: true, mayWorkOn: true })
  if (!parsed?.ok || parsed.query.around || !parsed.query.where || (parsed.query.limit !== null && rows.length >= parsed.query.limit)) return []
  const areTogether = notes.some((note) => note.includes(SEVERAL_WAYS) && note.includes(ONE_LINE))
  const columns = rows[0]!.map((_, n) => new Set(rows.map((row) => row[n])))
  const gone = partsOf(parsed.query.where).flatMap((one) => {
    const list = listIn(one)
    const shown = columns.find((values) => list.some((text) => values.has(text)))
    if (shown === undefined) return []
    const isIn = (text: string): boolean => shown.has(text) || (areTogether && [...shown].some((value) => value != null && isSameWritten(value, text)))
    return list.filter((text) => !isIn(text))
  })
  return gone.length === 0 ? [] : [noLineFor([...new Set(gone)])]
}

const quoted = (name: string): string => `"${name.replaceAll('"', '""')}"`
const written = (text: string): string => `'${text.replaceAll("'", "''")}'`
/** What no row has, each in a sentence. `ask` puts one small question. */
async function notFound(env: DataEnv, { orgId, userId }: AskingMap, question: string, { textsIn, say, ask }: {
  textsIn: (question: CheckedQuestion) => Compared[]
  say: (table: string, text: string, field: string, /** They see only some rows of the table. */ isPartly: boolean, others: readonly string[]) => string
  ask: (query: string) => Promise<{ answer: AcrossAnswer | null }>
}): Promise<Array<{ column: string; isThere: boolean; says: string }>> {
  const texts = await env.db.withOrg(orgId, async (tx) => {
    const standing = await memberNow(tx, userId)
    if (!standing) return []
    const { askable } = await openMap(tx, { userId, standing, isPerson: false }, env.now())
    const checked = checkQuestion(question, askable, { today: new Date(env.now()).toISOString().slice(0, 10), ...READ_AGAIN })
    if (!checked.ok) return []
    return textsIn(checked.question).flatMap(({ object, field, text, others = [] }) => {
      const table = askable.tables.find(({ id }) => id === object)
      return table && Object.hasOwn(table.fields, field) ? [{ of: table.title, title: table.fields[field]!.title ?? field, text, others, column: `${object}.${field}`, query: `SELECT count(*) AS n FROM ${quoted(table.name)} WHERE ${quoted(field)} ${others.length === 0 ? `= ${written(text)}` : `IN (${[text, ...others].map(written).join(', ')})`}` }] : []
    })
  }, { name: 'map_ask.never_there' })
  const one = [...new Map(texts.map((text) => [text.query, text])).values()].slice(0, MOST_TEXTS)
  const found = await Promise.all(one.map(async ({ query }) => (await ask(query)).answer))
  return one.map(({ of, title, text, others, column }, n) => ({ column, isThere: Number(found[n]?.rows[0]?.[0] ?? NaN) !== 0, says: say(of, text, title, (found[n]?.part.length ?? 0) > 0, others) }))
}
/** For whoever reads the 0. `inNumbers`: because of a condition of the company, which no other query of a model repairs. */
export async function neverThere(env: DataEnv, asking: AskingMap, question: string, ask: (query: string) => Promise<{ answer: AcrossAnswer | null }>): Promise<{ inQuery: string[]; inNumbers: string[] }> {
  const look = async (textsIn: (question: CheckedQuestion) => Compared[]): Promise<string[]> => (await notFound(env, asking, question, { textsIn, say: (of, text, title, isPartly, others) => (others.length === 0 ? sayNeverThere(of, text, title, isPartly) : neverThereAny(of, [text, ...others], title, isPartly)), ask })).flatMap(({ isThere, says }) => (isThere ? [] : [says]))
  const inQuery = await look(comparedIn)
  return { inQuery, inNumbers: inQuery.length > 0 ? [] : await look(comparedInNumbers) }
}

/**
 * "Without the cancelled orders", asked as `status <> 'cancelled'` of a source that writes the word in Arabic: nothing is left out, the cancelled ones are in the number, and it looks right. Only what
 * the query itself writes: the conditions of an approved number are the company's. Of several texts for one column one may be missing, because whoever lists them cannot know which one is used.
 */
export async function neverLeft(env: DataEnv, asking: AskingMap, question: string, ask: (query: string) => Promise<{ answer: AcrossAnswer | null }>): Promise<string[]> {
  if (!/<>|!=|\bnot\b/i.test(question)) return []
  const isWritten = ({ text }: Compared): boolean => question.includes(written(text))
  const all = await notFound(env, asking, question, { textsIn: (checked) => leftOutIn(checked).filter(isWritten), say: neverLeftOut, ask })
  return all.flatMap(({ column, isThere, says }) => (isThere || all.some((other) => other.column === column && other.isThere) ? [] : [says]))
}
