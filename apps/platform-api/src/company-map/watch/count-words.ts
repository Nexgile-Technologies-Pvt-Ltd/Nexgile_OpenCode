/**
 * Counts for one object of the map how many of its rows have the words by which numbers choose them (CMP-8, docs/cloud/company-map-changes.md; what it means is in words.ts). One question for all words
 * of an object, in the name of a person: whoever is responsible for it, or else who approved it, the first of them who may ask its source and gets every row. It goes the way of their own questions, as
 * the one for a number does, so hidden columns, limits and the record of questions count.
 */
import type { OrgTx } from '@nexgile/db'
import { withoutPapers } from '@nexgile/agent-ontology/checks'
import type { Expr } from '@nexgile/agent-spec/expr'
import { ObjectSchema } from '@nexgile/agent-spec/schema'
import type { CompanyMapKey, CompanyMapNoValue } from '@nexgile/platform-client'
import { closedFor } from '../matches/lists.ts'
import { readerNow } from '../matches/work.ts'
import { nameOf } from '../needs.ts'
import { askRow, NoNumber, type NumberPlace, numberStatement, placeOfNumber, type ReadNumber } from '../numbers/value.ts'
import type { Reader } from '../across/source.ts'
import { sourceByKey } from '../sources/store.ts'
import type { TextRow } from '../store.ts'
import { areChecked, type CountOutcome, keepWhy, nextTime, responsibleFor, textToCount } from './count.ts'
import type { WatchEnv } from './env.ts'
import { lookAtSource } from './look.ts'
import { countsOf, dropCount, keepCount, type KeyCount, lockWatch, type WhyNotCounted } from './store.ts'
import { areOthers, type CountedWords, type ObjectWords, type WordsToCount } from './words.ts'

export const WORDS_TITLE = 'The map counts the words by which numbers choose their rows'
/** So long the question for one object may take. */
const COUNT_MS = 4 * 60_000
/** Each night goes through the whole table. One with more rows than this is counted once a week, because a warehouse is paid by what it reads. */
const MANY_ROWS = 5_000_000
const ALMOST_A_WEEK_MS = (7 * 24 - 6) * 3_600_000

interface ToAsk { reader: Reader; place: NumberPlace; read: Pick<ReadNumber, 'object' | 'lies' | 'timeZone'> }

export async function countWords(env: WatchEnv, orgId: string, id: string, signal: AbortSignal): Promise<CountOutcome> {
  const key: CompanyMapKey = { kind: 'object', id }
  const since = new Date(env.now())
  const begun = await env.db.withOrg(orgId, async (tx): Promise<{ words: ObjectWords; digest: string; asking: ToAsk | { why: WhyNotCounted }; isTooEarly: boolean } | null> => {
    const [text, count] = [await textToCount(tx, key), (await countsOf(tx, [key])).get(nameOf(key))]
    if (!text) await dropCount(tx, key)
    // one that says something else since is wanted anew by the next look
    if (!text || !count?.words || count.words.of !== text.digest) return null
    const asking = await whoAsks(env, tx, text)
    return { words: count.words, digest: count.digest, asking, isTooEarly: 'place' in asking && (await areChecked(tx, [asking.place.connection.id], since)) }
  }, { name: 'company_map.words_begin' })
  if (!begun) return 'gone'
  const { asking, words, digest } = begun
  const asked = 'place' in asking ? [asking.place.connection.id] : []
  const found = begun.isTooEarly ? { why: 'away' as const } : 'place' in asking ? await ask(env, asking, words.wanted, signal) : asking
  signal.throwIfAborted()
  return env.db.withOrg(orgId, async (tx): Promise<CountOutcome> => {
    const at = new Date(env.now())
    await lockWatch(tx)
    const before = (await countsOf(tx, [key])).get(nameOf(key))
    // somebody approved another text meanwhile, which is counted for itself
    if (!before?.words || before.digest !== digest) return 'gone'
    if ('why' in found) return keepWhy(tx, before, found.why, at, async () => begun.isTooEarly || areChecked(tx, asked, since))
    const rows = (asking as ToAsk).place.table.rows.count ?? 0
    const nextAt = await nextTime(tx, key, rows > MANY_ROWS ? new Date(at.getTime() + ALMOST_A_WEEK_MS) : at)
    await keepCount(tx, { ...before, words: { ...before.words, found }, countedAt: at, why: null, tries: 0, nextAt } satisfies KeyCount, at)
    if (areOthers(found, before.words.found)) {
      const source = await sourceByKey(tx, (asking as ToAsk).read.lies.source, { userId: null, manages: true })
      if (source) await lookAtSource(env, tx, source.id, { isCounted: true })
    }
    return 'counted'
  }, { name: 'company_map.words_end' })
}

/** As the one who counts hears it, and as it is kept. Whatever is not listed can be over in an hour: the account was locked, or the source had too much to do. */
const WHY: Partial<Record<CompanyMapNoValue, WhyNotCounted>> = { closed: 'nobody', not_complete: 'nothing' }

async function whoAsks(env: WatchEnv, tx: OrgTx, text: TextRow): Promise<ToAsk | { why: WhyNotCounted }> {
  const object = ObjectSchema.safeParse(withoutPapers(text.content))
  if (!object.success || object.data.table === undefined || !object.data.questions) return { why: 'nothing' }
  const { table, questions } = object.data
  const read = { object: object.data, lies: { table, source: questions.connection }, timeZone: questions.time_zone ?? 'UTC' }
  let why: WhyNotCounted = 'nobody'
  for (const userId of await responsibleFor(tx, text)) {
    const reader = await readerNow(tx, userId)
    if (!reader) continue
    try {
      const place = await placeOfNumber(env, tx, reader, read)
      if (!place.isOwnRows && (await closedFor(tx, reader, { connectionId: place.connection.id, table })) === null) return { reader, place, read }
    } catch (error) {
      if (!(error instanceof NoNumber)) throw error
      // only a Runtime reaches the source
      why = error.why === 'other' ? 'runtime' : WHY[error.why] ?? 'away'
    }
  }
  return { why }
}

const SPOT = { from: 0, to: 0 }
const column = (field: string): Expr => ({ kind: 'reference', reference: { root: 'row', path: [field] }, ...SPOT })
const isWord = (field: string, word: string, isNumber: boolean | undefined): Expr => ({ kind: 'compare', op: '==', left: column(field), right: { kind: 'literal', type: isNumber ? 'whole' : 'text', value: word, ...SPOT }, ...SPOT })
const call = (name: string, ...args: Expr[]): Expr => ({ kind: 'call', name, args, ...SPOT })
/** How many rows have each word, and how many different values the others have: `count(state == "open")`, and `count_different(state, not (state == "open"))`. */
const callsFor = ({ field, words, isNumber }: WordsToCount): Expr[] => {
  const each = words.map((word) => isWord(field, word, isNumber))
  return [...each.map((one) => call('count', one)), call('count_different', column(field), { kind: 'not', of: each.reduce((left, right) => ({ kind: 'logic', op: 'or', left, right, ...SPOT })), ...SPOT })]
}

async function ask(env: WatchEnv, { reader, place, read }: ToAsk, wanted: readonly WordsToCount[], signal: AbortSignal): Promise<CountedWords[] | { why: WhyNotCounted }> {
  const stop = AbortSignal.any([signal, AbortSignal.timeout(COUNT_MS)])
  try {
    // what stands between them is not worked out: each of them is a column of the one row that comes
    const formula = wanted.flatMap(callsFor).reduce((left, right) => ({ kind: 'math', op: '+', left, right, ...SPOT }))
    const statement = numberStatement({ ...read, checked: { formula, where: null, knownWhere: null } }, place, null, new Date(env.now()).toISOString().slice(0, 10))
    const values = (await askRow(env.data, reader, statement, { title: WORDS_TITLE, signal: stop })).map(Number)
    let at = 0
    return wanted.map(({ field, words }): CountedWords => {
      const own = values.slice(at, (at += words.length + 1))
      return { field, table: { schema: place.table.schema, name: place.table.name }, column: read.object.fields[field]?.column ?? field, words, rows: own.slice(0, -1), others: own.at(-1)! }
    })
  } catch (error) {
    signal.throwIfAborted()
    if (stop.aborted) return { why: 'away' }
    if (error instanceof NoNumber) return { why: WHY[error.why] ?? 'away' }
    throw error
  }
}
