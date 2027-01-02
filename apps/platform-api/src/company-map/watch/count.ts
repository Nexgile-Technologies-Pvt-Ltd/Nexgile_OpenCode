/**
 * Counts for one entry how many of its keys find their partner in another source (CMP-8, docs/cloud/company-map-changes.md): a thing, a link to a thing, or a match.
 *
 * It is the check that a person sees beside the entry (`checkMap`), with the rule that the map says, in the name of a person: whoever is responsible for the entry, or else who approved it. Each
 * question goes the way of their own ones (across/source.ts): their right to the source, closed tables, hidden columns, limits and the record of questions count, and somebody who gets only some rows
 * of a table counts nothing for everybody. The pairs of a match are counted each night as it is, so nobody is asked for it again.
 *
 * Kept are numbers and the names of tables. No key leaves the memory of this process.
 */
import type { OrgTx } from '@nexgile/db'
import { checkMap, databasesOf, type DatabaseToCheck, type Found, type RowQuestions } from '@nexgile/agent-ontology/checks'
import type { EntryContent, MapEntry } from '@nexgile/agent-ontology/entry'
import type { CompanyMapKey } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { connectionById } from '../../data-connections/store.ts'
import { EVERYTHING } from '../access.ts'
import { type PersonSource, type Reader, sourceOfPerson } from '../across/source.ts'
import { closedFor, tableOf } from '../matches/lists.ts'
import { keepOf, nextNight } from '../matches/store.ts'
import { readerNow } from '../matches/work.ts'
import { keyOfName, nameOf, namesIn, partsIn } from '../needs.ts'
import { memberNamed } from '../people.ts'
import { sourceByKey } from '../sources/store.ts'
import { waysTo } from '../sources/ways.ts'
import { readTexts, type TextRow } from '../store.ts'
import type { WatchEnv } from './env.ts'
import { lookAtSource } from './look.ts'
import { isOfPartners, isWorthALook, type PairCount, placeOfPart, rounded } from './partners.ts'
import { countsOf, dropCount, keepCount, type KeyCount, lockWatch, watchedOf, type WhyNotCounted } from './store.ts'

export const COUNT_TITLE = 'The map counts which keys find their partner'
const PROGRAM = { userId: null, manages: true }
const HOUR = 3_600_000
/** A source that is away is asked again after an hour, so often, and then in the next night. */
const MOST_TRIES = 3
/** A source that is being checked, such as after "Look again", is asked as soon as that is over: the list of its tables can be an old one until then, and the check closes what is open to it. */
const WHILE_CHECKED_MS = 20_000
/** So long the questions for one entry may take, all of them together. */
const COUNTS_MS = 4 * 60_000
/** After the night of a match its numbers are there. */
const AFTER_MATCH_MS = HOUR

type Counted = { pairs: PairCount[] } | { why: WhyNotCounted }
/** An entry with the texts that it names, and how each of its sources is reached for the person in whose name it is counted. */
interface ToAsk { text: TextRow; names: TextRow[]; reader: Reader; ways: Map<string, string>; /** What is the matter when nothing comes out: somebody may not ask all of its sources, or one of them is away. */ otherwise: WhyNotCounted }

/** `too_early`: a source is being checked. */
export type CountOutcome = 'gone' | 'counted' | 'too_early' | WhyNotCounted

export async function countEntry(env: WatchEnv, orgId: string, key: CompanyMapKey, signal: AbortSignal): Promise<CountOutcome> {
  const since = new Date(env.now())
  const begun = await env.db.withOrg(orgId, async (tx): Promise<{ text: TextRow; counted: Counted | ToAsk } | null> => {
    const text = await textToCount(tx, key)
    if (text) return { text, counted: key.kind === 'match' ? await countedByMatch(tx, text) : await whoCounts(env, tx, text) }
    await dropCount(tx, key)
    return null
  }, { name: 'company_map.count_begins' })
  if (!begun) return 'gone'
  const { text, counted } = begun
  const asked = 'reader' in counted ? [...counted.ways.values()] : []
  const isTooEarly = asked.length > 0 && (await env.db.withOrg(orgId, (tx) => areChecked(tx, asked, since), { name: 'company_map.count_waits' }))
  const found: Counted = isTooEarly ? { why: 'away' } : 'reader' in counted ? await ask(env, counted, signal) : counted
  signal.throwIfAborted()
  return env.db.withOrg(orgId, (tx) => keep(env, tx, text, found, async () => isTooEarly || areChecked(tx, asked, since)), { name: 'company_map.count_ends' })
}

/** An entry that counts, or that gives no answer since its source changed. */
export async function textToCount(tx: OrgTx, key: CompanyMapKey): Promise<TextRow | null> {
  const [text] = await readTexts(tx, EVERYTHING, { keys: [key] })
  if (!text || text.state === 'approved') return text ?? null
  return (await watchedOf(tx, null, { isFound: true })).some((row) => nameOf(row.key) === nameOf(key)) ? text : null
}

// ── a thing, and a link to one ───────────────────────────────────────────────

/** The objects and things that an entry names, and the objects of those things. */
async function namedBy(tx: OrgTx, text: TextRow): Promise<TextRow[]> {
  const found = new Map<string, TextRow>()
  for (let from: readonly TextRow[] = [text]; from.length > 0;) {
    const wanted = [...new Set(from.flatMap(({ kind, content }) => namesIn(kind, content).map(nameOf)))].filter((name) => !found.has(name) && (name.startsWith('object/') || name.startsWith('thing/')))
    from = await readTexts(tx, EVERYTHING, { keys: wanted.map(keyOfName) })
    for (const one of from) found.set(nameOf({ kind: one.kind, id: one.content.id }), one)
    // an object names nothing that has keys
    from = from.filter(({ kind }) => kind === 'thing')
  }
  return [...found.values()]
}

const tableIn = ({ table, source }: EntryContent): string | null => {
  if (typeof table === 'string') return table
  const places = (Array.isArray(source) ? source : [source]).flatMap((one: { kind?: unknown; place?: unknown } | undefined) => (one?.kind === 'database' && typeof one.place === 'string' ? [one.place] : []))
  return places[0] ?? null
}

/** Who is responsible for an entry, and then whoever approved it. */
export async function responsibleFor(tx: OrgTx, { content: { owner }, approvers }: TextRow): Promise<string[]> {
  const responsible = typeof owner === 'string' && owner.startsWith('person:') ? ((await memberNamed(tx, owner))?.id ?? null) : null
  return [...new Set([...(responsible ? [responsible] : []), ...approvers])]
}

/** In whose name it is counted: the first of these who reaches most of its sources, and gets every row there. */
export async function whoCounts(env: WatchEnv, tx: OrgTx, text: TextRow): Promise<ToAsk | { why: WhyNotCounted }> {
  const names = await namedBy(tx, text)
  /** The tables of each source that are asked. */
  const places = new Map<string, Set<string>>()
  const add = (source: string, object: EntryContent | undefined) => {
    const table = object && tableIn(object)
    if (table) places.set(source, (places.get(source) ?? new Set()).add(table))
  }
  const objects = new Map(names.flatMap(({ kind, content }) => (kind === 'object' ? [[content.id, content] as const] : [])))
  const parts = [text, ...names].flatMap(({ kind, content }) => (kind === 'thing' ? partsIn(content) : []))
  for (const { source, object } of parts) add(source, objects.get(object))
  const ofParts = new Set(parts.map(({ object }) => object))
  for (const [id, object] of objects) if (!ofParts.has(id)) for (const source of databasesOf(object)) add(source, object)
  if (places.size === 0) return { why: 'nothing' }

  /** Without these there is nothing to hold a key against: where the thing leads, and where the key of a link is. */
  const needed = new Set(text.kind === 'thing' ? partsIn(text.content).flatMap(({ name, source }) => (name === text.content.leading ? [source] : [])) : [...objects].flatMap(([id, object]) => (ofParts.has(id) ? [] : databasesOf(object))))
  let best: ToAsk | null = null
  const why = new Set<WhyNotCounted>()
  for (const userId of await responsibleFor(tx, text)) {
    const reader = await readerNow(tx, userId)
    if (!reader) continue
    const ways = new Map<string, string>()
    for (const [source, tables] of places) {
      const found = await waysTo(env, tx, source, reader)
      const own = found?.ways.filter((way) => way.kind === 'cowork' && way.connectionId !== null) ?? []
      const way = own.find(({ state }) => state === 'ready')
      if (way?.kind === 'cowork') {
        const closed: unknown[] = []
        for (const table of tables) closed.push(await closedFor(tx, reader, { connectionId: way.connectionId!, table }))
        if (closed.every((one) => one === null)) ways.set(source, way.connectionId!)
      } else if (own.length > 0) why.add('away')
      else if (found && found.ways.length > 0) why.add('runtime')
    }
    const isEnough = [...needed].every((source) => ways.has(source)) && ways.size >= Math.min(2, places.size)
    if (isEnough && ways.size > (best?.ways.size ?? 0)) best = { text, names, reader, ways, otherwise: 'away' }
    if (ways.size === places.size) break
  }
  const otherwise = why.has('away') ? 'away' : why.has('runtime') ? 'runtime' : 'nobody'
  return best ? { ...best, otherwise: best.ways.size < places.size ? otherwise : 'away' } : { why: otherwise }
}

const notAsked = async (): Promise<never> => { throw new Error('Counting the keys of a thing asks for keys alone.') }
/** What `checkMap` asks of a source: its keys, and nothing that could be shown. */
const keysAlone = ({ ask: keys }: PersonSource): RowQuestions => ({ fill: notAsked, twice: notAsked, partners: notAsked, number: notAsked, keys, showsNothing: true })

async function ask(env: WatchEnv, { text, names, reader, ways, otherwise }: ToAsk, signal: AbortSignal): Promise<Counted> {
  const name = nameOf({ kind: text.kind, id: text.content.id })
  const stop = AbortSignal.any([signal, AbortSignal.timeout(COUNTS_MS)])
  const databases = new Map<string, DatabaseToCheck>()
  const opened = new Map<string, PersonSource>()
  let found: Found[]
  try {
    for (const [source, id] of ways) {
      // two names of one source are one connection
      const open = opened.get(id) ?? (await sourceOfPerson(env.data, reader, id, { title: COUNT_TITLE, signal: stop }))
      opened.set(id, open)
      databases.set(source, { reader: open.reader, rows: keysAlone(open) })
    }
    const entries = [text, ...names].map(({ kind, content }): MapEntry => ({ kind: kind as MapEntry['kind'], content, state: 'draft', writtenBy: { kind: 'program', name: COUNT_TITLE }, writtenAt: '' }))
    const looks = await checkMap({
      map: { entries, removed: [] }, databases, today: new Date(env.now()).toISOString().slice(0, 10), examples: false, timeoutMs: COUNTS_MS, signal: stop,
      only: ({ kind, content }) => `${kind}/${content.id}` === name,
    })
    found = looks.get(name)?.found ?? []
  } catch (error) {
    signal.throwIfAborted()
    // the right to it was taken away since
    if (error instanceof ApiError && error.code === 'not_found') return { why: 'nobody' }
    if (stop.aborted) return { why: 'away' }
    throw error
  }
  const pairs = found.map(({ part, from, to, keys, share }): PairCount => ({
    place: placeOfPart(part), source: from.source, connectionId: ways.get(from.source)!, table: from.table, column: from.columns.length === 1 ? from.columns[0]! : null,
    to: { source: to.source, connectionId: ways.get(to.source)!, table: to.table }, keys, share: rounded(share),
  }))
  return pairs.length > 0 ? { pairs } : { why: otherwise }
}

// ── a match ──────────────────────────────────────────────────────────────────

/** The numbers of the last night, when somebody has the pairs of this text kept. */
async function countedByMatch(tx: OrgTx, { content }: TextRow): Promise<Counted> {
  const keep = await keepOf(tx, content.id)
  if (!keep || keep.paused !== null || keep.numbers === null || keep.matchedAt === null || keep.numbers.lefts === 0) return { why: 'nothing' }
  const sides = [['from', keep.from], ['to', keep.to]] as const
  const objects = new Map((await readTexts(tx, EVERYTHING, { keys: namesIn('match', content) })).map((one) => [one.content.id, one.content]))
  const ends = []
  for (const [side, connectionId] of sides) {
    const { object: id } = (content[side] ?? {}) as { object?: string }
    const object = id === undefined ? undefined : objects.get(id)
    const source = object && databasesOf(object)[0]
    const table = object && tableIn(object)
    const row = await connectionById(tx, connectionId)
    const at = row && table ? await tableOf(tx, row, { table }) : null
    if (!source || !at) return { why: 'nothing' }
    ends.push({ source, connectionId, table: { schema: at.schema, name: at.name } })
  }
  const [from, to] = ends as [PairCount['to'], PairCount['to']]
  const { lefts, same } = keep.numbers
  return { pairs: [{ place: placeOfPart(null), ...from, column: null, to, keys: lefts, share: rounded(same / lefts) }] }
}

// ── what came out ────────────────────────────────────────────────────────────

export async function nextTime(tx: OrgTx, { kind, id }: CompanyMapKey, at: Date): Promise<Date> {
  const night = await nextNight(tx, nameOf({ kind, id }), at)
  const match = kind === 'match' ? (await keepOf(tx, id))?.nextAt : null
  return match ? new Date(Math.max(match.getTime(), at.getTime()) + AFTER_MATCH_MS) : night
}

/** One of these connections is being checked, or was since this moment. */
export async function areChecked(tx: OrgTx, connections: readonly string[], since: Date): Promise<boolean> {
  for (const id of connections) {
    const row = await connectionById(tx, id)
    if (row && ((row.checkUntil !== null && row.checkUntil > since) || (row.proof !== null && new Date(row.proof.at) > since))) return true
  }
  return false
}

/** There is no number this time: the ones of before stay, and it is tried again when that can help. */
export async function keepWhy(tx: OrgTx, before: KeyCount, why: WhyNotCounted, at: Date, isTooEarly: () => Promise<boolean>): Promise<CountOutcome> {
  if (why === 'away' && (await isTooEarly())) {
    await keepCount(tx, { ...before, nextAt: new Date(at.getTime() + WHILE_CHECKED_MS) }, at)
    return 'too_early'
  }
  const isAgain = why === 'away' && before.tries < MOST_TRIES
  await keepCount(tx, { ...before, why, tries: isAgain ? before.tries + 1 : 0, nextAt: isAgain ? new Date(at.getTime() + HOUR) : await nextTime(tx, before.key, at) }, at)
  return why
}

/** Writes the numbers down, and looks at once at the sources of which they say something. Both or nothing: a program that is stopped here has counted nothing. */
async function keep(env: WatchEnv, tx: OrgTx, { kind, content: { id }, digest }: TextRow, found: Counted, isTooEarly: () => Promise<boolean>): Promise<CountOutcome> {
  const key: CompanyMapKey = { kind, id }
  const at = new Date(env.now())
  await lockWatch(tx)
  const before = (await countsOf(tx, [key])).get(nameOf(key))
  // somebody approved another text meanwhile, which is counted for itself
  if (!before || before.digest !== digest) return 'gone'
  if ('why' in found) return keepWhy(tx, before, found.why, at, isTooEarly)
  // a part that nobody could look at this time has the numbers of before
  const places = new Set(found.pairs.map(({ place }) => place))
  const count: KeyCount = { key, digest, pairs: [...found.pairs, ...(before.pairs ?? []).filter(({ place }) => !places.has(place))], words: null, countedAt: at, why: null, tries: 0, nextAt: await nextTime(tx, key, at) }
  await keepCount(tx, count, at)
  const known = new Map((await watchedOf(tx, [...new Set(found.pairs.map(({ source }) => source))])).filter((row) => nameOf(row.key) === nameOf(key)).map((row) => [row.source, row]))
  const sources = new Set<string>()
  for (const [source, pairs] of Map.groupBy(found.pairs, (pair) => pair.source)) {
    const last = known.get(source)
    if (!isWorthALook(pairs, last?.shares ?? null, digest, last?.finding?.changes.some(isOfPartners) ?? false)) continue
    const row = await sourceByKey(tx, source, PROGRAM)
    if (row) sources.add(row.id)
  }
  for (const sourceId of sources) await lookAtSource(env, tx, sourceId, { isCounted: true })
  return 'counted'
}
