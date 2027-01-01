/**
 * "How many pieces of lamp L-20 did we sell" came as 0, because the query looked for the name "L-20", and nothing is called so (PRV-2, #2477). Whether a 0 comes from a text that stands in no row is for
 * the sources to say. They are asked like by any other question, with the rights of whoever asks.
 */
import { checkQuestion, type CheckedQuestion } from '@nexgile/agent-spec/asked'
import { allOf } from '@nexgile/agent-spec/meanings'
import { neverThere as sayNeverThere } from '@nexgile/shared/databases/answer-notes'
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
