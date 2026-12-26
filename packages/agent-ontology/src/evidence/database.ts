/** What a database says now about the tables and columns that an entry rests on. */
import type { DataSchema } from '@nexgile/agent-spec/schema'
import { isUnique, placeOf, type ColumnDescription, type ColumnKind, type DatabaseEngine, type TableDescription, type TableName } from '../from-sql/describe.ts'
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
  /** The description of a table by its place, for those that entries need. */
  described: ReadonlyMap<string, TableDescription>
}

/** Null: a part that this entry needs is there and could not be read, so nothing is known about the entry. The text says what. */
export type EvidenceOrNot = { ok: true; evidence: Evidence } | { ok: false; why: string }

const SCHEMAS = ['public', 'dbo']

/** The table that an entry means with `finance.invoices`, `invoices` or `"Größen".KUNNR`. */
export function tableFor<T extends TableName>(written: string, tables: readonly T[], engine: DatabaseEngine): T | null {
  const fold = foldOf(engine)
  const whole = tables.filter((one) => fold(placeOf(one)) === fold(written))
  if (whole.length === 1) return whole[0]!
  const parts = [...written.matchAll(/(?:^|\.)(?:"((?:[^"]|"")+)"|\[([^\]]+)\]|([^".[\]]+))/g)].map(([, quoted, inBrackets, bare]) => quoted?.replaceAll('""', '"') ?? inBrackets ?? bare!)
  const [name, schema] = [parts.at(-1), parts.at(-2)]
  if (name === undefined) return null
  const named = tables.filter((one) => fold(one.name) === fold(name) && (schema === undefined || fold(one.schema) === fold(schema)))
  // without a schema the database takes the usual one
  return named.find((one) => SCHEMAS.includes(one.schema.toLowerCase())) ?? (named.length === 1 ? named[0]! : null)
}

/** SQL Server does not tell capitals and small letters apart in a name; the Runtime writes names of PostgreSQL in quotes, so there they count. */
const foldOf = (engine: DatabaseEngine) => (engine === 'sqlserver' ? (name: string): string => name.toLowerCase() : (name: string): string => name)

/** The tables whose descriptions these entries need. A source that names a column has it at the end of its place. */
export function tablesNeeded(needs: readonly DatabaseNeed[], now: Pick<DatabaseNow, 'engine' | 'tables'>): TableName[] {
  const found = new Map<string, TableName>()
  for (const need of needs.flatMap(({ tables }) => tables)) {
    const at = tableOrColumnAt(need.table, now)
    if (at) found.set(placeOf(at.table), { schema: at.table.schema, name: at.table.name })
  }
  return [...found.values()]
}

function tableOrColumnAt<T extends TableName>(written: string, { tables, engine }: { tables: readonly T[]; engine: DatabaseEngine }): { table: T; column: string | null } | null {
  const table = tableFor(written, tables, engine)
  if (table) return { table, column: null }
  const cut = written.lastIndexOf('.')
  const shorter = cut <= 0 ? null : tableFor(written.slice(0, cut), tables, engine)
  return shorter && { table: shorter, column: written.slice(cut + 1).replace(/^["[]|["\]]$/g, '') }
}

export function databaseEvidence(need: DatabaseNeed, now: DatabaseNow, entry: string, query: QueryAnswer | null = null): EvidenceOrNot {
  const evidence: Evidence = { facts: {}, missing: [], wrong: [] }
  for (const one of need.tables) {
    const found = tableOrColumnAt(one.table, now)
    if (!found) {
      if (!evidence.missing.some(({ place }) => place === one.table)) evidence.missing.push({ place: one.table, what: `the table "${one.table}"`, isWhole: true })
      continue
    }
    const place = placeOf(found.table)
    const table = now.described.get(place)
    if (!found.table.readable || !table) return { ok: false, why: `The account of the connection may not read the table "${place}".` }
    addTable(evidence, found.column === null ? one : { ...one, columns: [...one.columns, { name: found.column }] }, table, now)
  }
  if (query?.kind === 'not_read') return { ok: false, why: query.message }
  if (query?.kind === 'columns' && need.query) addQuery(evidence, need.query.output, query.columns, entry)
  if (query?.kind === 'gone') evidence.missing.push({ place: QUERY, what: `something that the query of "${entry}" reads`, instead: query.message, isWhole: query.isTable })
  return { ok: true, evidence }
}

function addTable({ facts, missing, wrong }: Evidence, need: TableNeed, table: TableDescription, { engine, tables }: DatabaseNow): void {
  const place = placeOf(table)
  const fold = foldOf(engine)
  const columnFor = (name: string) => table.columns.find((one) => one.name === name) ?? table.columns.find((one) => fold(one.name) === fold(name))
  facts[place] ??= {
    what: `the ${table.kind} "${place}"`,
    sort: 'table',
    ...(table.comment === undefined ? {} : { says: { words: kept(table.comment) } }),
    names: Object.fromEntries(table.columns.map((one) => [one.name, sortOfColumn(one)])),
  }
  for (const { name, shape, isRead } of need.columns) {
    const found = columnFor(name)
    const own = `${place}.${name}`
    const what = `the column "${name}" of the ${table.kind} "${place}"`
    if (!found) {
      if (!missing.some((one) => one.place === own)) missing.push({ place: own, what, within: place, isWhole: false })
      continue
    }
    facts[own] = { what, sort: sortOfColumn(found), says: saysOfColumn(found) }
    if (shape && !(isRead ? canBeRead(shape, found) : canHold(shape, found.kind))) wrong.push(neverFits(own, shape, what, found))
  }
  const areThere = (names: readonly string[]) => names.every((name) => columnFor(name))
  if (need.key && areThere(need.key)) {
    const isKey = isUnique(table, need.key.map((name) => columnFor(name)!.name))
    facts[`${place} (${need.key.join(', ')})`] = { what: `${columnsInWords(need.key)} of "${place}"`, sort: 'key', ...(isKey ? { says: { unique: 'yes' } } : {}) }
  }
  const to = need.link && tableFor(need.link.to, tables, engine)
  if (need.link && to && areThere(need.link.columns)) {
    const { columns, toColumns } = need.link
    const isDeclared = table.foreignKeys.some((key) => placeOf(key.to) === placeOf(to) && same(key.columns, columns, fold) && same(key.toColumns, toColumns, fold))
    facts[`${place} (${columns.join(', ')}) = ${placeOf(to)}`] = { what: `${columnsInWords(columns)} of "${place}" and ${columnsInWords(toColumns)} of "${placeOf(to)}"`, sort: 'link', ...(isDeclared ? { says: { reference: 'yes' } } : {}) }
  }
}

/** What a read takes from the answer to its query, and no other column: with `select *`, there can be many that nobody asked for. */
function addQuery({ facts, missing, wrong }: Evidence, output: DataSchema, columns: readonly QueryColumn[], entry: string): void {
  const names = columns.map(({ name }) => name)
  const taken = takenFrom(output)
  facts[QUERY] = { what: `the query of "${entry}"`, sort: 'query', names: Object.fromEntries(columns.map((one) => [one.name, sortOfColumn(one)])) }
  const add = (place: string, what: string, shape: DataSchema, found: QueryColumn | undefined, isNeeded: boolean, others: readonly string[] = []): void => {
    // a field that need not be there, and never was, can be meant so
    if (!found) return void missing.push({ place, what, within: QUERY, isWhole: false, ...(isNeeded ? {} : { isUnproven: true }), ...(others.length > 1 ? { instead: `Several columns could be it now: ${others.map((name) => `"${name}"`).join(', ')}.` } : {}) })
    facts[place] = { what, sort: sortOfColumn(found), says: { type: found.type } }
    if (!canBeRead(shape, found)) wrong.push(neverFits(place, shape, what, found))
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
const NEVER_A_DAY = /^date-time$|^datetimeoffset|with time zone|^list of |\[\]$/

/** Whether a read can make this shape of a column at all. A no is certain: each read that finds a value there fails. */
function canBeRead(shape: DataSchema, { kind, items = 'other', type }: Pick<ColumnDescription, 'kind' | 'items' | 'type'>): boolean {
  if (kind === 'json') return true
  if (shape.type === 'array') {
    // the database says of what a list of lists is in the end
    let item = shape.items
    while (item.type === 'array') item = item.items
    return kind === 'list' && canBeRead(item, { kind: items, type })
  }
  if (shape.type === 'object' || kind === 'list') return false
  if (kind === 'text' || kind === 'other') return shape.type !== 'boolean'
  const form = shape.type === 'string' ? (shape.format ?? 'text') : shape.type
  return (READ_AS[form] ?? []).includes(kind) && !(form === 'date' && kind === 'moment' && NEVER_A_DAY.test(type))
}

/** Whether a column of this kind could hold what an object says about it. A query can turn a time into a day, so only what is far off is a no. */
function canHold(shape: DataSchema, kind: ColumnKind): boolean {
  if (kind === 'other' || kind === 'json' || kind === 'text') return shape.type !== 'array' || kind !== 'text'
  if (kind === 'list') return shape.type === 'array'
  if (shape.type === 'string') return shape.format !== 'decimal' || kind === 'decimal' || kind === 'integer'
  if (shape.type === 'integer') return kind === 'integer' || kind === 'decimal'
  if (shape.type === 'boolean') return kind === 'boolean' || kind === 'integer'
  return false
}

const columnsInWords = (columns: readonly string[]): string => `the ${columns.length === 1 ? 'column' : 'columns'} ${columns.map((name) => `"${name}"`).join(', ')}`
const same = (left: readonly string[], right: readonly string[], fold: (name: string) => string): boolean => left.length === right.length && left.every((name, index) => fold(name) === fold(right[index]!))
