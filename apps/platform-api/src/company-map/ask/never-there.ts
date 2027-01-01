/**
 * "How many pieces of lamp L-20 did we sell" came as 0, because the query looked for the name "L-20", and nothing is called so (PRV-2, #2477). Whether a 0 comes from a text that stands in no row is for
 * the sources to say. They are asked like by any other question, with the rights of whoever asks.
 */
import { type AskedExpr, checkQuestion, type CheckedQuestion, parseQuery } from '@nexgile/agent-spec/asked'
import { allOf } from '@nexgile/agent-spec/meanings'
import { neverThere as sayNeverThere, noLineFor } from '@nexgile/shared/databases/answer-notes'
import { memberNow } from '../../authz/own-roles.ts'
import type { DataEnv } from '../../data-connections/env.ts'
import type { AcrossAnswer } from '../across/ask.ts'
import { openMap } from '../across/map.ts'
import type { AskingMap } from './with-map.ts'

/** So many texts are looked for, and no more: each is a question to a source. */
const MOST_TEXTS = 3
interface Compared { object: string; field: string; text: string }

/** The texts of which a row has to have one exactly. One of several (`IN`, `OR`) can be missing without a loss. */
function comparedIn({ where, tables, chosen = [], across }: CheckedQuestion): Compared[] {
  const ids = new Map([...tables, ...chosen.flatMap((one) => one.tables)].map(({ as, id }) => [as, id]))
  const wanted = [where, ...chosen.filter(({ isNot }) => !isNot).map((one) => one.where), ...(across?.asked ?? []).map((one) => one.wanted.where?.expr ?? null)]
  return wanted.flatMap((one) => (one === null ? [] : allOf(one))).flatMap((one) => {
    if (one.kind !== 'compare' || one.op !== '==') return []
    const [column, text] = one.left.kind === 'reference' ? [one.left, one.right] : [one.right, one.left]
    if (column.kind !== 'reference' || column.reference.root !== 'row' || text.kind !== 'literal' || text.type !== 'text' || !/\p{L}/u.test(text.value)) return []
    const path = column.reference.path
    // in a question for numbers over several sources a column is `[object, field]`, in every other one `t0.field`
    const [table, field] = path.length === 2 ? [path[0]!, path[1]!] : [path[0]!.slice(0, path[0]!.lastIndexOf('.')), path[0]!.slice(path[0]!.lastIndexOf('.') + 1)]
    return [{ object: ids.get(table) ?? table, field, text: text.value }]
  })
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
 * was cut off.
 */
export function withoutLine(query: string, { rows, isCut }: Pick<AcrossAnswer, 'rows' | 'isCut'>): string[] {
  const parsed = rows.length === 0 || isCut ? null : parseQuery(query, { mayChoose: true })
  if (!parsed?.ok || !parsed.query.where || (parsed.query.limit !== null && rows.length >= parsed.query.limit)) return []
  const columns = rows[0]!.map((_, n) => new Set(rows.map((row) => row[n])))
  const gone = partsOf(parsed.query.where).flatMap((one) => {
    const list = listIn(one)
    const shown = columns.find((values) => list.some((text) => values.has(text)))
    return shown === undefined ? [] : list.filter((text) => !shown.has(text))
  })
  return gone.length === 0 ? [] : [noLineFor([...new Set(gone)])]
}

const quoted = (name: string): string => `"${name.replaceAll('"', '""')}"`
/** What no row has, each in a sentence for whoever reads the 0. `ask` puts one small question. */
export async function neverThere(env: DataEnv, { orgId, userId }: AskingMap, question: string, ask: (query: string) => Promise<{ answer: AcrossAnswer | null }>): Promise<string[]> {
  const texts = await env.db.withOrg(orgId, async (tx) => {
    const standing = await memberNow(tx, userId)
    if (!standing) return []
    const { askable } = await openMap(tx, { userId, standing, isPerson: false }, env.now())
    const checked = checkQuestion(question, askable, { today: new Date(env.now()).toISOString().slice(0, 10), limit: 1 })
    if (!checked.ok) return []
    return comparedIn(checked.question).flatMap(({ object, field, text }) => {
      const table = askable.tables.find(({ id }) => id === object)
      return table && Object.hasOwn(table.fields, field) ? [{ of: table.title, title: table.fields[field]!.title ?? field, text, query: `SELECT count(*) AS n FROM ${quoted(table.name)} WHERE ${quoted(field)} = '${text.replaceAll("'", "''")}'` }] : []
    })
  }, { name: 'map_ask.never_there' })
  const one = [...new Map(texts.map((text) => [text.query, text])).values()].slice(0, MOST_TEXTS)
  const found = await Promise.all(one.map(async ({ query }) => (await ask(query)).answer?.rows[0]?.[0]))
  return one.flatMap(({ of, title, text }, n) => (Number(found[n] ?? NaN) === 0 ? [sayNeverThere(of, text, title)] : []))
}
