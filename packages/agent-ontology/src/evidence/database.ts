/** What a database says now about the tables and columns that an entry rests on. */
import type { DataSchema } from '@nexgile/agent-spec/schema'
import { DOCUMENT_ENGINES, isUnique, placeOf, type ColumnDescription, type ColumnKind, type DatabaseEngine, type DatabaseReader, type Found, type TableDescription, type TableName } from '../from-sql/describe.ts'
import { kept, type Change, type Evidence, type Fact } from './change.ts'
import type { DatabaseNeed, TableNeed } from './needs.ts'
import { columnsByField, nameTwice, takenFrom, type QueryColumn } from './query.ts'
import { listed, sortOf } from './shape.ts'

/** What the database says about a query that a person wrote, without running it. `gone`: it does not know a table or a column of it any more. */
export type QueryAnswer = { kind: 'columns'; columns: QueryColumn[] } | { kind: 'gone'; message: string; isTable: boolean } | { kind: 'not_read'; message: string }

export interface DatabaseNow {
  engine: DatabaseEngine
  /** Every table and view that the account can see. */
  tables: readonly (TableName & { readable: boolean })[]
  /** Where the names lead that entries write, as the database itself says it (`findNeeded`). Without it they are looked for in `tables`. */
  found?: ReadonlyMap<string, Found | null>
  /** The description of a table by its place, for those that entries need. */
  described: ReadonlyMap<string, TableDescription>
  /** Why there is none for a table that is there: a view that divides by zero, or whose table is gone. */
  notRead?: ReadonlyMap<string, string>
}

/** Null: a part that this entry needs is there and could not be read, so nothing is known about the entry. The text says what. */
export type EvidenceOrNot = { ok: true; evidence: Evidence } | { ok: false; why: string }

const SCHEMAS = ['public', 'dbo']

/** `orders.lines[]`: a list inside of documents, whose items are rows. */
const isInList = (written: string): boolean => /\[\](?:\.|$)/.test(written)
const partsInList = (written: string): string[] => written.split('.').filter((part) => part !== '')

/** The parts of a name as a person writes it: `finance.invoices`, `"Größen".KUNNR`, `[Lager 2].Artikel`. */
const partsOf = (written: string): string[] => isInList(written) ? partsInList(written) : [...written.matchAll(/(?:^|\.)(?:"((?:[^"]|"")+)"|\[([^\]]+)\]|([^".[\]]+))/g)].map(([, quoted, inBrackets, bare]) => quoted?.replaceAll('""', '"') ?? inBrackets ?? bare!)

/** The parts of the name of a table in the call of a read. A part with a point in it stands in quotes: `"Größen".KUNNR`. Null: it is no such name. */
export function partsOfRead(name: string): string[] | null {
  if (isInList(name)) return /^[^".]+(?:\.[^".]+)*$/.test(name) ? partsInList(name) : null
  const parts = [...name.matchAll(/(?:^|\.)(?:"((?:[^"]|"")+)"|([^".]+))/g)]
  if (parts.length === 0 || parts.length > 3 || name.startsWith('.') || parts.map(([all]) => all).join('') !== name) return null
  return parts.map(([, quoted, bare]) => quoted?.replaceAll('""', '"') ?? bare!)
}

/** The table that an entry means with `finance.invoices`, `invoices` or `"Größen".KUNNR`, when only the tables are known. */
export function tableFor<T extends TableName>(written: string, tables: readonly T[], engine: DatabaseEngine): T | null {
  const exact = tables.find((one) => placeOf(one) === written)
  if (exact) return exact
  const fold = foldOf(engine)
  const whole = tables.filter((one) => fold(placeOf(one)) === fold(written))
  if (whole.length === 1) return whole[0]!
  const parts = partsOf(written)
  const [name, schema] = [parts.at(-1), parts.at(-2)]
  if (name === undefined) return null
  const named = tables.filter((one) => fold(one.name) === fold(name) && (schema === undefined || fold(one.schema) === fold(schema)))
  // without a schema the database takes the usual one
  return named.find((one) => SCHEMAS.includes(one.schema.toLowerCase())) ?? (named.length === 1 ? named[0]! : null)
}

/**
 * SQL Server, MySQL and MariaDB do not tell capitals and small letters apart in the name of a column. The Runtime writes the names of PostgreSQL and
 * Oracle in quotes, so there they count, as in every document. A person who writes about Oracle still means `CUSTOMERS` with `customers`: nobody there writes in capitals.
 */
const foldOf = (engine: DatabaseEngine, isRead = false) => (engine === 'postgresql' || isOfDocuments(engine) || (engine === 'oracle' && isRead) ? (name: string): string => name : (name: string): string => name.toLowerCase())

/** Whether two written names lead to the same column there. */
export const namesTheSame = (one: string, other: string, engine: DatabaseEngine): boolean => foldOf(engine)(one) === foldOf(engine)(other)

const isOfDocuments = (engine: DatabaseEngine): boolean => (DOCUMENT_ENGINES as readonly DatabaseEngine[]).includes(engine)

/** Asks the database where the names lead that these entries write. */
export async function findNeeded(reader: Pick<DatabaseReader, 'find'>, needs: readonly Pick<DatabaseNeed, 'tables'>[]): Promise<Map<string, Found | null>> {
  const names = new Map<string, string[]>()
  for (const { table, isRead, link } of needs.flatMap(({ tables }) => tables)) {
    for (const parts of [isRead ? partsOfRead(table) : partsOf(table), link ? partsOf(link.to) : null]) if (parts && parts.length > 0) names.set(JSON.stringify(parts), parts)
  }
  if (names.size === 0) return new Map()
  const found = await reader.find([...names.values()])
  return new Map([...names.keys()].map((key, index) => [key, found[index] ?? null]))
}

type Names = Pick<DatabaseNow, 'engine' | 'tables' | 'found'>

/**
 * Where a name leads. For a read the database alone says it, because it is asked for exactly this. An object, a link and a source say it in the
 * words of a person, so a table that has this name in another schema is meant too.
 */
function leadsTo({ table: written, isRead, isPlace }: Pick<TableNeed, 'table' | 'isRead' | 'isPlace'>, { engine, tables, found }: Names): Found | null {
  const parts = isRead ? partsOfRead(written) : partsOf(written)
  const own = found?.get(JSON.stringify(parts)) ?? null
  if ((isRead && found) || (own !== null && own !== 'elsewhere')) return own
  // the last part of a place can be a column, and then the first one is no database
  return tableFor(written, tables, engine) ?? (isPlace ? null : own)
}

/** The tables whose descriptions these entries need. A source that names a column has it at the end of its place. */
export function tablesNeeded(needs: readonly DatabaseNeed[], now: Names): TableName[] {
  const found = new Map<string, TableName>()
  for (const need of needs.flatMap(({ tables }) => tables)) {
    const at = tableOrColumnAt(need, now)
    if (at && at !== 'elsewhere') found.set(placeOf(at.table), { schema: at.table.schema, name: at.table.name })
  }
  return [...found.values()]
}

function tableOrColumnAt(need: TableNeed, now: Names): { table: Exclude<Found, 'elsewhere'>; column: string | null } | 'elsewhere' | null {
  const table = leadsTo(need, now)
  if (table) return table === 'elsewhere' ? table : { table, column: null }
  if (need.isRead) return null
  // a field of a document can lie inside of another one: `shop.orders.customer.city`
  for (let cut = need.table.lastIndexOf('.'); cut > 0; cut = need.table.lastIndexOf('.', cut - 1)) {
    const shorter = tableFor(need.table.slice(0, cut), now.tables, now.engine)
    if (shorter) return { table: shorter, column: need.table.slice(cut + 1).replace(/^["[]|["\]]$/g, '') }
    if (!isOfDocuments(now.engine)) break
  }
  return null
}

export function databaseEvidence(need: DatabaseNeed, now: DatabaseNow, entry: string, query: QueryAnswer | null = null): EvidenceOrNot {
  const evidence: Evidence = { facts: {}, missing: [], wrong: [], ...(isOfDocuments(now.engine) && { isOfSome: true }) }
  for (const one of need.tables) {
    const found = tableOrColumnAt(one, now)
    if (found === 'elsewhere') return { ok: false, why: `"${one.table}" lies in another database, or belongs to the database itself. Nobody looks there whether it is still as it was.` }
    if (!found) {
      const near = one.isRead ? tableFor(one.table, now.tables, now.engine) : null
      const instead = near ? { instead: `There is a table "${placeOf(near)}", which this name does not lead to. Write it so.` } : {}
      if (!evidence.missing.some(({ place }) => place === one.table)) evidence.missing.push({ place: one.table, what: `the table "${one.table}"`, isWhole: true, ...instead })
      continue
    }
    const place = placeOf(found.table)
    const table = now.described.get(place)
    if (found.table.readable && !table && now.notRead?.has(place)) return { ok: false, why: `Nobody can say what "${place}" is like. ${now.notRead.get(place)!}` }
    if (!found.table.readable || !table?.readable) return { ok: false, why: `The account of the connection may not read the table "${place}".` }
    addTable(evidence, found.column === null ? one : { ...one, columns: [...one.columns, { name: found.column }] }, table, now)
  }
  if (query?.kind === 'not_read') return { ok: false, why: query.message }
  if (query?.kind === 'columns' && need.query) addQuery(evidence, need.query.output, query.columns, entry, now.engine)
  if (query?.kind === 'gone') evidence.missing.push({ place: QUERY, what: `something that the query of "${entry}" reads`, instead: query.message, isWhole: query.isTable })
  return { ok: true, evidence }
}

function addTable({ facts, missing, wrong }: Evidence, need: TableNeed, table: TableDescription, now: DatabaseNow): void {
  const place = placeOf(table)
  const fold = foldOf(now.engine, need.isRead)
  const columnFor = (name: string) => table.columns.find((one) => one.name === name) ?? table.columns.find((one) => fold(one.name) === fold(name)) ?? (isOfDocuments(now.engine) ? aroundOrInside(name, table.columns) : undefined)
  facts[place] ??= {
    what: `the ${table.kind} "${place}"`,
    sort: 'table',
    ...(table.comment === undefined ? {} : { says: { words: kept(table.comment) } }),
    names: Object.fromEntries(table.columns.map((one) => [one.name, sortOfColumn(one)])),
  }
  for (const { name, shape } of need.columns) {
    const found = columnFor(name)
    const own = `${place}.${name}`
    const what = `the ${isOfDocuments(now.engine) ? 'field' : 'column'} "${name}" of the ${table.kind} "${place}"`
    if (!found) {
      if (!missing.some((one) => one.place === own)) missing.push({ place: own, what, within: place, isWhole: false })
      continue
    }
    facts[own] = { what, sort: sortOfColumn(found), says: saysOfColumn(found) }
    if (shape && !(need.isRead ? canBeRead(shape, found, now.engine) : canHold(shape, found))) wrong.push(neverFits(own, shape, what, found))
  }
  const areThere = (names: readonly string[]) => names.every((name) => columnFor(name))
  if (need.key && areThere(need.key)) {
    const isKey = isUnique(table, need.key.map((name) => columnFor(name)!.name))
    facts[`${place} (${need.key.join(', ')})`] = { what: `${columnsInWords(need.key)} of "${place}"`, sort: 'key', ...(isKey ? { says: { unique: 'yes' } } : {}) }
  }
  const to = need.link && leadsTo({ table: need.link.to }, now)
  if (need.link && to && to !== 'elsewhere' && areThere(need.link.columns)) {
    const { columns, toColumns } = need.link
    const isDeclared = table.foreignKeys.some((key) => placeOf(key.to) === placeOf(to) && same(key.columns, columns, fold) && same(key.toColumns, toColumns, fold))
    facts[`${place} (${columns.join(', ')}) = ${placeOf(to)}`] = { what: `${columnsInWords(columns)} of "${place}" and ${columnsInWords(toColumns)} of "${placeOf(to)}"`, sort: 'link', ...(isDeclared ? { says: { reference: 'yes' } } : {}) }
  }
}

/** `ship_to` of a document that is described by `ship_to.city`, and `lines.sku` where `lines` is a list of documents: what it holds stands there as JSON. */
function aroundOrInside(name: string, columns: readonly ColumnDescription[]): ColumnDescription | undefined {
  if (columns.some((one) => one.name.startsWith(`${name}.`))) return { name, kind: 'json', type: 'object', nullable: true }
  const outer = columns.find((one) => (one.kind === 'json' || one.kind === 'list') && name.startsWith(`${one.name}.`))
  return outer && { name, kind: 'json', type: `a part of ${outer.type}`, nullable: true }
}

/** What a read takes from the answer to its query, and no other column: with `select *`, there can be many that nobody asked for. */
function addQuery({ facts, missing, wrong }: Evidence, output: DataSchema, columns: readonly QueryColumn[], entry: string, engine: DatabaseEngine): void {
  const names = columns.map(({ name }) => name)
  const taken = takenFrom(output)
  facts[QUERY] = { what: `the query of "${entry}"`, sort: 'query', names: Object.fromEntries(columns.map((one) => [one.name, sortOfColumn(one)])) }
  const add = (place: string, what: string, shape: DataSchema, found: QueryColumn | undefined, isNeeded: boolean, others: readonly string[] = []): void => {
    // a field that need not be there, and never was, can be meant so
    if (!found) return void missing.push({ place, what, within: QUERY, isWhole: false, ...(isNeeded ? {} : { isUnproven: true }), ...(others.length > 1 ? { instead: `Several columns could be it now: ${others.map((name) => `"${name}"`).join(', ')}.` } : {}) })
    facts[place] = { what, sort: sortOfColumn(found), says: { type: found.type } }
    if (!canBeRead(shape, found, engine)) wrong.push(neverFits(place, shape, what, found))
  }
  if (taken.kind === 'first') add(`${QUERY} value`, `the first column that the query of "${entry}" gives`, taken.shape, columns[0], true)
  else {
    const byField = columnsByField(taken.fields.map(({ name }) => name), names)
    for (const { name, shape, isNeeded } of taken.fields) add(`${QUERY} field ${name}`, `the column "${name}" that the query of "${entry}" gives`, shape, columns[byField.get(name) ?? -1], isNeeded, names.filter((other) => other.toLowerCase() === name.toLowerCase()))
  }
  const twice = nameTwice(names)
  if (twice !== undefined) wrong.push({ effect: 'broken', code: 'twice', place: QUERY, text: twice === '' ? `A column that the query of "${entry}" gives has no name, so each read is refused.` : `Two columns that the query of "${entry}" gives have the name "${twice}", so each read is refused.` })
}

const neverFits = (place: string, shape: DataSchema, what: string, column: QueryColumn): Change => ({ effect: 'broken', code: 'other_sort', place, text: `The entry has a ${sortOf(shape)} for ${what}, and there it is "${sortOfColumn(column)}".` })

/** The place of a query in the facts of its read. */
const QUERY = 'query'

const WORDS: Record<ColumnKind, string> = {
  text: 'text', integer: 'whole number', decimal: 'decimal', boolean: 'true or false', date: 'date', moment: 'date-time', time: 'time', uuid: 'id', json: 'json', binary: 'binary', list: 'list', other: 'other',
}
const sortOfColumn = ({ kind, items, type }: Pick<ColumnDescription, 'kind' | 'items' | 'type'>): string => (kind === 'list' ? `list of ${WORDS[items ?? 'other']}` : kind === 'other' ? type : WORDS[kind])

const saysOfColumn = ({ type, nullable, choices, comment }: ColumnDescription): NonNullable<Fact['says']> => ({
  type,
  ...(nullable ? { empty: 'yes' } : {}),
  ...(choices ? { values: listed(choices) } : {}),
  ...(comment === undefined ? {} : { words: kept(comment) }),
})

/** The kinds of columns of which a read can make each form of a single value (`rows.ts` of the Runtime). A text can hold a number or a day. What means yes in a column of texts or of numbers, only its people know. */
const READ_AS: Record<string, readonly ColumnKind[]> = {
  text: ['integer', 'decimal', 'date', 'moment', 'time', 'uuid', 'binary'],
  file: ['integer', 'decimal', 'date', 'moment', 'time', 'uuid', 'binary'],
  decimal: ['integer', 'decimal'],
  integer: ['integer', 'decimal'],
  boolean: ['boolean'],
  date: ['date', 'moment'],
  'date-time': ['moment'],
  time: ['time'],
}
/** A time in some zone is never only a day, and neither is one in a list. A column without a zone can hold days, as midnight. */
const NEVER_A_DAY = /^date-time$|^datetimeoffset|^timestamp_l?tz|with (?:local )?time zone|^list of |\[\]$/i
/** For these systems a "timestamp" is a time in the zone of the session, and for the others one without a zone. */
const TIMESTAMP_IN_ZONE: ReadonlySet<DatabaseEngine> = new Set(['mysql', 'mariadb', 'databricks', 'bigquery'])
/** A column that can be a yes or no, or one digit: these systems have no word for the difference. */
const IS_FLAG = /^(?:tinyint\(1\)|bit\(1\)|number\(1\))$/i

/** Whether a read can make this shape of a column at all. A no is certain: each read that finds a value there fails. */
function canBeRead(shape: DataSchema, { kind, items = 'other', type }: Pick<ColumnDescription, 'kind' | 'items' | 'type'>, engine: DatabaseEngine): boolean {
  if (kind === 'json') return true
  if (shape.type === 'array') {
    // the database says of what a list of lists is in the end
    let item = shape.items
    while (item.type === 'array') item = item.items
    return kind === 'list' && canBeRead(item, { kind: items, type }, engine)
  }
  if (shape.type === 'object' || kind === 'list') return false
  if (kind === 'text' || kind === 'other') return shape.type !== 'boolean'
  const form = shape.type === 'string' ? (shape.format ?? 'text') : shape.type
  if (IS_FLAG.test(type) && (form === 'boolean' || READ_AS[form]?.includes('integer'))) return true
  return (READ_AS[form] ?? []).includes(kind) && !(form === 'date' && kind === 'moment' && (NEVER_A_DAY.test(type) || (TIMESTAMP_IN_ZONE.has(engine) && /^timestamp\b/i.test(type))))
}

/** Whether a column of this kind could hold what an object says about it. A query can turn a time into a day, so only what is far off is a no. */
function canHold(shape: DataSchema, { kind: own, type, seen }: Pick<ColumnDescription, 'kind' | 'type' | 'seen'>): boolean {
  // one odd document among a thousand does not make the field another one
  const kind = seen?.mostly ?? own
  if (kind === 'other' || kind === 'json' || kind === 'text') return shape.type !== 'array' || kind !== 'text'
  if (kind === 'list') return shape.type === 'array'
  if (shape.type === 'string') return shape.format !== 'decimal' || kind === 'decimal' || kind === 'integer'
  if (shape.type === 'integer') return kind === 'integer' || kind === 'decimal' || IS_FLAG.test(type)
  if (shape.type === 'boolean') return kind === 'boolean' || kind === 'integer'
  return false
}

const columnsInWords = (columns: readonly string[]): string => `the ${columns.length === 1 ? 'column' : 'columns'} ${columns.map((name) => `"${name}"`).join(', ')}`
const same = (left: readonly string[], right: readonly string[], fold: (name: string) => string): boolean => left.length === right.length && left.every((name, index) => fold(name) === fold(right[index]!))
