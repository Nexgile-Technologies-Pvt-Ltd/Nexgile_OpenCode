/**
 * What changed in a source for an entry of the company map (CMP-8, docs/cloud/company-map-changes.md).
 *
 * The Runtime asks a database for the few tables that an area needs, with all that it says about them (database.ts). For the company map there is a list of
 * everything in a source, which is kept anyway: names and written types, and never a row. Here two of these lists are compared for what an entry needs, in
 * the way and in the words of the Runtime, with three things more:
 *
 * - what is gone is looked for under another name: at the same place, with the same type;
 * - a limit, a description or the order of the columns is no change, because no answer gets wrong by it;
 * - of a column that can hold only some words, one that is not among them any more is a change, and a new one is none;
 * - a moment that has a time zone now and had none before is another sort, because each day begins at another hour then.
 */
import { placeOf, tableKey, type ColumnDescription, type DatabaseEngine, type TableDescription, type TableName } from '../from-sql/describe.ts'
import { wordsOfType, writtenType } from '../from-sql/written.ts'
import { changesFor, sumOf, UNKNOWN, upper, type Change, type Evidence } from './change.ts'
import { databaseEvidence, tablesNeeded, type DatabaseNow } from './database.ts'
import type { DatabaseNeed, TableNeed } from './needs.ts'
import type { Renamed } from './renamed.ts'

export interface SourceColumn {
  name: string
  /** As the database writes it: `numeric(12,2)`. */
  type: string
  /** How the company calls it, when the type is one of its own: `shop.euros`. Before we knew what such a type holds, this was its `type`. */
  named?: string
}
export interface SourceTable extends TableName {
  kind: 'table' | 'view'
  /** In the order of the table. */
  columns: readonly SourceColumn[]
  /** The names of columns that the account may not read. */
  others?: readonly string[]
}
/** Everything that an account sees in a source. */
export interface SourceNow {
  engine: DatabaseEngine
  tables: readonly SourceTable[]
  /** There are more tables than were read, so one that is missing here is not gone. */
  isCut?: boolean
}
/** A source as it was when an entry was right: the tables that it needs, and whether another one was there too. What was there cannot be the new name of something. */
export interface SourceBefore extends SourceNow {
  wasThere?(table: TableName): boolean
  /** Somebody approved the entry after the source had changed. So what the source had before says nothing against it, and only helps to find what is missing under another name. */
  isPast?: boolean
  /** What somebody has said before about other names, the last one at the end. An entry can come back with an older text, and nobody is asked to find the new name once more. */
  names?: readonly Renamed[]
}

/** What could have taken the place of something that is gone. */
export interface Fit {
  table: TableName
  /** Null: the whole table. */
  column: string | null
  /** It stands where the other one stood: between the same columns, or with the same columns. */
  isAtSamePlace: boolean
  /** Its type is written as the other one's was. */
  isSameType: boolean
}
/** `to`: the source as the map calls it, over which connection it was asked, and the table in it. `from`: the connection of the own one. */
export interface PartnerShare { was: number; is: number; keys: number; from: { connectionId: string }; to: { source: string; connectionId: string; table: TableName } }

export interface SourceChange extends Change {
  /** What happened, without a guess at a new name. `text` has both. */
  fact: string
  table: TableName
  column: string | null
  /** The type that it had and has, as the database writes it. Null: nobody knows it, or it is not there. */
  was: string | null
  is: string | null
  fits: Fit[]
  /** Exactly one fits in every way. It is still a person who says that it is the same. */
  isLikely: boolean
  /** It is there, and the account may not read it. */
  isForbidden?: true
  /** It did not come back: what needed it names something else now. */
  isLeft?: true
  /** For `partners`: which share of its keys had and has a partner, from 0 to 1, of how many that were looked at, and where the others are. */
  partners?: PartnerShare
}

/** More of them are a guess and no help. */
export const MOST_FITS = 5

/** What an entry needs, and how it was when the entry was right. Without `before` only what is missing now is told: whatever else is odd was so when somebody approved it, and is no change. */
export function sourceChanges(need: DatabaseNeed, before: SourceBefore | null, now: SourceNow, title: string): SourceChange[] {
  const then = before && lookedAt(need, knownSince(before, now))
  const today = lookedAt(need, now)
  // a limit that is another one, and words about a table, change no answer
  const changes = changesFor(then && before.isPast !== true ? evidenceOf(need, then, title).facts : null, evidenceOf(need, today, title)).filter(({ effect, code, isWhole }) => (effect === 'broken' || code === 'other_sort' || code === 'type' || code === 'values') && !(isWhole && now.isCut))
  const old = before?.isPast === true ? null : then
  return changes.flatMap((change) => (change.isWhole ? tableGone(change, need, before, now) : columnChanged(change, then?.tables ?? null, today.tables, now, before?.names ?? []) ?? [])).filter(({ code, was, is }) => code !== 'other_sort' || (old !== null && was !== null && was !== is))
}

/** The columns with a type of the company's own, by table. A source has thousands of tables, and as many entries ask. */
const ownTypes = new WeakMap<SourceNow['tables'], ReadonlyMap<string, ReadonlyMap<string, SourceColumn>>>()
function ownTypesIn({ tables }: SourceNow): ReadonlyMap<string, ReadonlyMap<string, SourceColumn>> {
  let found = ownTypes.get(tables)
  if (!found) {
    found = new Map(tables.flatMap((table) => { const own = table.columns.filter(({ named }) => named !== undefined); return own.length === 0 ? [] : [[tableKey(table), new Map(own.map((one) => [one.name, one]))] as const] }))
    ownTypes.set(tables, found)
  }
  return found
}
/** Such a type was kept by its name alone once. Where it has the same name today it is the same type, and what we have learnt about it since is no change of the source. */
function knownSince(before: SourceBefore, now: SourceNow): SourceBefore {
  const today = ownTypesIn(now)
  if (today.size === 0) return before
  return { ...before, tables: before.tables.map((table) => {
    const own = today.get(tableKey(table))
    return own === undefined ? table : { ...table, columns: table.columns.map((one) => { const is = own.get(one.name); return is !== undefined && one.named === undefined && is.named === one.type ? is : one }) }
  }) }
}

function evidenceOf(need: DatabaseNeed, { database }: Looked, title: string): Evidence {
  const found = databaseEvidence(need, database, title)
  // every table of the list can be read, and all of them are described
  if (!found.ok) throw new Error(found.why)
  return found.evidence
}
interface Looked { database: DatabaseNow; tables: Map<string, SourceTable> }

/** Where the names of entries lead in one list, so that a thousand entries do not go through five thousand tables each. */
interface Index { listed: TableListed[]; byKey: Map<string, SourceTable>; byPlace: Map<string, SourceTable>; led: Map<string, SourceTable | null> }
type TableListed = TableName & { readable: boolean }
const INDEXES = new WeakMap<SourceNow, Index>()
function indexOf(source: SourceNow): Index {
  const known = INDEXES.get(source)
  if (known) return known
  const index: Index = { listed: source.tables.map((one) => ({ ...nameOf(one), readable: true })), byKey: new Map(source.tables.map((one) => [tableKey(one), one])), byPlace: new Map(source.tables.toReversed().map((one) => [placeOf(one), one])), led: new Map() }
  INDEXES.set(source, index)
  return index
}
/** The table that an entry means, or null. */
function tableAt({ table, isRead, isPlace }: TableNeed, source: SourceNow): SourceTable | null {
  const { listed, byKey, byPlace, led } = indexOf(source)
  const exact = byPlace.get(table)
  if (exact) return exact
  const key = JSON.stringify([table, isRead, isPlace])
  const known = led.get(key)
  if (known !== undefined) return known
  const [found] = tablesNeeded([{ kind: 'database', ref: '', query: null, tables: [{ table, columns: [], ...(isRead && { isRead }), ...(isPlace && { isPlace }) }] }], { engine: source.engine, tables: listed })
  const one = found ? byKey.get(tableKey(found))! : null
  led.set(key, one)
  return one
}

/** The tables that an entry needs, as far as they are there. */
export const tablesFor = (need: DatabaseNeed, source: SourceNow): SourceTable[] => [...new Set(need.tables.flatMap((one) => tableAt(one, source) ?? []))]

/** The same in the shape that the readers of a database give them. */
function lookedAt(need: DatabaseNeed, source: SourceNow): Looked {
  const needed = tablesFor(need, source)
  return {
    database: { engine: source.engine, tables: needed.map((one) => ({ ...nameOf(one), readable: true })), described: new Map(needed.map((one) => [placeOf(one), described(one, source.engine)])) },
    tables: new Map(needed.map((one) => [placeOf(one), one])),
  }
}

const described = ({ schema, name, kind, columns }: SourceTable, engine: DatabaseEngine): TableDescription => ({
  schema, name, kind, columns: columns.map((one) => columnOf(one, engine)), primaryKey: null, uniqueKeys: [], foreignKeys: [], rows: { count: null, how: 'unknown' }, readable: true,
})
/** `type` holds only what matters for an answer, so that two of them are different when an answer would be. */
function columnOf({ name, type }: SourceColumn, engine: DatabaseEngine): ColumnDescription {
  const { kind, items, hasZone } = writtenType(type, engine)
  const choices = wordsOfType(type)
  return { name, kind, ...(choices && { choices }), type: kind === 'other' ? UNKNOWN : hasZone === undefined ? kind : hasZone ? 'a time with its time zone' : 'a time without a time zone', nullable: false, ...(items && { items }) }
}

const told = (change: Omit<SourceChange, 'fact'>, fact: string, guess = ''): SourceChange => ({ ...change, fact, text: `${fact}${guess}` })
const whatOf = ({ kind }: Pick<SourceTable, 'kind'>, place: string, column: string): string => `the column "${column}" of the ${kind} "${place}"`

/** Null: no answer gets wrong by it. */
function columnChanged(change: Change, then: ReadonlyMap<string, SourceTable> | null, tables: ReadonlyMap<string, SourceTable>, now: SourceNow, names: readonly Renamed[]): SourceChange | null {
  // the longest one: a name can have a point in it
  const [place, table] = [...tables].filter(([one]) => change.place.startsWith(`${one}.`)).sort(([a], [b]) => b.length - a.length)[0]!
  const column = change.place.slice(place.length + 1)
  const old = then?.get(place) ?? null
  const [was, is] = [typeIn(old, column), typeIn(table, column)]
  const base = { table: nameOf(table), column, was, is, fits: [] as Fit[], isLikely: false }
  if (change.code === 'values') {
    // a new state makes nothing wrong. One that has another name now does: whoever asks for the old one gets 0, and it looks like a number
    const [words, before] = [wordsOfType(is ?? ''), wordsOfType(was ?? '')]
    const gone = words === undefined ? [] : (before ?? []).filter((word) => !words.includes(word))
    return gone.length === 0 ? null : told({ ...change, ...base, code: 'type' }, `${upper(whatOf(table, place, column))} cannot hold ${new Intl.ListFormat('en').format(gone.slice(0, MOST_FITS).map((word) => `"${word}"`))} any more.`)
  }
  if (change.code !== 'gone') {
    // another time zone moves rows from one day into the next, and nobody would see it in the number
    if (change.code === 'type') return told({ ...change, ...base, effect: 'broken' }, `${upper(whatOf(table, place, column))} was ${was} and is ${is} now, so each day begins at another hour.`)
    return told({ ...change, ...base }, change.text)
  }
  if (table.others?.some((name) => name === column)) return told({ ...change, ...base, isForbidden: true }, `The account of the connection may not read ${whatOf(table, place, column)} any more.`)
  const { fits, isLikely } = old && was !== null ? fitsFor(column, old, table, now.engine) : toldBefore({ table: nameOf(table), column }, names, now)
  return told({ ...change, ...base, fits, isLikely }, `${upper(whatOf(table, place, column))} is gone.`, inWords(fits.map((one) => one.column!), isLikely))
}

function tableGone(change: Change, need: DatabaseNeed, before: SourceBefore | null, now: SourceNow): SourceChange {
  const needed = need.tables.find(({ table }) => table === change.place)!
  const old = before && tableAt(needed, before)
  // an older text names a table that had another name already when the entry was right last
  const earlier = old === null && before?.names ? tableAt(needed, { engine: now.engine, tables: before.names.flatMap(({ from }) => (from.column === null ? [{ ...from.table, kind: 'table' as const, columns: [] }] : [])) }) : null
  const { fits, isLikely } = old ? likely(tablesLike(old, before!, now)) : toldBefore(earlier && { table: nameOf(earlier), column: null }, before?.names ?? [], now)
  const fact = `The ${old?.kind ?? 'table'} "${old ? placeOf(old) : change.place}" is gone, or the account of the connection may not see it any more.`
  return told({ ...change, table: old || earlier ? nameOf((old ?? earlier)!) : { schema: '', name: change.place }, column: null, was: null, is: null, fits, isLikely }, fact, inWords(fits.map((one) => placeOf(one.table)), isLikely))
}

const likely = (fits: Fit[]): Pick<SourceChange, 'fits' | 'isLikely'> => ({ fits, isLikely: fits.length === 1 && fits[0]!.isAtSamePlace })

/** The name that somebody has given to it before, through as many names as it has had since, when that one is there. */
function toldBefore(gone: Renamed['from'] | null, names: readonly Renamed[], now: SourceNow): Pick<SourceChange, 'fits' | 'isLikely'> {
  let at = gone
  for (const { from, to } of at ? names : []) if (from.column === at!.column && tableKey(from.table) === tableKey(at!.table)) at = to
  const table = at && at !== gone ? indexOf(now).byKey.get(tableKey(at.table)) : undefined
  if (!table || (at!.column !== null && typeIn(table, at!.column) === null)) return { fits: [], isLikely: false }
  return { fits: [{ table: nameOf(table), column: at!.column, isAtSamePlace: true, isSameType: true }], isLikely: true }
}

/** Whether what a change is about is there again as it was. */
export function isAsItWas({ table, column, was }: Pick<SourceChange, 'table' | 'column' | 'was'>, now: SourceNow): boolean {
  // nobody knew the table, so it is named as the entry writes it
  const one = indexOf(now).byKey.get(tableKey(table)) ?? (table.schema === '' ? tableAt({ table: table.name, columns: [] }, now) : null)
  if (!one || column === null) return one !== null
  const is = typeIn(one, column)
  const words = wordsOfType(is ?? '')
  return is !== null && (was === null || (isSameSort(is, was, now.engine) && (words === undefined || (wordsOfType(was) ?? []).every((word) => words.includes(word)))))
}

const nameOf = ({ schema, name }: TableName): TableName => ({ schema, name })
const typeIn = (table: SourceTable | null, column: string): string | null => (table?.columns.find(({ name }) => name === column) ?? table?.columns.find(({ name }) => name.toLowerCase() === column.toLowerCase()))?.type ?? null
function inWords(names: readonly string[], isLikely: boolean): string {
  if (names.length === 0) return ''
  const quoted = names.map((name) => `"${name}"`)
  return isLikely ? ` It is probably called ${quoted[0]} now.` : ` It could be ${quoted.length === 1 ? quoted[0] : `${quoted.slice(0, -1).join(', ')} or ${quoted.at(-1)}`} now.`
}

/**
 * The columns that were not there before and hold the same sort of value. Those between the same two columns come first: as many as are gone there are the same
 * ones in the same order, and otherwise nobody can tell which is which. Without one there, those whose type is written in the same way.
 */
function fitsFor(column: string, old: SourceTable, now: SourceTable, engine: DatabaseEngine): Pick<SourceChange, 'fits' | 'isLikely'> {
  const [then, today] = [old, now].map(({ columns }) => new Set(columns.map(({ name }) => name))) as [Set<string>, Set<string>]
  const sortOf = ({ type }: SourceColumn): string => JSON.stringify(writtenType(type, engine))
  const own = old.columns.find(({ name }) => name === column) ?? old.columns.find(({ name }) => name.toLowerCase() === column.toLowerCase())!
  const isAlike = (one: SourceColumn): boolean => sortOf(one) === sortOf(own)
  const gone = old.columns.filter((one) => !today.has(one.name) && isAlike(one) && gapOf(old, one.name, today) === gapOf(old, own.name, today))
  const added = now.columns.filter((one) => !then.has(one.name) && isAlike(one))
  const here = added.filter(({ name }) => gapOf(now, name, then) === gapOf(old, own.name, today))
  const fit = (one: SourceColumn, isAtSamePlace: boolean): Fit => ({ table: nameOf(now), column: one.name, isAtSamePlace, isSameType: one.type === own.type })
  if (here.length > 0 && here.length === gone.length) return { fits: [fit(here[gone.indexOf(own)]!, true)], isLikely: true }
  const fits = here.length > 0 ? here.map((one) => fit(one, true)) : added.filter(({ type }) => type === own.type).map((one) => fit(one, false))
  return { fits: fits.sort((a, b) => Number(b.isSameType) - Number(a.isSameType)).slice(0, MOST_FITS), isLikely: false }
}

/** Two types as a database writes them that hold the same sort of value: `varchar(3)` and `nvarchar(80)`. */
export const isSameSort = (one: string, other: string, engine: DatabaseEngine): boolean => JSON.stringify(writtenType(one, engine)) === JSON.stringify(writtenType(other, engine))

/** Between which two columns one stands that are in both lists. */
function gapOf({ columns }: SourceTable, column: string, others: ReadonlySet<string>): string {
  const at = columns.findIndex(({ name }) => name === column)
  return JSON.stringify([columns.slice(0, at).findLast(({ name }) => others.has(name))?.name ?? null, columns.slice(at + 1).find(({ name }) => others.has(name))?.name ?? null])
}

/** Tables that were not there before and have the columns of the one that is gone. */
function tablesLike(old: SourceTable, before: SourceBefore, now: SourceNow): Fit[] {
  const known = indexOf(before).byKey
  const print = printOf(old, before.engine)
  const names = new Set(old.columns.map(({ name }) => name))
  const all = now.tables
    .filter((one) => !known.has(tableKey(one)) && before.wasThere?.(one) !== true)
    .map((one): Fit & { share: number } => ({
      table: nameOf(one), column: null, isAtSamePlace: printOf(one, now.engine) === print, isSameType: one.kind === old.kind,
      share: one.columns.filter(({ name }) => names.has(name)).length / Math.max(names.size, one.columns.length),
    }))
    .filter(({ isAtSamePlace, share, table }) => isAtSamePlace || share >= (table.name === old.name ? 0.5 : 0.8))
    .sort((a, b) => Number(b.isAtSamePlace) - Number(a.isAtSamePlace) || b.share - a.share)
    .map(({ share: _, ...fit }) => fit)
  const best = all.filter(({ isAtSamePlace }) => isAtSamePlace === all[0]!.isAtSamePlace)
  // one that has kept its name and lies in another schema is meant before one that only looks the same
  const moved = best.filter(({ table }) => table.name === old.name)
  return (moved.length > 0 ? moved : best).slice(0, MOST_FITS)
}
const PRINTS = new WeakMap<SourceTable, string>()
/** The names and the sorts of its columns, whatever their order is. */
function printOf(table: SourceTable, engine: DatabaseEngine): string {
  const known = PRINTS.get(table)
  if (known !== undefined) return known
  const print = sumOf(JSON.stringify(table.columns.map(({ name, type }) => JSON.stringify([name, writtenType(type, engine)])).sort()))
  PRINTS.set(table, print)
  return print
}

/** Tables that were not there at the last look. Nothing rests on them yet. */
export const newTables = (before: SourceNow, now: SourceNow): TableName[] => {
  const known = indexOf(before).byKey
  return now.tables.filter((one) => !known.has(tableKey(one))).map(nameOf)
}
