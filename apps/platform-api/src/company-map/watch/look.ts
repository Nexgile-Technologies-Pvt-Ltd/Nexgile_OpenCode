/**
 * One look at a source of the company map (CMP-8, docs/cloud/company-map-changes.md): the tables as they were read last are held against what each entry needs. What lost something gives no answer
 * from then on, in any part of the product, because everything that answers reads `countingEntries`.
 *
 * No database is asked here: Cowork reads what is in a database with its check, and a Runtime tells it. So a source that is away, asleep or slow changes nothing. All of it happens in one transaction:
 * a program that is stopped in the middle leaves nothing behind, and the next one does all of it.
 */
import { createHash } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'
import type { SourceChange, SourceNow, SourceTable } from '@nexgile/agent-ontology/evidence'
import { DATABASE_ENGINES, type DatabaseEngine } from '@nexgile/agent-ontology/from-sql'
import { COMPANY_MAP_LIMITS as L } from '@nexgile/platform-client'
import { readyToRead } from '../../data-connections/statement/reads.ts'
import { allTables, connectionById } from '../../data-connections/store.ts'
import { EVERYTHING } from '../access.ts'
import { wantFields } from '../leads/store.ts'
import { shapesOf } from '../leads/thing.ts'
import { isGroup, nameOf, partsIn } from '../needs.ts'
import { outdate, type Doer, type IsOutdated } from '../service.ts'
import { readingWay } from '../sources/contents.ts'
import { type Asker, sourceById, type SourceRow } from '../sources/store.ts'
import { toldTables } from '../sources/told.ts'
import { type SourceWay, waysFor } from '../sources/ways.ts'
import { readHead, readTexts, titleOf, type TextRow } from '../store.ts'
import type { WatchEnv } from './env.ts'
import { type Judged, judge, knownTables, placeKey, reasonOf, type SourceLook, toldAs, type WatchedText } from './judge.ts'
import { isOverThing } from './needs.ts'
import { digestOfWords, type WordsToCount } from './words.ts'
import { countsOf, dropPrints, dropWords, forgetWatched, keepPrints, type KnownTable, lockWatch, type LookRow, newestRead, putLook, putWatched, readLook, readPrints, wantCounts, type Watched, watchedOf } from './store.ts'
import { tellOfChanges } from './tell.ts'

/** What a program sees that looks after the sources. Nothing of it goes to a person without being cut by what they may ask. */
const PROGRAM: Asker = { userId: null, manages: true }
/** Whoever looks is a program, and no person has asked for it. */
export const ITSELF: Doer = { audit: { type: 'system', id: null }, meta: { requestId: null, ip: null, userAgent: null } }
/** The name under which the looks stop an entry. */
export const WATCH = 'source-watch'

export const engineOf = (system: string): DatabaseEngine => DATABASE_ENGINES.find((engine) => engine === system) ?? 'postgresql'
export const keysOfSource = ({ key, otherKeys }: Pick<SourceRow, 'key' | 'otherKeys'>): string[] => [key, ...otherKeys]

/** A source with its tables, as they were read last over one of its ways. */
export interface ReadSource {
  source: SourceRow
  way: SourceWay
  now: SourceNow
  readAt: Date
  newestAt: Date
  contents: string
}

/** The way of the last look, as long as there is one: two accounts of one database can see different tables, and that is no change of it. */
function wayOf(ways: readonly SourceWay[], look: Pick<LookRow, 'wayId'> | null): SourceWay | null {
  const newest = readingWay(ways, PROGRAM)
  const same = ways.find(({ id, readAt }) => id === look?.wayId && readAt !== null)
  return same && newest && same.kind === newest.kind ? same : newest
}

export async function wayToLookAt(env: Pick<WatchEnv, 'isDataOn' | 'now'>, tx: OrgTx, sourceId: string, look: Pick<LookRow, 'wayId'> | null): Promise<SourceWay | null> {
  return wayOf((await waysFor(env, tx, PROGRAM, [sourceId])).get(sourceId) ?? [], look)
}

/** Whether there are more tables than were read over this way, so that one which is missing is not gone. */
export async function isCutAt(tx: OrgTx, way: SourceWay): Promise<boolean> {
  if (way.kind !== 'runtime') return (await connectionById(tx, way.connectionId!))?.catalogueIsCut ?? false
  const [row] = await tx.named('company_map.told_is_cut')<{ isCut: boolean }>`
    select contents_cut as "isCut" from studio_runtime_sources where org_id = ${tx.orgId} and runtime_id = ${way.runtimeId} and area = ${way.area} and name = ${way.connection}`
  return row?.isCut ?? false
}

const asItIs = ({ name, type, named }: SourceTable['columns'][number]): SourceTable['columns'][number] => ({ name, type, ...(named !== undefined && { named }) })
async function listOf(tx: OrgTx, way: SourceWay): Promise<{ tables: SourceTable[]; isCut: boolean }> {
  const isCut = await isCutAt(tx, way)
  if (way.kind === 'runtime') return { tables: (await toldTables(tx, way, null)).map(({ schema, name, kind, columns }) => ({ schema, name, kind, columns: columns.map(asItIs) })), isCut }
  const tables = await allTables(tx, way.connectionId!)
  return { tables: tables.map(({ schema, name, kind, columns, others }) => ({ schema, name, kind, columns: columns.map(asItIs), ...(others.length > 0 && { others: [...others] }) })), isCut }
}

/** Counted up when a look finds or wants something that it did not before: then each source is looked at once more after its next reading. */
const LOOKS = 2
const digestOfText = (text: string): string => createHash('sha256').update(text).digest('base64url')

/** Null: there is no such source any more, or nobody has read it yet. */
export async function readSource(env: Pick<WatchEnv, 'isDataOn' | 'now'>, tx: OrgTx, sourceId: string, look: LookRow | null): Promise<ReadSource | null> {
  const source = await sourceById(tx, sourceId, PROGRAM)
  if (!source) return null
  const newestAt = await newestRead(tx, sourceId)
  const way = await wayToLookAt(env, tx, sourceId, look)
  if (!newestAt || !way?.readAt) return null
  const { tables, isCut } = await listOf(tx, way)
  const sorted = tables.toSorted((a, b) => (placeKey(a) < placeKey(b) ? -1 : 1))
  return { source, way, now: { engine: engineOf(source.system), tables: sorted, ...(isCut && { isCut }) }, readAt: way.readAt, newestAt, contents: digestOfText(JSON.stringify([LOOKS, isCut, sorted])) }
}

/** An entry that a person stopped while a program still asked about it is no matter of a program any more. */
export const isStoppedByHand = ({ state, outdated }: Pick<TextRow, 'state' | 'outdated'>): boolean => state === 'outdated' && outdated?.by.kind === 'person'

export const asWatched = (text: TextRow): WatchedText => ({
  key: { kind: text.kind, id: text.content.id }, title: titleOf(text.content), content: text.content, digest: text.digest, state: text.state, ...(isStoppedByHand(text) && { isStoppedByHand: true }), approvedAt: new Date(text.approved.at),
})

/** Whether an entry holds keys of two places against each other, which are counted again each night (count.ts). */
export function holdsKeys({ kind, content }: Pick<TextRow, 'kind' | 'content'>): boolean {
  if (kind === 'match') return true
  if (kind === 'thing') return partsIn(content).length > 1
  return kind === 'link' && [content.from, content.to].some((side) => isGroup(side) && typeof side.thing === 'string')
}

/** Where the rows of an object are asked, so that the words of its numbers are counted there (count-words.ts). */
const askedAt = ({ content: { questions } }: Pick<TextRow, 'content'>): string | null => (isGroup(questions) && typeof questions.connection === 'string' ? questions.connection : null)

/** What a number over a thing is made of beside the entries of this source: its thing, and the links, objects and numbers of the other sources. */
async function aroundOf(tx: OrgTx, texts: readonly TextRow[]): Promise<TextRow[]> {
  if (!texts.some(isOverThing)) return []
  const known = new Set(texts.map(({ kind, content }) => nameOf({ kind, id: content.id })))
  return (await readTexts(tx, EVERYTHING, { kinds: ['thing', 'object', 'link', 'number'] })).filter(({ kind, content }) => !known.has(nameOf({ kind, id: content.id })))
}

/** What is known of a source and its entries, and how it is judged now. The caller holds the watch (`lockWatch`). */
export interface Situation {
  read: ReadSource
  look: SourceLook
  known: KnownTable[]
  texts: TextRow[]
  watched: Watched[]
  judged: Judged[]
  unread: string[]
  /** The words by which numbers choose the rows of an object, by its id. */
  words: Map<string, WordsToCount[]>
}
export async function judgeSource(tx: OrgTx, read: ReadSource, before: LookRow | null, lookedAt: Date, change: (watched: Watched[]) => Watched[] = (all) => all): Promise<Situation> {
  const keys = keysOfSource(read.source)
  const texts = await readTexts(tx, EVERYTHING, { sources: keys })
  const watched = change(await watchedOf(tx, keys))
  const known = knownTables(before?.tables ?? null, read.now, read.readAt)
  const since = new Map(known.map(([schema, name, at]) => [placeKey({ schema, name }), at]))
  const around = await aroundOf(tx, texts)
  const counts = await countsOf(tx, texts.filter((text) => text.kind === 'object' || holdsKeys(text)).map(({ kind, content: { id } }) => ({ kind, id })))
  await readyToRead()
  const look: SourceLook = { counts, now: read.now, readAt: read.readAt, lookedAt, prints: await readPrints(tx, [...new Set(watched.flatMap(({ tables }) => tables))]), since: (table) => since.get(placeKey(table)) }
  return { read, look, known, texts, watched, ...judge(texts.map(asWatched), watched, keys, look, around) }
}

const printOf = (table: SourceTable): string => digestOfText(JSON.stringify([table.schema, table.name, table.kind, table.columns.map(({ name, type }) => [name, type]), table.others ?? []]))
/** The tables that an entry needs, as they are now: this is what it was right with. */
export function printsNow({ needs, look }: { needs: readonly string[]; look: SourceLook }, prints: Map<string, SourceTable>): string[] {
  const wanted = new Set(needs)
  return look.now.tables.filter((table) => wanted.has(placeKey(table))).map((table) => {
    const print = printOf(table)
    prints.set(print, table)
    return print
  })
}

/** Writes down what was found: what each entry was right with, and what changed for it. */
export async function keepJudged(tx: OrgTx, { look }: Pick<Situation, 'look'>, judged: readonly Judged[]): Promise<void> {
  const prints = new Map<string, SourceTable>()
  const rows = judged.map(({ key, source, digest, tables, rightAt, finding, right, same, names, found, told, isNews, needs, shares }): Watched => ({
    shares, key, source, digest, tables: finding === null ? printsNow({ needs, look }, prints) : tables, rightAt, finding, right, same, names, found, told: finding && isNews ? toldAs(finding) : told,
  }))
  await keepPrints(tx, prints)
  await putWatched(tx, rows)
}

export interface Looked {
  source: SourceRow
  judged: Judged[]
  /** Entries that this look has stopped. */
  stopped: number
}

/** A thing of which an object or a clock says something else than when its systems were held against each other: that is done again at once, and not in its night. */
const countFieldsAgain = async (tx: OrgTx, texts: readonly TextRow[], at: Date): Promise<number> =>
  wantFields(tx, await shapesOf(tx, texts.filter(({ kind, state }) => kind === 'thing' && state === 'approved')), at)

/** Looks at a source as it was read last. Null: nothing to look at, or nothing is other than at the last look. `isCounted`: the keys of its entries were counted since. */
export async function lookAtSource(env: WatchEnv, tx: OrgTx, sourceId: string, { isCounted = false }: { isCounted?: boolean } = {}): Promise<Looked | null> {
  await lockWatch(tx)
  const before = await readLook(tx, sourceId)
  const read = await readSource(env, tx, sourceId, before)
  if (!read) return null
  const { changes } = await readHead(tx)
  const lookedAt = new Date(env.now())
  const row: LookRow = { sourceId, wayId: read.way.id, readAt: read.readAt, newestAt: read.newestAt, contents: read.contents, tables: [], changes, nextAt: null, lookedAt }
  // the same list and the same map: nothing can have changed, unless something waits for a second look
  if (before && !isCounted && before.contents === read.contents && before.changes === changes && (before.nextAt === null || read.readAt <= before.readAt)) {
    await putLook(tx, { ...row, tables: before.tables, nextAt: before.nextAt })
    // by which clock a source writes its times stands in its settings, and in neither of the two
    await countFieldsAgain(tx, await readTexts(tx, EVERYTHING, { kinds: ['thing'], sources: keysOfSource(read.source) }), lookedAt)
    return null
  }
  const situation = await judgeSource(tx, read, before, lookedAt)
  const { judged, unread, known } = situation
  if (unread.length > 0) env.log.warn('Entries of the company map do not have the form of today, so nobody looks whether their source changed', { event: 'company_map.watch_unread', org_id: tx.orgId, entries: unread.length })
  const stops = Map.groupBy(judged.filter(({ stops: isStopped }) => isStopped), ({ key }) => nameOf(key))
  const entries = [...stops.values()].map((some): IsOutdated => ({ key: some[0]!.key, digest: some[0]!.text.digest, reason: reasonOf(some.flatMap(({ finding }) => finding!.changes)) }))
  const { stopped } = entries.length > 0 ? await outdate(env, tx, ITSELF, { from: WATCH, entries }) : { stopped: [] }
  await keepJudged(tx, situation, judged)
  await tellOfChanges(env, tx, read.source, judged, lookedAt)
  const kept = new Set(judged.map(({ key, source }) => `${nameOf(key)} ${source}`))
  await forgetWatched(tx, situation.watched.filter(({ key, source }) => !kept.has(`${nameOf(key)} ${source}`)))
  await dropPrints(tx)
  const found = new Set(judged.flatMap(({ key, finding }) => (finding ? [nameOf(key)] : [])))
  const counting = situation.texts.filter((text) => text.state === 'approved' || found.has(nameOf({ kind: text.kind, id: text.content.id })))
  await wantCounts(tx, counting.filter(holdsKeys).map(({ kind, content: { id }, digest }) => ({ key: { kind, id }, digest })), lookedAt)
  const objects = counting.filter((text) => text.kind === 'object' && keysOfSource(read.source).includes(askedAt(text) ?? ''))
  const [some, none] = [objects.filter(({ content: { id } }) => situation.words.has(id)), objects.filter(({ content: { id } }) => !situation.words.has(id))]
  await wantCounts(tx, some.map(({ content: { id }, digest }) => { const wanted = situation.words.get(id)!; return { key: { kind: 'object', id }, digest: digestOfWords(digest, wanted), words: { of: digest, wanted, found: null } } }), lookedAt)
  await dropWords(tx, none.map(({ content: { id } }) => id))
  await countFieldsAgain(tx, situation.texts, lookedAt)
  const waits = judged.flatMap(({ finding }) => (finding && (finding.state === 'waiting' || finding.state === 'asked') && finding.until ? [finding.until.getTime()] : []))
  // what this look wrote into the map is no reason for another one
  await putLook(tx, { ...row, tables: known, changes: stopped.length > 0 ? (await readHead(tx)).changes : changes, nextAt: waits.length > 0 ? new Date(Math.min(...waits)) : null })
  return { source: read.source, judged, stopped: stopped.length }
}
