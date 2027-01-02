/**
 * USE-10 (#2474): the sources that one person may ask, as a model and the page get them: their tables, the notes of people, and what can be asked. Only what is open for this
 * person is read here, so that nothing of another source can come into a question, an answer or an example.
 */
import { createHash } from 'node:crypto'
import type { EntryContent } from '@nexgile/agent-ontology/entry'
import { isSameTerm, wordsOf } from '@nexgile/agent-ontology/sayings'
import { isArabic, isArabicFormOf, isDense } from '@nexgile/agent-spec/writing'
import type { OrgTx } from '@nexgile/db'
import { type CompanyMapKind, MAP_ASK_LIMITS, type MapAskExample } from '@nexgile/platform-client'
import type { AgentDatabase, AgentDatabaseColumns, AgentDatabaseNote } from '@nexgile/shared/databases'
import { memberNow } from '../../authz/own-roles.ts'
import { shutTables } from '../../data-connections/ask.ts'
import { aboutWithDays } from '../../data-connections/how-it-stood.ts'
import { fits, type KeptNote, notesFor } from '../../data-connections/notes.ts'
import { pageOfPages } from '../../data-connections/pages.ts'
import { isAskedState } from '../../data-connections/seen.ts'
import { ofTheDay } from '../../data-connections/steps.ts'
import * as store from '../../data-connections/store.ts'
import { stateOf } from '../../data-connections/views.ts'
import { type CountingEntry, countingEntries } from '../counting.ts'
import { asNodes, nameOf, namesIn, partsIn, tablesBehind } from '../needs.ts'
import { mapFor, meaningsOn } from '../notes/meanings.ts'
import { sourceKeyOf } from '../notes/store.ts'
import { titleOf } from '../store.ts'
import type { MapAt } from '../tried.ts'

export interface Asker {
  userId: string
  manages: boolean
  /** USE-4: everybody who will read the answer. Only what each of them may ask is a source then. */
  readers?: readonly string[]
  /** ACR-9: nobody waits for the answer (data-connections/turns.ts). */
  isProgram?: boolean
}
export interface Source {
  row: store.ConnectionRow
  notes: KeptNote[]
  /** Those that may be asked; of a source with very many, those that fit the question. */
  tables: store.TableRow[]
  isMore: boolean
  database: AgentDatabase
}

/** With more tables than these, only those that fit are read. */
const ALL_TABLES = 300
const FITTING = 40

export const isReady = (row: store.ConnectionRow): boolean => stateOf(row) === 'ready' && row.cataloguePlace !== null && row.tablesSeen > 0

export const noteFor = ({ id, schema, table, term, note, person, at, entry }: KeptNote, isFit: boolean): AgentDatabaseNote => ({
  id, kind: term === null ? 'table' : 'term', about: term ?? `${schema}.${table}`, note, by: person, at: at.toISOString(), fits: isFit, ...(entry !== undefined && { entry }),
})
/** Of a table of which each person sees only their own rows (ACR-5), nobody hears how many there are. */
export const rowsOf = ({ rows, state }: Pick<store.TableRow, 'rows' | 'state'>): number | null => (state === 'own_rows' ? null : rows)
export const columnsOf = ({ schema, name, kind, about, rows, columns, hidden, state, primaryKey }: store.TableRow): AgentDatabaseColumns => ({
  schema, name, kind, about: aboutWithDays({ name, about, columns, hidden, primaryKey }), rows: rowsOf({ rows, state }), hidden: Object.keys(hidden).length, columns: columns.map((column) => ({ name: column.name, type: column.type, about: column.about, shown: hidden[column.name] ?? 'all' })),
})

async function tablesFor(tx: OrgTx, row: store.ConnectionRow, notes: readonly KeptNote[], words: readonly string[]): Promise<Pick<Source, 'tables' | 'isMore'>> {
  if (row.tablesSeen <= ALL_TABLES) return { tables: (await store.allTables(tx, row.id)).filter(({ state }) => isAskedState(state)).sort((a, b) => (a.schema + a.name < b.schema + b.name ? -1 : 1)), isMore: false }
  const names = new Set(notes.flatMap(({ schema, table }) => (table === null ? [] : [`${schema}.${table}`])))
  for (const word of words.filter((one) => one.length >= 4).slice(0, 12)) for (const { schema, name } of await store.pageOfTables(tx, row.id, { query: word.replace(/(?:ies|es|s|en|n)$/, ''), isAsked: true, limit: 12 })) names.add(`${schema}.${name}`)
  if (names.size === 0) for (const { schema, name } of await store.pageOfTables(tx, row.id, { isAsked: true, limit: FITTING })) names.add(`${schema}.${name}`)
  const found: store.TableRow[] = []
  for (const name of [...names].slice(0, FITTING)) found.push(...(await store.tablesCalled(tx, row.id, name, 1)))
  return { tables: found, isMore: true }
}

/** Every source that this person may ask now. `waiting`: open for them, and nobody can ask it yet. */
export async function sourcesFor(tx: OrgTx, asker: Asker, question: string, at: Date, mapAt?: MapAt): Promise<{ sources: Source[]; waiting: number }> {
  const rows = await store.connectionsFor(tx, asker)
  const ready = rows.filter(isReady)
  const today = await store.readToday(tx, ready.map(({ id }) => id), asker.userId, at)
  const words = wordsOf(question)
  const sources: Source[] = []
  // nobody comes here without the switch of the map
  const map = ready.length === 0 ? null : await mapFor(tx, true, asker.userId, at, asker.readers, mapAt)
  for (const row of ready) {
    const notes = await meaningsOn(tx, map, row.id)
    const { seconds, rows: most, bytes, personDayBytes: dayBytes } = row.limits
    sources.push({
      row, notes, ...(await tablesFor(tx, row, notes, words)),
      database: { name: row.name, about: row.about, system: row.system, state: 'ready', tables: row.tablesSeen, readAt: row.catalogueAt?.toISOString() ?? null, limits: { seconds, rows: most, bytes, dayBytes, usedToday: ofTheDay(today.get(row.id)?.bytes ?? 0, { ...row, manages: asker.manages }) } },
    })
  }
  return { sources, waiting: rows.length - ready.length }
}

/**
 * CMP-8: what a question asks for by its name and what gives no answer now, such as a number whose column is gone. No model is asked then, and nobody counts it in another way. Null where the
 * same word still has a meaning that counts.
 */
export function stoppedIn(sources: readonly Source[], question: string): { note: KeptNote; source: Source } | null {
  const words = wordsOf(question)
  const termsOf = ({ term, also = [] }: KeptNote): string[] => (term === null ? [] : [term, ...also])
  const said = sources.flatMap((source) => source.notes.filter((note) => note.term !== null && fits(note, { words, tables: [] })).map((note) => ({ note, source })))
  const counting = said.filter(({ note }) => note.stopped === undefined).flatMap(({ note }) => termsOf(note))
  const stopped = said.filter(({ note }) => note.stopped !== undefined && !termsOf(note).some((one) => counting.some((other) => isSameTerm(one, other))))
  return stopped.find(({ note }) => note.scope === undefined) ?? stopped[0] ?? null
}

/** What people say that a source means, as one word: when a note is written, changed or taken away, a question is counted anew. */
export const notesMark = (notes: readonly KeptNote[]): string =>
  createHash('sha256').update(JSON.stringify(notes.map(({ id, schema, table, term, note }) => [id, schema, table, term, note]).sort((a, b) => (a[0]! < b[0]! ? -1 : 1)))).digest('hex')

export interface Offer extends MapAskExample {
  score: number
  /** Of a word that people explained: the table whose name, or a column of which, has it. What a word such as "week" counts is not to be seen, so it is no good example. Of a table that people or the map say something about: itself. */
  near?: string | null
  /** Of a word of the map: one source of each of these lists has to answer, by their names. Without it the offer is of its own source alone. */
  needs?: string[][]
  /** What the word stands for in the map. */
  stands?: string | undefined
}
/** The tables of these sources of which this person may see no row, as `<source> <schema>.<table>`: a question that reads one of them is refused, so none is offered. */
const shutIn = async (tx: OrgTx, asker: Asker, sources: ReadonlyArray<Pick<Source, 'row' | 'tables'>>): Promise<Set<string>> =>
  new Set((await Promise.all(sources.map(async ({ row, tables }) => [...(await shutTables(tx, row, tables, asker))].map((table) => `${row.name} ${table}`)))).flat())
/** Whether it has an answer while this source gives none. */
export const isWithout = (source: string, { connection, needs = [] }: Offer): boolean => connection !== source && !needs.some((names) => names.every((name) => name === source))
const isShared = (word: string, own: readonly string[]): boolean => (isDense(word) && own.includes(word)) || (isArabic(word) && own.some((one) => isArabicFormOf(one, word))) || (word.length >= 4 && own.some((one) => one === word || (one.length >= 4 && (one.startsWith(word) || word.startsWith(one)))))
/**
 * What this person can ask, without a model: the pages that people kept, the words that they explained, and the tables. Each of them has an answer today. Those that share words
 * with `question` come first, for a question that cannot be answered.
 */
export async function offersFor(tx: OrgTx, asker: Asker, sources: ReadonlyArray<Pick<Source, 'row' | 'notes' | 'tables'>>, now: Date, question = ''): Promise<Offer[]> {
  if (sources.length === 0) return []
  const words = wordsOf(question)
  const score = (text: string): number => { const own = wordsOf(text); return words.length === 0 ? 0 : words.filter((word) => isShared(word, own)).length }
  const open = new Set(sources.map(({ row }) => row.id))
  const pages = (await pageOfPages(tx, { asker: { ...asker, map: null }, limit: 100 })).flatMap(({ title, connection }) => (connection && open.has(connection.id) ? [{ title, connection }] : []))
  const names = sources.some(({ notes }) => notes.some(({ needs }) => needs !== undefined)) ? new Map(await Promise.all(sources.map(async ({ row }) => [await sourceKeyOf(tx, row.id), row.name] as const))) : new Map<string | null, string>()
  const shut = await shutIn(tx, asker, sources)
  // the map is read for it only where a table is closed for this person
  const isNone = shut.size === 0 ? () => false : givesNothing(await aroundFor(tx, asker, sources, now, ['object', 'thing', 'number', 'word']), ({ place }) => shut.has(place))
  const offers: Offer[] = pages.map(({ title, connection }) => ({ kind: 'page', text: title, connection: connection.name, score: score(title) }))
  for (const { row, notes, tables } of sources) {
    const named = tables.map(({ schema, name, columns }) => ({ table: `${schema}.${name}`, own: wordsOf(name), columns: columns.flatMap((column) => wordsOf(column.name)) }))
    for (const { entry, term, scope, stopped, needs, stands } of notes) {
      // a word of the whole company says nothing of what this source can count, and one that is stopped, or that needs a table of which this person sees no row, gives no answer now
      if (term === null || scope !== undefined || stopped !== undefined || (entry !== undefined && isNone(entry))) continue
      const own = wordsOf(term)
      const near = named.find((table) => own.some((word) => isShared(word, table.own))) ?? named.find((table) => own.some((word) => isShared(word, table.columns)))
      if (entry === undefined && near && shut.has(`${row.name} ${near.table}`)) continue
      offers.push({ kind: 'term', text: term, connection: row.name, score: score(term), near: near?.table ?? null, stands, ...(needs && { needs: needs.map((keys) => keys.flatMap((key) => names.get(key) ?? [])).filter((of) => of.length > 0) }) })
    }
  }
  for (const { row, tables, notes } of sources) {
    // a table that people warn of is no example
    for (const table of tables) {
      const warned = notes.some((note) => note.table === table.name && note.schema === table.schema && /\b(?:never|not use|don't use|nie|nicht|old copy|alte kopie|test)\b/i.test(note.note.slice(0, 80)))
      const known = notes.some((note) => note.table === table.name && note.schema === table.schema)
      const text = `${table.schema}.${table.name}`
      if (!warned && !shut.has(`${row.name} ${text}`)) offers.push({ kind: 'table', text, connection: row.name, score: score(table.name), near: known ? text : null })
    }
  }
  const seen = new Set<string>()
  const once = offers.filter(({ kind, text }) => { const key = `${kind} ${text.toLowerCase()}`; return !seen.has(key) && seen.add(key) })
  const sorted = once.map((offer, at) => ({ offer, at })).sort((a, b) => b.offer.score - a.offer.score || a.at - b.at).map(({ offer }) => offer)
  if (words.length === 0) return sorted
  // "Customer" and "Kunde" say the same: whoever asks gets the one that is nearer to their own words
  const said = new Set<string>()
  return sorted.filter(({ stands }) => stands === undefined || (!said.has(stands) && said.add(stands)))
}
/** The entries of the map that count for this person, and what these sources are called, by their keys there. */
interface Around { entries: CountingEntry[]; names: ReadonlyMap<string, string> }
async function aroundFor(tx: OrgTx, asker: Asker, sources: ReadonlyArray<Pick<Source, 'row'>>, now: Date, kinds: CompanyMapKind[]): Promise<Around> {
  const standing = await memberNow(tx, asker.userId)
  const { entries } = standing ? await countingEntries(tx, { userId: asker.userId, standing, isPerson: false, readers: asker.readers }, { now, kinds }) : { entries: [] }
  const keys = entries.length === 0 ? [] : await Promise.all(sources.map(async ({ row }) => [await sourceKeyOf(tx, row.id), row.name] as const))
  return { entries, names: new Map(keys.flatMap(([key, name]) => (key === null ? [] : [[key, name] as const]))) }
}
/** The source and the table of an object, as one text. */
const placeIn = (names: Around['names'], { questions, table }: EntryContent): { connection: string; place: string } | undefined => {
  const connection = names.get(String((questions as { connection?: unknown } | undefined)?.connection))
  return connection === undefined ? undefined : { connection, place: `${connection} ${String(table)}` }
}
/** Whether an entry, by its name such as `number/turnover`, has no answer while these tables give none: a thing where each place of it is one of them, and everything else where one that it needs is. */
function givesNothing({ entries, names }: Around, isGone: (at: { connection: string; place: string }) => boolean): (name: string) => boolean {
  const byName = new Map(entries.map((entry) => [nameOf(entry), entry]))
  const known = asNodes(entries)
  const isNone = (name: string, depth: number): boolean => {
    const entry = byName.get(name)
    if (!entry || depth > 4) return false
    const { kind, content } = entry
    if (kind === 'object') { const at = placeIn(names, content); return at !== undefined && isGone(at) }
    if (kind === 'thing') { const parts = partsIn(content); return parts.length > 0 && parts.every(({ object }) => isNone(`object/${object}`, depth + 1)) }
    return [...namesIn(kind, content, known), ...tablesBehind(kind, content, known)].some((key) => isNone(nameOf(key), depth + 1))
  }
  return (name) => isNone(name, 0)
}
/** What the map calls the tables of these sources, by the name of the source and the table. */
const titlesIn = ({ entries, names }: Around): Map<string, string> => new Map(entries.filter(({ kind }) => kind === 'object').flatMap(({ content }) => { const at = placeIn(names, content); return at ? [[at.place, titleOf(content)] as const] : [] }))
/** The same, and a table that the map has says so, by its name there. Nothing is read when there are examples enough without a table. */
async function withMapTables(tx: OrgTx, asker: Asker, sources: ReadonlyArray<Pick<Source, 'row'>>, offers: Offer[], now: Date): Promise<Offer[]> {
  if (offers.filter(({ kind }) => kind !== 'table').length >= 4) return offers
  const tables = titlesIn(await aroundFor(tx, asker, sources, now, ['object']))
  return offers.map((offer) => { const title = offer.kind === 'table' ? tables.get(`${offer.connection} ${offer.text}`) : undefined; return title === undefined ? offer : { ...offer, text: title, near: offer.near ?? offer.text } })
}
/**
 * What comes closest, for whoever reads it: a table by the name that the map has for it, and no name twice. A table that the map left out, and that is called like one of its things, is an old copy
 * or one of the places of it: the thing is what somebody asks about. Where each place of the thing gives no answer now, such a table leads to nothing all the same, so it is left out. `without`: the
 * source that gives none.
 */
export async function inNamesOfMap(tx: OrgTx, asker: Asker, sources: ReadonlyArray<Pick<Source, 'row' | 'tables'>>, closest: readonly MapAskExample[], now: Date, without?: string): Promise<MapAskExample[]> {
  const [around, shut] = [await aroundFor(tx, asker, sources, now, ['object', 'thing']), await shutIn(tx, asker, sources)]
  const [tables, things, isNone] = [titlesIn(around), around.entries.filter(({ kind }) => kind === 'thing'), givesNothing(around, ({ connection, place }) => connection === without || shut.has(place))]
  const thingFor = (table: string) => { const own = wordsOf(table.split('.').at(-1)!); return things.find(({ title }) => { const words = wordsOf(title); return words.length > 0 && words.every((word) => isShared(word, own)) }) }
  const named = closest.flatMap((one) => {
    const own = one.kind === 'table' ? tables.get(`${one.connection} ${one.text}`) : one.text
    const thing = own === undefined ? thingFor(one.text) : undefined
    return thing && isNone(nameOf(thing)) ? [] : [{ ...one, text: own ?? thing?.title ?? one.text }]
  })
  return named.filter((one, at) => named.findIndex(({ kind, text }) => kind === one.kind && text === one.text) === at)
}
/** What the page Ask offers before anybody has asked. */
export const firstExamples = async (tx: OrgTx, asker: Asker, sources: ReadonlyArray<Pick<Source, 'row' | 'notes' | 'tables'>>, now: Date): Promise<MapAskExample[]> =>
  examplesOf(await withMapTables(tx, asker, sources, await offersFor(tx, asker, sources, now), now))

export const exampleOf = ({ kind, text, connection }: Offer): MapAskExample => ({ kind, text: text.slice(0, 600), connection })

/** A few of each kind, so that somebody sees what there is: words about different tables first, and last the ones that no table has. Of tables only when people wrote down nothing better, and first those that the map has: one that was left out of it is a copy, or nobody needs it. */
function examplesOf(offers: readonly Offer[]): MapAskExample[] {
  const seen = new Set<string>()
  const rank = new Map(offers.map((offer) => [offer, offer.kind === 'page' ? 0 : !offer.near ? 2 : seen.has(offer.near) ? 1 : (seen.add(offer.near), 0)]))
  const of = (kind: Offer['kind'], most: number) => offers.filter((offer) => offer.kind === kind).sort((a, b) => rank.get(a)! - rank.get(b)!).slice(0, most)
  const better = [...of('page', 3), ...of('term', 4)]
  return [...better, ...of('table', Math.max(0, 4 - better.length))].slice(0, MAP_ASK_LIMITS.examples).map(exampleOf)
}

export { fits, notesFor, wordsOf }
