/**
 * ACR-3 (#2458): what of the company map an agent is told before it asks (docs/cloud/questions-over-several-sources.md): how a question is written, the tables that fit, and what people say about
 * their words. Everything that gives the map to a model takes this one, so that a chat and a tool of another program hear the same.
 *
 * It is what this person may ask about today, as `askAcross` has it (map.ts): a draft, an entry that is outdated and a source that they may not ask are not there, and nothing says so. The
 * notes are those of CMP-6 (notes/meanings.ts), of the sources whose tables are told. No value of a source is in it, apart from the ones that people wrote into the map.
 */
import { type AskableTable, rulesFor, tellNamed, tellTables } from '@nexgile/agent-spec/asked'
import { wordsOf } from '@nexgile/agent-ontology/sayings'
import type { OrgTx } from '@nexgile/db'
import type { DataEnv } from '../../data-connections/env.ts'
import { fits, type KeptNote } from '../../data-connections/notes.ts'
import type { ConnectionRow } from '../../data-connections/store.ts'
import type { Viewer } from '../access.ts'
import { mapFor, meaningsOn } from '../notes/meanings.ts'
import { placeFor } from './ask.ts'
import { openMap } from './map.ts'

/** So many letters about the tables go to a model for one question: about 4,000 tokens. It stays in the chat from then on, and the others are looked up by their names. */
const MOST_TOLD = 16_000
/** The names of so many others. */
const MOST_NAMED = 40
const MOST_NOTES = 20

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
}

const connectionsOf = ({ connection, thing }: AskableTable): string[] => [...new Set(thing ? thing.parts.map(({ table }) => table.connection) : [connection])]
const partsOf = (table: AskableTable): readonly AskableTable[] => table.thing?.parts.map((part) => part.table) ?? [table]

/** Null: there is nothing for them to ask about. */
export async function tellMap(env: DataEnv, tx: OrgTx, who: Viewer & { userId: string; manages: boolean }, looksFor: LooksFor): Promise<ToldMap | null> {
  const { askable } = await openMap(tx, who, env.now())
  if (askable.tables.length === 0) return null
  const told = 'words' in looksFor ? { ...tellTables(askable, [looksFor.words], MOST_TOLD, MOST_NAMED), unknown: [], rules: rulesFor(askable) } : { ...tellNamed(askable, looksFor.names), rules: '' }
  const inFull = 'inFull' in told ? new Set(told.inFull) : new Set((looksFor as { names: readonly string[] }).names.map((name) => name.trim()))
  const tables = askable.tables.filter(({ id, name }) => inFull.has(name) || (!('inFull' in told) && inFull.has(id)))

  const places = new Map<string, { name: string; row: ConnectionRow | null }>()
  for (const key of new Set(tables.flatMap(connectionsOf))) places.set(key, await placeFor(env, tx, key, who))
  const away = Map.groupBy(tables.flatMap((table) => connectionsOf(table).flatMap((key) => { const { name, row } = places.get(key)!; return row === null ? [{ table: table.name, why: name }] : [] })), ({ why }) => why)
  return {
    tables: askable.tables.length, rules: told.rules, text: told.text, unknown: told.unknown,
    notes: await notesFor(env, tx, who, tables, places, 'words' in looksFor ? looksFor.words : ''),
    away: [...away].map(([why, all]) => ({ tables: all.map(({ table }) => table), why })),
  }
}

/** Seen from one source an entry is about another one, and seen from that one it is not. And at one of them somebody may have written something else. */
const saysMore = ({ isDisputed, scope }: KeptNote): number => (isDisputed ? 2 : scope === undefined ? 1 : 0)

/** What people say about these tables, each by the name that it has in a question, and about the words. */
async function notesFor(env: DataEnv, tx: OrgTx, { userId, readers }: Viewer & { userId: string }, tables: readonly AskableTable[], places: ReadonlyMap<string, { row: ConnectionRow | null }>, words: string): Promise<ToldMap['notes']> {
  const map = await mapFor(tx, env.mapIsOn(tx.orgId), userId, env.now(), readers)
  const said = wordsOf(words)
  const found = new Map<string, KeptNote>()
  for (const [key, { row }] of places) {
    if (row === null) continue
    const here = new Map(tables.flatMap((table) => partsOf(table).flatMap(({ connection, place }) => (connection === key ? [[place.toLowerCase(), table.name] as const] : []))))
    for (const note of await meaningsOn(tx, map, row.id)) {
      // how a number is worked out stands beside its table
      if (note.entry?.startsWith('number/') && !note.isDisputed) continue
      const name = note.term === null ? here.get(`${note.schema}.${note.table}`.toLowerCase()) : undefined
      if (note.term === null ? name === undefined : said.length === 0 || !fits(note, { words: said, tables: [] })) continue
      const before = found.get(note.id)
      if (before && saysMore(before) >= saysMore(note)) continue
      found.set(note.id, name === undefined ? note : { ...note, schema: null, table: name })
    }
  }
  const all = [...found.values()]
  return { items: all.slice(0, MOST_NOTES), isMore: all.length > MOST_NOTES }
}
