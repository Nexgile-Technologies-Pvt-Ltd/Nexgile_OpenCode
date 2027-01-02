/**
 * ACR-3 (#2458): what of the company map an agent is told before it asks (docs/cloud/questions-over-several-sources.md): how a question is written, the tables that fit, and what people say about
 * their words. Everything that gives the map to a model takes this one, so that a chat and a tool of another program hear the same.
 *
 * It is what this person may ask about today, as `askAcross` has it (map.ts): a draft and a source that they may not ask are not there, and nothing says so. What was approved and gives no
 * answer now, because its source changed, is told with the reason (`away`), so that nobody works it out in another way. The notes are those of CMP-6 (notes/meanings.ts), of the sources whose tables are told. No value of a source is in it, apart from the ones that people wrote into the map.
 */
import { type Askable, type AskableTable, type ChosenWords, isDay, meantBy, type Meant, rulesFor, type SaidYear, tellNamed, tellTables } from '@nexgile/agent-spec/asked'
import type { SaidDays } from '@nexgile/agent-spec/working-days'
import { wordsOf } from '@nexgile/agent-ontology/sayings'
import type { OrgTx } from '@nexgile/db'
import { isInOtherLanguage } from '@nexgile/shared/databases/asked-in'
import type { DataEnv } from '../../data-connections/env.ts'
import { fits, type KeptNote } from '../../data-connections/notes.ts'
import type { ConnectionRow } from '../../data-connections/store.ts'
import type { Viewer } from '../access.ts'
import { mapFor, meaningsOn } from '../notes/meanings.ts'
import type { MapAt } from '../tried.ts'
import { placeFor } from './ask.ts'
import { type OpenMap, openMap, stoppedIn } from './map.ts'

/** So many letters about the tables go to a model for one question: about 4,000 tokens. It stays in the chat from then on, and the others are looked up by their names. */
const MOST_TOLD = 16_000
/** The names of so many others. */
const MOST_NAMED = 40
const MOST_NOTES = 20
/** And of so many more words the names. */
const MOST_WORDS = 40

export type LooksFor = { words: string } | { names: readonly string[] }
export interface ToldMap {
  /** So many tables of the map may be asked about. */
  tables: number
  /** How a question is written: words of the product. Empty for a look at single tables. */
  rules: string
  /** Words of people. */
  text: string
  /** Of the names that were asked for, those that are not there. */
  unknown: string[]
  notes: { items: KeptNote[]; isMore: boolean }
  /** What of it cannot be asked from here, with the reason. */
  away: Array<{ tables: string[]; why: string }>
  /** Which approved numbers the words name, and which of the words mean several things (#2465). Nothing for a look at single tables. */
  meant: Meant
  /** All tables that may be asked about: for a program, and no model hears it. */
  names: TableNames[]
  /** The words that say when the business year begins: for a program too. */
  years?: readonly SaidYear[] | undefined
  /** Those that say which days are working days. */
  workingDays?: readonly SaidDays[] | undefined
  /** How each number is worked out, by its name, also of those that were not told: for a program too. */
  formulas?: ReadonlyMap<string, string> | undefined
  /** The connections of the tables that were told in full, by their ids: for a program too. */
  sources: string[]
}
/** `words`: its name, its title and what else it is called. `parts`: of a thing, the tables that it brings together. */
export interface TableNames { name: string; words: readonly string[]; parts: readonly string[]; /** The tables that a link leads to from here, such as the customer of an order. */ leadsTo?: readonly string[]; /** It has a column with days. */ hasDays?: true }
const NOTHING_MEANT: Meant = { numbers: [], several: [], settled: [], clear: [] }

const connectionsOf = ({ connection, thing }: AskableTable): string[] => [...new Set(thing ? thing.parts.map(({ table }) => table.connection) : [connection])]
const ledTo = ({ links, tables }: Askable, from: string): string[] => { const ids = new Set(links.filter((link) => link.from.table === from).map(({ to }) => to.table)); return tables.filter(({ id }) => ids.has(id)).map(({ name }) => name) }
const partsOf = (table: AskableTable): readonly AskableTable[] => table.thing?.parts.map((part) => part.table) ?? [table]

/** Null: there is nothing for them to ask about. `mapAt`: with the map of that moment, as `askAcross` takes it. `chosen`: what words mean for this person (chosen.ts); a measurement goes without it. */
export async function tellMap(env: DataEnv, tx: OrgTx, who: Viewer & { userId: string; manages: boolean }, looksFor: LooksFor, { mapAt, chosen }: { mapAt?: MapAt | undefined; chosen?: ChosenWords | undefined } = {}): Promise<ToldMap | null> {
  const map = await openMap(tx, who, env.now(), mapAt)
  const { askable } = map
  const stopped = await stoppedFor(tx, who, map, looksFor)
  if (askable.tables.length === 0) return stopped.length === 0 ? null : { tables: 0, rules: '', text: '', unknown: [], notes: { items: [], isMore: false }, away: whyEach(stopped), meant: NOTHING_MEANT, names: [], sources: [] }
  const meant = 'words' in looksFor ? meantBy(askable, [looksFor.words], chosen) : NOTHING_MEANT
  const told = 'words' in looksFor ? { ...tellTables(askable, [looksFor.words], MOST_TOLD, MOST_NAMED, meant), unknown: [], rules: rulesFor(askable) } : { ...tellNamed(askable, looksFor.names), rules: '' }
  const inFull = 'inFull' in told ? new Set(told.inFull) : new Set((looksFor as { names: readonly string[] }).names.map((name) => name.trim()))
  const tables = askable.tables.filter(({ id, name }) => inFull.has(name) || (!('inFull' in told) && inFull.has(id)))

  const places = new Map<string, { name: string; row: ConnectionRow | null }>()
  for (const key of new Set(tables.flatMap(connectionsOf))) places.set(key, await placeFor(env, tx, key, who))
  const away = Map.groupBy(tables.flatMap((table) => connectionsOf(table).flatMap((key) => { const { name, row } = places.get(key)!; return row === null ? [{ table: table.name, why: name }] : [] })), ({ why }) => why)
  const isStopped = new Set(stopped.map(({ name }) => name))
  const { notes, others } = await notesFor(env, tx, who, tables, places, 'words' in looksFor ? looksFor.words : '', mapAt)
  return {
    tables: askable.tables.length, rules: told.rules, unknown: told.unknown.filter((name) => !isStopped.has(name.trim())),
    text: [told.text, ...(others.length > 0 ? [`The company has also explained these words, in another language than that of the question. Look one up by words before you go by it: ${others.join(', ')}.`] : [])].join('\n\n'),
    notes,
    away: [...whyEach(stopped), ...[...away].map(([why, all]) => ({ tables: all.map(({ table }) => table), why }))],
    meant,
    names: askable.tables.map(({ id, name, title, also, thing, fields }) => ({ name, words: [name.replaceAll('_', ' '), title, ...also], parts: thing?.parts.map(({ table }) => table.name) ?? [], leadsTo: ledTo(askable, id), ...(Object.values(fields).some(isDay) && { hasDays: true as const }) })),
    years: askable.businessYears,
    workingDays: askable.workingDays,
    formulas: new Map([...askable.numbers, ...(askable.overThings?.numbers ?? [])].map(({ name, written }) => [name, written.formula])),
    sources: [...places.values()].flatMap(({ row }) => row?.id ?? []),
  }
}

interface Stopped { name: string; why: string }
const whyEach = (stopped: readonly Stopped[]): ToldMap['away'] => [...Map.groupBy(stopped, ({ why }) => why)].map(([why, all]) => ({ tables: all.map(({ name }) => name), why: `${why} So there is no number from it now: say this, and do not work it out in another way.` }))
/** More of them are told only when they have the words of the question. */
const FEW_STOPPED = 5
const MOST_STOPPED = 40
/** The tables and numbers that give no answer now, with the names that a question has for them. */
async function stoppedFor(tx: OrgTx, who: Viewer, map: OpenMap, looksFor: LooksFor): Promise<Stopped[]> {
  const stopped = await stoppedIn(tx, who, map)
  if (!stopped) return []
  const { tables, numbers, overThings } = stopped.askable
  const named = [
    ...tables.map(({ id, name, title, also, thing }) => ({ name, words: [name, title, ...also], why: stopped.why.get(`${thing ? 'thing' : 'object'}/${id}`) })),
    ...[...numbers, ...(overThings?.numbers ?? [])].map(({ id, name, title, also }) => ({ name, words: [name, title, ...also], why: stopped.why.get(`number/${id}`) })),
  ]
  // a thing can be asked about without one of its parts
  const isAsked = new Set(map.askable.tables.map(({ name }) => name))
  const all = named.flatMap(({ why, ...one }) => (why === undefined || isAsked.has(one.name) ? [] : [{ ...one, why }]))
  if ('names' in looksFor) { const wanted = new Set(looksFor.names.map((name) => name.trim())); return all.filter(({ name }) => wanted.has(name)) }
  const said = wordsOf(looksFor.words)
  const fitting = all.length <= FEW_STOPPED ? all : all.filter(({ words }) => words.some((word) => fits({ schema: null, table: null, term: word.replaceAll('_', ' ') }, { words: said, tables: [] })))
  return fitting.slice(0, MOST_STOPPED)
}

/** Seen from one source an entry is about another one, and seen from that one it is not. And at one of them somebody may have written something else. */
const saysMore = ({ isDisputed, stopped, scope }: KeptNote): number => (isDisputed || stopped !== undefined ? 2 : scope === undefined ? 1 : 0)

/** What people say about these tables, each by the name that it has in a question, and about the words. */
async function notesFor(env: DataEnv, tx: OrgTx, { userId, readers }: Viewer & { userId: string }, tables: readonly AskableTable[], places: ReadonlyMap<string, { row: ConnectionRow | null }>, words: string, mapAt?: MapAt): Promise<Pick<ToldMap, 'notes'> & { others: string[] }> {
  const map = await mapFor(tx, env.mapIsOn(tx.orgId), userId, env.now(), readers, mapAt)
  const said = wordsOf(words)
  const found = new Map<string, KeptNote>()
  /** What the company explained in another language than that of the question: none of its words can stand in there, so nobody can say which ones fit. */
  const others = new Set<string>()
  for (const [key, { row }] of places) {
    if (row === null) continue
    const here = new Map(tables.flatMap((table) => partsOf(table).flatMap(({ connection, place }) => (connection === key ? [[place.toLowerCase(), table.name] as const] : []))))
    for (const note of await meaningsOn(tx, map, row.id)) {
      // how a number is worked out stands beside its table
      if (note.entry?.startsWith('number/') && !note.isDisputed && note.stopped === undefined) continue
      const name = note.term === null ? here.get(`${note.schema}.${note.table}`.toLowerCase()) : undefined
      if (note.term === null ? name === undefined : said.length === 0) continue
      if (note.term !== null && !fits(note, { words: said, tables: [] })) {
        if (isInOtherLanguage(note.note, words)) others.add(note.term)
        continue
      }
      const before = found.get(note.id)
      if (before && saysMore(before) >= saysMore(note)) continue
      found.set(note.id, name === undefined ? note : { ...note, schema: null, table: name })
    }
  }
  const all = [...found.values()]
  return { notes: { items: all.slice(0, MOST_NOTES), isMore: all.length > MOST_NOTES }, others: [...others].slice(0, MOST_WORDS) }
}
