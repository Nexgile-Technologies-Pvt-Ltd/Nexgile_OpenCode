/**
 * What an entry of the company map rests on: the sources that it names, and the other entries that it names, with what these rest on (access.ts).
 *
 * A link between an object of the CRM and one of the ERP needs both, and so does a number over that link. A thing is different: it is the same customer in several
 * systems, and whoever may ask one of them sees the thing with the parts that are theirs.
 */
import type { CompanyMapKey, CompanyMapKind } from '@nexgile/platform-client'
import { fieldOf, namedInNumber, referencesIn, type EntryContent } from '@nexgile/agent-ontology/entry'
import { parseQuery } from '@nexgile/agent-spec/asked'
import { DATABASE } from './access.ts'

/** What one entry needs by itself, and the entries that it names (`kind/id`). */
export interface Node {
  own: readonly string[]
  names: readonly string[]
  /** The columns of an object, as a query writes them. */
  fields?: readonly string[]
  /** What a thing says: in which objects it lies, and which of them counts for a field. */
  thing?: EntryContent
}

export const nameOf = ({ kind, id }: CompanyMapKey): string => `${kind}/${id}`
export const keyOfName = (name: string): CompanyMapKey => ({ kind: name.slice(0, name.indexOf('/')) as CompanyMapKind, id: name.slice(name.indexOf('/') + 1) })

export const isGroup = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const text = (value: unknown): string | undefined => (typeof value === 'string' && value !== '' ? value : undefined)
/** A key as an entry can name it. It never has the sign that parts two of them in a condition. */
const keyIn = (value: unknown): string | undefined => text(value)?.toWellFormed().replaceAll('\0', '').replaceAll('|', ' ').slice(0, 300)

const sourcesIn = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value : [value]).filter(isGroup)
/** The databases that `source` of an entry names, or of a part of it. */
const databasesIn = (value: unknown): string[] => sourcesIn(value).flatMap(({ kind, ref }) => (kind === 'database' ? (keyIn(ref) ?? []) : []))

/** The sources that a group of an entry names by itself: where it was found, and what is asked for it. A source alone is named by its key (`source: crm`). */
export const keysIn = (group: Record<string, unknown>): string[] => [...new Set([
  ...(typeof group.source === 'string' ? [keyIn(group.source)] : databasesIn(group.source)),
  keyIn(group.connection),
  ...(isGroup(group.questions) ? [keyIn(group.questions.connection)] : []),
].filter((key) => key !== undefined))]

/** The parts of a thing. A part is called like the source that it is in, or says which one that is. */
export interface Part {
  name: string
  source: string
  object: string
  /** By its name for the thing, what the object calls a field that is called otherwise there. */
  fields: Readonly<Record<string, string>>
}
export const partsIn = ({ in: parts }: Record<string, unknown>): Part[] =>
  (isGroup(parts) ? Object.entries(parts) : []).flatMap(([name, part]) => (isGroup(part) ? [{ name, source: keyIn(part.source) ?? keyIn(name) ?? '', object: text(part.object) ?? '', fields: isGroup(part.fields) ? Object.fromEntries(Object.entries(part.fields).flatMap(([name, own]) => { const field = text(own); return field === undefined ? [] : [[name, field]] })) : {} }] : []))

/** The columns of an object, as a query writes them. */
export const columnsIn = (content: EntryContent): string[] => (isGroup(content.fields) ? Object.keys(content.fields).map((name) => name.toLowerCase()) : [])

/** The tables of a query, and every other name in it, which is a column of them or a number. A query that nobody can read names nothing. */
function wordsOfQuery(query: string): { tables: string[]; words: string[] } {
  const read = parseQuery(query)
  if (!read.ok) return { tables: [], words: [] }
  const { from, joins, items, where, groupBy, having, orderBy } = read.query
  const tables = [from, ...joins].flatMap((table) => (table ? [table.name.toLowerCase()] : []))
  const found = new Set<string>()
  const walk = (value: unknown, given: ReadonlySet<string>): void => {
    if (Array.isArray(value)) for (const one of value) walk(one, given)
    else if (isGroup(value)) {
      if (value.kind === 'name' && typeof value.name === 'string') {
        if (value.table !== null || !given.has(value.name.toLowerCase())) found.add(value.name.toLowerCase())
      } else for (const one of Object.values(value)) walk(one, given)
    }
  }
  walk([items, where, joins], new Set())
  // behind these words a name can be one that the query gives itself
  walk([groupBy, having, orderBy], new Set(items.flatMap(({ as }) => as?.toLowerCase() ?? [])))
  return { tables, words: [...found] }
}

/** Every entry that is there, by its name, for what `namesIn` has to know of an object. */
export const asNodes = (entries: ReadonlyArray<{ kind: CompanyMapKind; content: EntryContent }>): Map<string, Node> =>
  new Map(entries.map(({ kind, content }) => [nameOf({ kind, id: content.id }), { own: ownNeeds(kind, content), names: [], ...(kind === 'object' && { fields: columnsIn(content) }), ...(kind === 'thing' && { thing: content }) }]))

/**
 * The entries that this one names, such as the two objects of a link. Each once, and only those that an entry could have as its id. A word in the query of an example is a column or a number:
 * of the tables in `known` the columns are no numbers. A table in the formula of a number is a thing, or an object when `known` has no such thing; without `known` it is named as both.
 */
export function namesIn(kind: CompanyMapKind, content: EntryContent, known?: ReadonlyMap<string, Node>): CompanyMapKey[] {
  const found = new Map<string, CompanyMapKey>()
  const add = (to: CompanyMapKind, id: unknown) => {
    if (typeof id === 'string' && id !== '' && id.length <= 64) found.set(`${to}/${id}`, { kind: to, id })
  }
  if (kind === 'example') {
    // it has each of them under its name with _ in the place of -
    const { tables, words } = wordsOfQuery(typeof content.query === 'string' ? content.query : '')
    const objects = tables.map((name) => name.replaceAll('_', '-'))
    for (const id of objects) add('object', id)
    const columns = new Set(objects.flatMap((id) => known?.get(`object/${id}`)?.fields ?? []))
    for (const name of words) if (!columns.has(name)) add('number', name.replaceAll('_', '-'))
    return [...found.values()]
  }
  for (const [field, to] of referencesIn(kind, content)) add(to as CompanyMapKind, fieldOf(content, field))
  const inNumber = kind === 'number' ? namedInNumber(content) : null
  for (const { id } of inNumber?.tables ?? []) {
    if (!known || known.has(`thing/${id}`)) add('thing', id)
    if (!known?.has(`thing/${id}`)) add('object', id)
  }
  for (const id of inNumber?.numbers ?? []) add('number', id)
  return [...found.values()]
}

/** What a number over a thing asks of things: a field of one of them, or how many there are (`field` null), which the part says that leads. */
export function asksOfNumber(content: EntryContent): Array<{ id: string; field: string | null }> {
  const named = namedInNumber(content)
  const id = text(content.thing)
  return named === null || id === undefined ? [] : [...(named.isCounting ? [{ id, field: null }] : []), ...named.fields.map((field) => ({ id, field })), ...named.tables]
}
/** The objects in which this is, by what the map says. Where it does not say which part counts for a field, it is each of those that can have it, and so is one that `known` does not have. */
export function objectsFor({ id, field }: { id: string; field: string | null }, known: ReadonlyMap<string, Node>): string[] {
  const thing = known.get(`thing/${id}`)?.thing
  if (!thing) return []
  const parts = partsIn(thing)
  const leading = text(thing.leading) ?? (parts.length === 1 ? parts[0]!.name : undefined)
  const said = (field !== null && isGroup(thing.leads) ? text(thing.leads[field]) : undefined) ?? leading
  const has = field === null ? parts : parts.filter(({ object, fields }) => {
    const own = Object.hasOwn(fields, field) ? fields[field]! : field
    // under its own name a field is not there any more that the thing calls by another one
    if (!Object.hasOwn(fields, field) && Object.values(fields).includes(own)) return false
    const columns = known.get(`object/${object}`)?.fields
    return columns === undefined || columns.includes(own.toLowerCase())
  })
  const counts = has.filter(({ name }) => name === said)
  return [...new Set((counts.length > 0 ? counts : has).map(({ object }) => object).filter((object) => object !== ''))]
}

/**
 * The objects in which a number over a thing adds up and looks. A thing is no condition of what names it, because whoever sees one of its parts sees it; the turnover of a customer is in the
 * ERP all the same, and is nothing for somebody who may only ask the CRM.
 */
export const tablesOfNumber = (content: EntryContent, known: ReadonlyMap<string, Node>): CompanyMapKey[] =>
  [...new Set(asksOfNumber(content).flatMap((ask) => objectsFor(ask, known)))].map((id) => ({ kind: 'object', id }))
/** The objects that `tablesOfNumber` has to know: those of the things in `known` that the number names. */
export const partsOfNumber = (content: EntryContent, known: ReadonlyMap<string, Node>): string[] =>
  [...new Set(asksOfNumber(content).flatMap(({ id }) => { const thing = known.get(`thing/${id}`)?.thing; return thing ? partsIn(thing).map(({ object }) => `object/${object}`) : [] }))]

/** With more parts that need several sources each than this gives, whoever sees the thing has to be allowed to ask all of them. */
const MOST_CONDITIONS = 64
/** What an entry needs by itself. A thing is there for whoever sees one of its parts: each condition has a source of every part, so that they hold together exactly then. */
export function ownNeeds(kind: CompanyMapKind, content: EntryContent, objects: ReadonlyMap<string, Node> = new Map()): string[] {
  const own = new Set(keysIn(content))
  if (kind !== 'thing') return [...own].sort()
  const parts = partsIn(content).map((part) => keysOfPart(part, objects))
  // found in several sources at once, a thing says so in its parts: the sources of the whole are where they are
  for (const key of parts.flat()) own.delete(key)
  const isMany = parts.reduce((n, keys) => n * keys.length, 1) > MOST_CONDITIONS
  const any = isMany ? parts.flat().map((key) => [key]) : parts.reduce<string[][]>((conditions, keys) => conditions.flatMap((one) => keys.map((key) => [...one, key])), [[]])
  return [...new Set([...own, ...any.filter((keys) => keys.length > 0).map((keys) => [...new Set(keys)].sort().join('|'))])].sort()
}

/** The sources that somebody has to be allowed to ask for one part of a thing: the one that it says, and those of the object that it names. */
export const keysOfPart = ({ source, object }: Part, objects: ReadonlyMap<string, Node>): string[] => [...new Set([source, ...(objects.get(`object/${object}`)?.own ?? [])])]

/** What `start` needs with everything that it names, however far that goes. A circle ends where it began. A thing stands for itself: its parts are no condition of it. */
export async function closureOf(start: Node & { name: string }, read: (names: readonly string[]) => Promise<ReadonlyMap<string, Node>>): Promise<string[]> {
  const needs = new Set(start.own)
  const seen = new Set([start.name])
  let next = start.name.startsWith('thing/') ? [] : start.names.filter((name) => !seen.has(name))
  while (next.length > 0) {
    for (const name of next) seen.add(name)
    const found = await read(next)
    const more = new Set<string>()
    for (const [name, node] of found) {
      for (const key of node.own) needs.add(key)
      if (!name.startsWith('thing/')) for (const other of node.names) if (!seen.has(other)) more.add(other)
    }
    next = [...more]
  }
  return [...needs].sort()
}

/** `database crm`: every source of an entry as the list shows it. Who said it is a person, and no source that somebody looks for in a list. */
export function sourceNames(kind: CompanyMapKind, content: EntryContent, objects: ReadonlyMap<string, Node> = new Map()): string[] {
  const clip = (value: string) => [...value.toWellFormed().replaceAll('\0', '')].slice(0, 1_100).join('')
  const said = sourcesIn(content.source).flatMap(({ kind: from, ref }) => (from === 'person' || text(from) === undefined || text(ref) === undefined ? [] : [clip(`${String(from)} ${String(ref)}`)]))
  const asked = [...keysIn(content), ...(kind === 'thing' ? partsIn(content).flatMap((part) => keysOfPart(part, objects)) : kind === 'match' ? namesIn(kind, content).flatMap((one) => objects.get(nameOf(one))?.own ?? []) : [])].map((key) => `${DATABASE}${key}`)
  return [...new Set([...said, ...asked])].slice(0, 20)
}
