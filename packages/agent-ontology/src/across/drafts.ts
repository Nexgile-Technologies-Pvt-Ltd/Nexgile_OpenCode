/**
 * Proposals as drafts of the company map: the tables that are not in it yet, the things that several systems know, and the links from one system to the other.
 *
 * A draft is a question to the person who is responsible. So beside each one stands what programs counted, what speaks against it, and what a model said. Nothing in here approves
 * anything, and nothing that a row holds gets in. What the map knows of these tables already is used and not drafted again.
 */
import { commonNames, type LINK_MANY, PACKAGE_LIMITS, type MapThing, type Source as FoundIn } from '@nexgile/agent-spec/schema'
import { canonicalText } from '../entry/canonical.ts'
import type { BusinessMap, EntryContent, MapEntry } from '../entry/entry.ts'
import { freeId, idFrom, sharedIds, takenIds } from '../entry/map.ts'
import { originOf, type Find } from '../entry/merge.ts'
import type { Evidence, OpenPoint, Risk } from '../entry/open.ts'
import type { EntryKind } from '../kinds.ts'
import { columnsPlace, isUnique, placeOf, type TableDescription } from '../from-sql/describe.ts'
import { Names, titleFrom } from '../from-sql/names.ts'
import { declaredKey, fieldForColumn, objectDraft, type FoundKey } from '../from-sql/objects.ts'
import { WITH_A_WARNING, type Against, type MetKeys } from './judge.ts'
import type { LinkEnd, LinkProposal } from './links-across.ts'
import type { Names as Sides, Part, Proposals, SameField, ThingProposal } from './propose.ts'
import { readingOf, type SideRule } from './rule.ts'
import type { SideCount } from './meet.ts'
import { sayAgainst, sayField, sayLink, sayThing } from './say-proposal.ts'
import { aboutOf, fieldOf, nameOfThing } from './words.ts'

/** A source of the proposals, as the map knows it. */
export interface DraftedSource {
  /** As in the proposals: "CRM". */
  name: string
  /** What the map calls it: the key of its connection, `crm`. */
  connection: string
  tables: readonly TableDescription[]
  /** Agents may be allowed to ask its tables. Then the draft of an object holds the questions that a person has to answer for it. */
  asks?: boolean
}
/** A proposal that became no draft, or not with each of its tables. */
export interface NotDrafted {
  /**
   * `known`: a thing of the map has all of it. `taken_out`: a person took the table or the thing out of the map. `no_field`: the object of the map has no field for a column of the key.
   * `other_rule`: the thing of the map has another key or another rule, so nobody tried whether the two meet. `two_things`: the tables belong to two things of the map.
   */
  why: 'known' | 'taken_out' | 'no_field' | 'other_rule' | 'two_things'
  /** `accounts of CRM` */
  tables: string[]
  /** The things of the map that it is about, by their ids. */
  things?: string[]
}
export type AcrossFind = Find & { kind: 'object' | 'thing' | 'link' }
export interface AcrossDrafts { finds: AcrossFind[]; not: NotDrafted[] }

interface Object { content: EntryContent; table: TableDescription; connection: string }
interface Placed { part: Part; object: Object; /** The names of the fields of its key, and its rule as a file says it. */ key: string | string[]; reading: ReturnType<typeof readingOf>['reading'] }
/** A thing that links can lead to. `isAlone`: one table is all of it, so a link can go by another field of it than its key, and the thing calls that field as the table does. */
interface Goal { id: string; title: string; key: string; isAlone?: { fields: readonly string[] } }

/** What is left of the proposals without some sources: a person may not ask them any more. A thing goes with its leading part, because its keys were tried against those of that one. */
export function withoutSources<T extends Pick<Proposals, 'things' | 'links'>>(proposals: T, gone: ReadonlySet<string>): T {
  const there = ({ source }: { source: string }) => !gone.has(source)
  return {
    ...proposals,
    things: proposals.things.flatMap((thing) => {
      const parts = thing.parts.filter(there)
      if (parts.length < 2 || parts[0] !== thing.parts[0]) return []
      return [{ ...thing, parts, beside: thing.beside.filter(there), fields: thing.fields.flatMap((field) => { const columns = field.columns.filter(there); return columns.length < 2 ? [] : [{ ...field, columns }] }) }]
    }),
    links: proposals.links.filter(({ from, to }) => there(from) && there(to)),
  }
}

/** Behind the name of a thing whose own name a table has already. */
const AS_ONE = '-as-one'

/** `known`: every link that was found, also those whose tables come later. They say by which number a table is known. */
export function draftsAcross(proposals: Pick<Proposals, 'things' | 'links' | 'model'> & { known?: readonly LinkProposal[] }, { sources, map, at, language = 'en' }: { sources: readonly DraftedSource[]; map: BusinessMap; at: string; language?: string }): AcrossDrafts {
  const byName = new Map(sources.map((source) => [source.name, source]))
  const finds: Record<AcrossFind['kind'], AcrossFind[]> = { object: [], thing: [], link: [] }
  const not: NotDrafted[] = []
  const wishes = new Map<EntryKind, Set<string>>()
  /** An id that neither the map nor this list has. `others`: what it is called when the first one is taken. */
  const wish = (kind: EntryKind, first: string, ...others: [string, ...string[]]): string => {
    const taken = wishes.get(kind) ?? takenIds(map, kind)
    const id = [first, ...others].find((one) => !taken.has(one)) ?? freeId(others.at(-1)!, taken)
    for (const one of sharedIds(kind)) wishes.set(one, taken)
    taken.add(id)
    return id
  }
  /** A thing is often called as the table that leads in it, "account", and that one has the id already: then it is `account-as-one`. */
  const wishForThing = (name: string, connection: string): string => wish('thing', idFrom(name, 'thing'), idFrom(`${name}${AS_ONE}`, 'thing'), idFrom(`${connection} ${name}`, 'thing'))
  const used = columnsUsed(proposals)
  const objects = objectsOf(map, sources)
  const names = new Map<string, Names>()
  const model = proposals.model?.model ?? null

  /** The object of a table: the one of the map, or a new draft. Null when a person took it out. */
  const objectAt = (source: string, table: TableDescription, key?: readonly string[]): Object | null => {
    const from = byName.get(source)
    if (!from) return null
    const place = placeIn(from.connection, placeOf(table))
    const known = objects.get(place)
    if (known !== undefined) return known
    if (!names.has(source)) names.set(source, new Names(from.tables.filter(({ readable }) => readable)))
    const declared = declaredKey(table)
    const found: FoundKey | null = declared ? { columns: declared, by: 'key' } : key ? { columns: [...key], by: 'match', rows: table.rows.count ?? 0 } : null
    const find = objectDraft({ name: from.connection }, names.get(source)!, table, { key: found, linked: used.get(placeIn(source, placeOf(table))) ?? new Set(), at, ...(from.asks ? { ask: from.connection, rowsAtSource: true } : {}) })
    const id = wish('object', find.content.id!, idFrom(`${from.connection} ${find.content.id}`, 'object'))
    const content = { ...find.content, id }
    finds.object.push({ ...find, kind: 'object', content })
    const object: Object = { content, table, connection: from.connection }
    objects.set(place, object)
    return object
  }
  const placed = (part: Part): Placed | NotDrafted['why'] => {
    const object = objectAt(part.source, part.table, part.key)
    if (!object) return 'taken_out'
    const fields = part.key.map((column) => fieldForColumn(object.content, column))
    return fields.includes(null) ? 'no_field' : { part, object, ...asInFile(part.rule, fields as string[]) }
  }

  const goals = new Map<string, Goal | NotDrafted['why']>()
  const goalAt = ({ source, table }: Pick<Part, 'source' | 'table'>): string => `${source}\0${placeOf(table)}`
  for (const proposal of proposals.things) {
    const parts: Placed[] = []
    for (const part of proposal.parts) {
      const one = placed(part)
      if (typeof one === 'string') not.push({ why: one, tables: [nameOf(part)] }); else parts.push(one)
    }
    if (parts.length < 2) continue
    const goal = thingOf(proposal, parts)
    for (const one of parts) goals.set(goalAt(one.part), typeof goal === 'string' ? goal : { ...goal, key: keyText(one) })
  }

  /** The draft of a thing, and what links call it. */
  function thingOf(proposal: ThingProposal, parts: readonly Placed[]): Goal | NotDrafted['why'] {
    const [lead] = parts as readonly [Placed]
    const source = parts.map(({ part, object }, index): FoundIn => foundIn(object.connection, placeOf(part.table), at, index === 0 ? undefined : shareOf(part)))
    const before = entryFrom(map, 'thing', source[0]!)
    if (before === 'taken_out' || (!before && wasTakenOut(map, parts.map(({ object }) => object.content.id)))) { not.push({ why: 'taken_out', tables: parts.map(({ part }) => nameOf(part)) }); return 'taken_out' }
    const holders = before ? [before] : map.entries.filter((entry) => entry.kind === 'thing' && parts.some(({ object }) => Object.values(partsIn(entry.content)).some((part) => part.object === object.content.id)))
    if (!before && holders.length > 0) return joined(holders, proposal, parts, source)
    const title = foundBefore(before) ?? proposal.title ?? firstLarge(proposal.name)
    const id = before?.content.id ?? wishForThing(proposal.name, lead.object.connection)
    const fields = fieldNames(proposal, parts)
    finds.thing.push({
      kind: 'thing',
      content: { id, title, in: Object.fromEntries(parts.map((one) => [one.object.connection, partOf(one, fields)])), leading: lead.object.connection, source },
      open: [...pointsOf(proposal, parts.slice(1).map((one) => ({ one, other: lead, by: one })), fields, model, lead), ...closedInOne(proposal, parts)],
    })
    return { id, title, key: keyText(lead) }
  }

  /** A person wrote this thing. The tables that it does not have yet are proposed beside it, when its rule is the one by which they were tried. */
  function joined(holders: readonly MapEntry[], proposal: ThingProposal, parts: readonly Placed[], source: readonly FoundIn[]): Goal | NotDrafted['why'] {
    const tables = parts.map(({ part }) => nameOf(part))
    const [{ content }] = holders as readonly [MapEntry]
    if (holders.length > 1) { not.push({ why: 'two_things', tables, things: holders.map((one) => one.content.id) }); return 'two_things' }
    const there = partsIn(content)
    const inIt = ({ object }: Placed) => Object.values(there).find((part) => part.object === object.content.id)
    const [known, more] = [parts.filter((one) => inIt(one) !== undefined), parts.filter((one) => inIt(one) === undefined)]
    const goal: Goal = { id: content.id, title: content.title, key: keyText(known[0]!) }
    if (!known.every((one) => keyText(one) === keyTextOf(inIt(one)!))) { not.push({ why: 'other_rule', tables, things: [content.id] }); return 'other_rule' }
    if (more.length === 0) { not.push({ why: 'known', tables, things: [content.id] }); return goal }
    const called = commonNames(inIt(known[0]!)!)
    const fields = fieldNames(proposal, parts, (own) => called(own), known[0]!)
    const added: Record<string, MapThing['in'][string]> = {}
    for (const one of more) {
      const name = freeId(one.object.connection, new Set([...Object.keys(there), ...Object.keys(added)]))
      added[name] = { ...(name === one.object.connection ? {} : { source: one.object.connection }), ...partOf(one, fields) }
    }
    const { state: _state, approved: _approved, version: _version, ...rest } = content as EntryContent & { version?: unknown }
    const own = Array.isArray(content.source) ? content.source : content.source ? [content.source] : []
    const find: AcrossFind = {
      kind: 'thing', content: { ...rest, in: { ...there, ...added }, source: [...own, ...source.filter((_, index) => more.includes(parts[index]!))].slice(0, PACKAGE_LIMITS.sources) },
      open: [...pointsOf(proposal, more.map((one) => (one.part.judged ? { one, other: parts[0]!, by: one } : { one, other: known[0]!, by: known[0]! })), fields, model), ...closedInOne(proposal, parts)],
    }
    // the map knows an entry by the place from which it came: without the same one this would be a second thing beside it
    if (originOf('thing', find.content) !== (holders[0]!.origin ?? originOf('thing', content))) { not.push({ why: 'other_rule', tables, things: [content.id] }); return goal }
    finds.thing.push(find)
    return goal
  }

  /** A table of one system to which others lead is a thing too: only the rule of a thing says how the key of another system becomes this one. */
  function aloneIn({ source, table, columns, rule }: LinkEnd): Goal | NotDrafted['why'] {
    const one = placed({ source, table, key: columns, rule })
    if (typeof one === 'string') { not.push({ why: one, tables: [nameOf({ source, table })] }); return one }
    const { object } = one
    const key = keyText(one)
    const found = foundIn(object.connection, placeOf(table), at)
    const before = entryFrom(map, 'thing', found)
    if (before === 'taken_out') { not.push({ why: 'taken_out', tables: [nameOf({ source, table })] }); return 'taken_out' }
    const holder = before ?? map.entries.find((entry) => entry.kind === 'thing' && Object.values(partsIn(entry.content)).some((part) => part.object === object.content.id))
    if (holder) {
      const own = Object.values(partsIn(holder.content)).find((part) => part.object === object.content.id) ?? { key: '' }
      const is = { id: holder.content.id, title: holder.content.title, key: keyTextOf(own) }
      if (Object.keys(partsIn(holder.content)).length === 1) return { ...is, isAlone: { fields: [own.key].flat() } }
      if (is.key !== key) not.push({ why: 'other_rule', tables: [nameOf({ source, table })], things: [holder.content.id] })
      return is.key === key ? is : 'other_rule'
    }
    const name = nameOfThing(aboutOf(table.name, table.comment)) ?? object.content.title
    const id = wishForThing(name, object.connection)
    // the words of the program are English, and a model has said already what one row of this table is in the language of the map
    const title = language.startsWith('en') || !isByModel(object.content) ? firstLarge(name) : object.content.title
    finds.thing.push({
      kind: 'thing', content: { id, title, in: { [object.connection]: partOf(one) }, source: found },
      open: [{ kind: 'guess', code: 'thing_of_one', field: 'in', risk: 'low', text: `Is "${title}" a thing that other systems name too?`, reason: `Only ${nameOf({ source, table })} has a table of them, and columns of other systems lead to it.` }],
    })
    return { id, title, key, isAlone: { fields: [one.key].flat() } }
  }

  for (const link of proposals.links) {
    const from = objectAt(link.from.source, link.from.table)
    const fields = from && link.from.columns.map((column) => fieldForColumn(from.content, column))
    if (!from || !fields || fields.includes(null)) { not.push({ why: from ? 'no_field' : 'taken_out', tables: [nameOf(link.from)] }); continue }
    const place = goalAt(link.to)
    // of the numbers by which others know a table, the key of the table is that of the thing
    const ownKey = (proposals.known ?? proposals.links).find(({ to }) => goalAt(to) === place && to.columns.join() === to.table.primaryKey?.join())
    const goal = goals.get(place) ?? aloneIn((ownKey ?? link).to)
    goals.set(place, goal)
    if (typeof goal === 'string') continue
    // A meter has a number, and the place where it hangs has another one. A contract that names the place finds no meter by the key of the thing, so the link says by which field it goes
    const target = placed({ ...link.to, key: link.to.columns })
    const isByKey = typeof target !== 'string' && keyText(target) === goal.key
    const another = typeof target !== 'string' && !isByKey && goal.isAlone && goal.isAlone.fields.join() !== [target.key].flat().join() ? target : null
    if (!isByKey && !another) { not.push({ why: typeof target === 'string' ? target : 'other_rule', tables: [nameOf(link.to)], things: [goal.id] }); continue }
    const { key, reading } = asInFile(link.from.rule, fields as string[])
    const source = [foundIn(from.connection, columnsPlace({ ...link.from.table, columns: link.from.columns }), at, link.share), foundIn(byName.get(link.to.source)!.connection, columnsPlace({ ...link.to.table, columns: link.to.columns }), at)]
    const before = entryFrom(map, 'link', source[0]!)
    const to = goal.id.endsWith(AS_ONE) ? goal.id.slice(0, -AS_ONE.length) : goal.id
    const id = (before !== 'taken_out' && before?.content.id) || wish('link', idFrom(`${from.content.id} ${to}`, 'link'), idFrom(`${from.content.id} ${link.from.columns.join(' ')} ${to}`, 'link'))
    const title = upTo(`${from.content.title} → ${goal.title}`, PACKAGE_LIMITS.title)
    finds.link.push({
      kind: 'link',
      content: {
        id, title: foundBefore(before === 'taken_out' ? undefined : before) ?? title,
        from: { object: from.content.id, fields: typeof key === 'string' ? [key] : key, ...(Object.keys(reading).length > 0 ? { key_rule: reading } : {}) },
        to: { thing: goal.id, ...(another && { fields: [another.key].flat(), ...(Object.keys(another.reading).length > 0 && { key_rule: another.reading }) }) }, many: manyOf(link, another !== null), source,
      },
      open: pointsOfLink(link, goal, model, another !== null),
    })
  }
  return { finds: [...finds.object, ...finds.thing, ...finds.link], not }
}

const nameOf = ({ source, table }: Pick<Part, 'source' | 'table'>): string => `${table.name} of ${source}`
const placeIn = (connection: string, table: string): string => JSON.stringify([connection, table])
const upTo = (text: string, max: number): string => ([...text].length <= max ? text : `${[...text].slice(0, max - 1).join('')}…`)
const isByModel = ({ source }: EntryContent): boolean => [source].flat().some((one) => (one as FoundIn | undefined)?.found_by?.method === 'model')
const firstLarge = (text: string): string => titleFrom(text.split(' '), text)
const listed = (texts: readonly string[], most = 6): string => (texts.length <= most ? new Intl.ListFormat('en').format(texts) : `${texts.slice(0, most).join(', ')} and ${texts.length - most} more`)

/** The rule without what an empty list says. */
function asInFile(rule: SideRule, fields: readonly string[]): { key: string | string[]; reading: ReturnType<typeof readingOf>['reading'] } {
  const { key, reading } = readingOf(rule, fields)
  return { key, reading: Object.fromEntries(Object.entries(reading).filter(([, value]) => value !== undefined)) }
}
const keyTextOf = (part: Record<string, unknown>): string => {
  const { object: _object, source: _source, fields: _fields, ...rule } = part
  return canonicalText(rule)
}
const keyText = ({ key, reading }: Pick<Placed, 'key' | 'reading'>): string => keyTextOf({ key, ...reading })

/** How many of a hundred keys have a partner. */
const shareOf = ({ judged }: Part): number | undefined => judged?.reasons.flatMap((reason) => (reason.sign === 'keys' ? [reason.share] : []))[0]
const foundIn = (ref: string, place: string, at: string, share?: number): FoundIn => ({ kind: 'database', ref, place: upTo(place, PACKAGE_LIMITS.value), read_at: at, found_by: { method: 'match', ...(share === undefined ? {} : { share: Math.floor(100 * share) }) } })

/** Of a thing one row counts for each key. By another field a row can find several. */
function manyOf({ from, meeting }: LinkProposal, isByAnother: boolean): (typeof LINK_MANY)[number] {
  const findsSeveral = isByAnother && meeting.proof.other.several > 0
  return isUnique(from.table, from.columns) ? (findsSeveral ? 'to' : 'none') : findsSeveral ? 'both' : 'from'
}

/** Columns that a thing or a link uses, for each table: they stay among the fields of a very wide one. */
function columnsUsed({ things, links }: Pick<Proposals, 'things' | 'links'>): { get(place: string): Set<string> | undefined } {
  const used = new Map<string, Set<string>>()
  const add = (source: string, table: TableDescription, columns: readonly string[]) => { const key = placeIn(source, placeOf(table)); used.set(key, new Set([...(used.get(key) ?? []), ...columns])) }
  for (const { parts, fields } of things) for (const { source, table, key } of parts) add(source, table, [...key, ...fields.flatMap(({ columns }) => columns.flatMap((one) => (one.source === source ? [one.column] : [])))])
  for (const { from, to } of links) for (const { source, table, columns } of [from, to]) add(source, table, columns)
  return used
}

/** The tables of the map, by connection and place. Null: a person took the object of this table out. */
function objectsOf(map: BusinessMap, sources: readonly DraftedSource[]): Map<string, Object | null> {
  const found = new Map<string, Object | null>()
  const bySource = new Map(sources.map((source) => [source.connection, source]))
  for (const { kind, origin } of map.removed) {
    if (kind !== 'object' || origin === undefined) continue
    const [, , ref, place] = readOrigin(origin)
    if (ref !== undefined && place !== undefined) found.set(placeIn(ref, place), null)
  }
  for (const { kind, content } of map.entries) {
    if (kind !== 'object') continue
    for (const one of Array.isArray(content.source) ? content.source : [content.source]) {
      const source = one?.kind === 'database' ? bySource.get(one.ref) : undefined
      const written = typeof content.table === 'string' ? content.table : one?.place
      if (!source || written === undefined) continue
      const table = source.tables.find((other) => placeOf(other) === written) ?? onlyOne(source.tables.filter(({ name }) => name === written))
      const key = table && placeIn(source.connection, placeOf(table))
      if (table && key && !found.get(key)) found.set(key, { content, table, connection: source.connection })
    }
  }
  return found
}
const onlyOne = <T>(list: readonly T[]): T | undefined => (list.length === 1 ? list[0] : undefined)
/** `["object","database","crm","public.accounts",""]`, with the wish behind it when two things stand at one place. */
function readOrigin(origin: string): (string | undefined)[] {
  try { return JSON.parse(origin.slice(0, origin.lastIndexOf(']') + 1)) as string[] } catch { return [] }
}

/** What the map has from this place: an entry, one that a person took out, or nothing. */
function entryFrom(map: BusinessMap, kind: EntryKind, source: FoundIn): MapEntry | 'taken_out' | undefined {
  const origin = originOf(kind, { source })
  return map.entries.find((entry) => entry.kind === kind && (entry.origin ?? originOf(kind, entry.content)) === origin) ?? (map.removed.some((entry) => entry.kind === kind && entry.origin === origin) ? 'taken_out' : undefined)
}
/** A person took out a thing that had all of these objects, whichever of them led it. */
const wasTakenOut = (map: BusinessMap, objects: readonly string[]): boolean => map.removed.some(({ kind, lastFound }) => {
  const had = kind === 'thing' ? Object.values(partsIn((readFound(lastFound) ?? {}) as EntryContent)).map(({ object }) => object) : []
  return had.length > 0 && objects.every((id) => had.includes(id))
})
const readFound = (text: string | undefined): Record<string, unknown> | null => { try { return text === undefined ? null : JSON.parse(text) as Record<string, unknown> } catch { return null } }
/** The title that was found last time. A model calls a thing "Customers" on one day and "Customer" on the next one, and nobody shall decide about that again. */
function foundBefore(before: MapEntry | undefined): string | undefined {
  const title = readFound(before?.lastFound)?.title
  return typeof title === 'string' ? title : undefined
}
const partsIn = ({ in: parts }: EntryContent): MapThing['in'] => (typeof parts === 'object' && parts !== null ? (parts as MapThing['in']) : {})

/** How the thing calls its fields: `name`, whatever the column of a part is called. `own`: for each source the fields that have another name there. */
interface FieldNames { called: ReadonlyMap<SameField, string>; own: ReadonlyMap<string, ReadonlyMap<string, string>> }
function fieldNames({ fields }: ThingProposal, parts: readonly Placed[], called?: (own: string) => string | undefined, base: Placed = parts[0]!): FieldNames {
  const [names, all] = [new Map(parts.map(({ part }) => [part.source, new Map<string, string>()])), new Map<SameField, string>()]
  const keys = new Map(parts.map(({ part, key }) => [part.source, new Set(typeof key === 'string' ? [key] : key)]))
  const ownOf = ({ part, object }: Placed, { columns }: SameField): string | null => { const column = columns.find(({ source }) => source === part.source)?.column; return column === undefined ? null : fieldForColumn(object.content, column) }
  const has = ({ object }: Placed, field: string): boolean => Object.hasOwn((object.content.fields ?? {}) as object, field)
  const taken = new Set<string>()
  for (const field of fields) {
    const own = parts.flatMap((one) => { const name = ownOf(one, field); return name === null || keys.get(one.part.source)!.has(name) ? [] : [{ one, name }] })
    const lead = own.find(({ one }) => one === base)
    if (own.length < 2 || !lead) continue
    // the plain word for it when a part uses it, then the word of the leading part, and never one that a part has for something else
    const plain = fieldOf(field.name) === null ? null : field.name.replaceAll(' ', '_')
    const isFree = (name: string) => !taken.has(name) && own.every(({ one, name: real }) => real === name || !has(one, name))
    const isSaid = own.some(({ name: real }) => real === plain)
    const name = called ? called(lead.name) : [...(isSaid ? [plain] : []), ...(isReadable(lead.name) ? [lead.name] : []), plain].find((word) => word !== null && isFree(word))
    if (name === undefined || name === null || taken.has(name)) continue
    taken.add(name)
    all.set(field, name)
    for (const { one, name: real } of own) if (real !== name) names.get(one.part.source)!.set(name, real)
  }
  return { called: all, own: names }
}
/** `NAME1` and `ORT01` are names that only their own system understands. */
const isReadable = (name: string): boolean => /^[a-z][a-z_]*$/.test(name)

function partOf({ part, object, key, reading }: Placed, names: FieldNames = { called: new Map(), own: new Map() }): MapThing['in'][string] {
  const fields = Object.fromEntries(names.own.get(part.source) ?? [])
  return { object: object.content.id, key, ...reading, ...(Object.keys(fields).length > 0 ? { fields } : {}) } as MapThing['in'][string]
}

const riskOf = (sure: number): Risk => (sure <= WITH_A_WARNING ? 'high' : sure < 0.9 ? 'middle' : 'low')
const sureText = (sure: number): string => `How sure: ${sure.toFixed(2)}.`
const byModel = (why: string | undefined, model: string | null): string[] => (why === undefined ? [] : [`The model ${model ?? ''} writes: ${why}`.replace('  ', ' ')])

/** A part that the person decides about, the one beside which it was put, and which of the two holds what was counted. */
interface Beside { one: Placed; other: Placed; by: Placed }
/** What the person who decides about a thing has to know and to say. `lead`: the part that leads, when that is a question too. */
function pointsOf(proposal: ThingProposal, pairs: readonly Beside[], { called }: FieldNames, model: string | null, lead?: Placed): OpenPoint[] {
  const said = sayThing(proposal)
  const open: OpenPoint[] = []
  for (const { one, other, by } of pairs) {
    const [own, sure, field] = [said.parts[proposal.parts.indexOf(by.part)]!, by.part.judged?.sure ?? 0, `in.${one.object.connection}`]
    open.push({
      kind: 'guess', code: 'same_thing', field, risk: riskOf(sure), text: `Are the rows of ${nameOf(one.part)} the same things as those of ${nameOf(other.part)}?`, reason: [...own.reasons, sureText(sure), ...byModel(own.model, model)].join(' '),
      evidence: evidenceOf(sure, by.part.met, { isTurned: by !== one }),
    })
    open.push(...doubtsOf(by.part.judged?.against ?? [], sure, by.part.sides!, field))
  }
  if (lead) open.push({ kind: 'guess', code: 'leading_part', field: 'leading', risk: 'middle', text: `Is ${nameOf(lead.part)} right about which ones there are?`, ...(lead.part === proposal.parts[0] ? { reason: said.leads } : {}) })
  const shown = [...called].map(([field, name]) => ({ ...field, name }))
  if (shown.length > 0) open.push({ kind: 'question', code: 'who_counts', field: 'leads', risk: 'middle', text: `Which system is right when they say different things about ${listed(shown.map(({ name }) => `"${name}"`))}? Until you say it, an answer shows both. ${shown.map(sayField).join('; ')}.` })
  for (const text of said.beside) open.push({ kind: 'warning', code: 'looks_the_same', risk: 'low', text })
  return open
}

/**
 * The name of a customer is closed for agents in the CRM, because the words of its table say that it is about people, and the same name is open in the billing, whose table says nothing of that. Each draft is right
 * about its own table. A person decides for both, because the customers of many companies are companies.
 */
function closedInOne({ fields }: ThingProposal, parts: readonly Placed[]): OpenPoint[] {
  const all = fields.flatMap(({ columns }) => {
    const there = parts.flatMap(({ part, object: { content } }) => columns.filter(({ source }) => source === part.source).flatMap(({ column }) => {
      const field = fieldForColumn(content, column)
      const { agents_may: may, personal } = (field === null ? {} : (content.fields as Record<string, { agents_may?: unknown; personal?: unknown }>)[field]) ?? {}
      return [{ name: `"${column}" in ${nameOf(part)}`, isClosed: may === 'never' && personal === true, isOpen: Array.isArray(may) && may.includes('show') }]
    }))
    const [closed, open] = [there.filter(({ isClosed }) => isClosed), there.filter(({ isOpen }) => isOpen)].map((some) => some.map(({ name }) => name)) as [string[], string[]]
    return closed.length > 0 && open.length > 0 ? [`${listed(open)} ${open.length === 1 ? 'says' : 'say'} the same as ${listed(closed)}`] : []
  })
  return all.length === 0 ? [] : [{ kind: 'warning', code: 'closed_in_one', field: 'in', risk: 'middle', text: `Agents may show what they may not show in another system, where it is kept back as personal: ${all.join('; ')}. Close it in both, or open it in both when it is not about people.` }]
}

function pointsOfLink(link: LinkProposal, goal: Goal, model: string | null, isByAnother: boolean): OpenPoint[] {
  const names = { left: nameOf(link.to), right: nameOf(link.from) }
  const risk = riskOf(link.sure)
  return [
    { kind: 'guess', code: 'guessed_link', risk, text: isByAnother ? `Does ${link.from.columns.join(' and ')} in ${names.right} hold the same as ${link.to.columns.join(' and ')} in ${names.left}?` : `Does ${link.from.columns.join(' and ')} in ${names.right} hold the number of "${goal.title}"?`, reason: [sayLink({ ...link, against: [] }), ...byModel(link.said?.why, model)].join(' '), evidence: evidenceOf(link.sure, link.meeting, { counts: 'other' }) },
    ...doubtsOf(link.against, link.sure, names),
  ]
}

/** What speaks against it, and beside that what is only to know: of a very large table a part was looked at. */
function doubtsOf(all: readonly Against[], sure: number, names: Sides, field?: string): OpenPoint[] {
  const [notes, against] = [all.filter(({ sign }) => sign === ONLY_A_PART), all.filter(({ sign }) => sign !== ONLY_A_PART)]
  const say = (some: readonly Against[]) => some.map((one) => sayAgainst(one, names)).join(' ')
  const at = field === undefined ? {} : { field }
  return [
    ...(against.length > 0 ? [{ kind: 'warning' as const, code: 'speaks_against', ...at, risk: riskOf(sure) === 'low' ? 'middle' as const : 'high' as const, text: say(against) }] : []),
    ...(notes.length > 0 ? [{ kind: 'warning' as const, code: ONLY_A_PART, ...at, risk: 'low' as const, text: say(notes) }] : []),
  ]
}

/** Among what speaks against a pair, and no doubt about it. */
const ONLY_A_PART = 'only_a_part'

const keyAsText = (key: readonly (string | null)[]): string => key.map((text) => text ?? '').join(' ')
const metOf = ({ one, several, looked }: SideCount): { found: number; of: number } => ({ found: one + several, of: looked })
/** What was counted. `isTurned`: the person decides about the leading side, and the other one is there already. `counts`: one side, or the one with more partners, as in the sentence beside it. */
function evidenceOf(sure: number, met: Pick<MetKeys, 'proof' | 'examples'> | undefined, { isTurned = false, counts }: { isTurned?: boolean; counts?: 'other' } = {}): Evidence {
  if (!met) return { sure }
  const { lead, other } = met.proof
  const sides = counts ? [met.proof[counts]] : [[other, lead], [lead, other]].flatMap(([one, there]) => (there!.partOf === undefined ? [one!] : []))
  const [keys] = sides.filter(({ looked }) => looked > 0).map(metOf).sort((a, b) => b.found / b.of - a.found / a.of)
  const examples = met.examples.map((one) => { const [own, its] = [keyAsText(one.other), keyAsText(one.lead)]; return { here: isTurned ? its : own, there: isTurned ? own : its, common: one.common } })
  return { sure, ...(keys && { keys }), ...(examples.length > 0 && { examples }) }
}

const WHY_NOT: Record<NotDrafted['why'], (things: string) => string> = {
  known: (things) => `The map has them already as ${things}.`,
  taken_out: () => 'A person took this out of the map, so it is not proposed again.',
  no_field: () => 'The map has an object for this table without a field for its number. Add the field, and look again.',
  other_rule: (things) => `The map has ${things} with another key or another rule. Look at both, and change one of them by hand.`,
  two_things: (things) => `The map has them as different things: ${things}. Say which one it is, or join them.`,
}
export const sayNotDrafted = ({ why, tables, things = [] }: NotDrafted): string => `${listed(tables)}: ${WHY_NOT[why](listed(things.map((id) => `"${id}"`)))}`
