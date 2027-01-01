/**
 * A thing that lies in several sources (CMP-2, #2434) as a table that a question can name: "customer", and not the account of the CRM and the debtor of the ERP. What the model writes stays
 * one SELECT over names. Which source has which field stands here, and the plan of the question (`packages/data-across/src/plan`) asks each of them.
 *
 * The part that leads says which ones there are. The others add their fields to it by the common key, and nothing else.
 */
import { rightsOf } from '../meanings/index.ts'
import { KEY_RULE_FIELDS, type KeyReading } from '../schema/key-rules.ts'
import type { Link, LinkEnd } from '../schema/links.ts'
import { isObjectLink } from '../schema/links.ts'
import type { Missing } from '../schema/missing.ts'
import type { BusinessObject, ObjectField } from '../schema/objects.ts'
import { commonNames, isSeveralRows, keyFields, leadingPart, sourceOfPart, type MapThing, type ThingPart } from '../schema/things.ts'
import type { AskableLink, AskableTable } from './askable.ts'

/** Fields that hold a key, and the rule by which they become the common one. */
export interface CommonKey {
  /** In the order of the key, by the names that they have in the table beside which this stands. */
  fields: readonly string[]
  rule: KeyReading
  /** The field with the new number of a row that got one. Where it is filled, the key is made of it, and a row that counts goes before this one. */
  moved?: string
  /** Several rows are one, and the first by this day or time counts. */
  firstBy?: string
  /** A match of the map knows the partner of a row: then its key is that of the partner, whatever stands in its own fields. */
  paired?: PairedBy
}
/** The rows of one object of which a match of the map (ONE-3, #2443) says which one of another source they are. */
export interface PairedBy {
  match: string
  title: string
  /** On which side of the match these rows stand. */
  side: 'from' | 'to'
  /** The field with the key of its own source, by which the match names a row. */
  own: string
  /** Nothing else says which one a row is: its source has no number of the others, and the map names the match in place of a rule. */
  isOnly: boolean
  /** In which object the partners are, and how the common key is made there. */
  partner: { object: string; key: CommonKey }
}
/** What of a match a question has to know. */
export interface MatchOfMap {
  id: string
  title: string
  from: { object: string }
  to: { object: string }
}
/** A part of a thing, with the match that knows partners of its rows. The map keeps the two apart, and `withMatches` puts them together for a question. */
export type PairedPart = ThingPart & { paired?: PairedBy }
/** Whether the map itself says which of several rows with one key counts. Without that it is the one that says the most. */
export const saysWhichRow = ({ moved, firstBy }: Pick<CommonKey, 'moved' | 'firstBy'>): boolean => moved !== undefined || firstBy !== undefined
export interface AskablePart {
  /** As the thing calls it. Mostly that is the name of its connection. */
  name: string
  /** Its object, with its own names, its own clock, and the rows of it that whoever asks may see. */
  table: AskableTable
  key: CommonKey
  /** What an answer does when rows have no partner here. */
  missing?: Missing
}
export interface AskableThing {
  /** The one that leads is the first. */
  parts: readonly AskablePart[]
  /** Which part has a field of the thing, and how it calls it. */
  from: Readonly<Record<string, { part: string; field: string }>>
  /** Fields that several parts have, and nobody has decided which of them counts: with the names of these parts. `from` names the first one. The common key is none of them. */
  open: Readonly<Record<string, readonly string[]>>
  /** Each field that several parts have, with its name in each of them, without the common key. The one of which an answer has the value (`from`) is the first. */
  shared: Readonly<Record<string, ReadonlyArray<{ part: string; field: string }>>>
  /** Fields for which somebody has decided, and the part that counts is not there for whoever asks. They hear whose value they get, and neither that there is another one nor that nobody has decided. */
  elsewhere: readonly string[]
}

const own = <T>(all: Readonly<Record<string, T>> | undefined, name: string): T | undefined => (all !== undefined && Object.hasOwn(all, name) ? all[name] : undefined)

/** The rule of a part without what else stands beside it. */
function readingOf(part: ThingPart): KeyReading {
  return Object.fromEntries(([...KEY_RULE_FIELDS, 'join', 'by_field'] as const).flatMap((name) => (part[name] === undefined ? [] : [[name, part[name]]])))
}
/** How the common key of a thing is made in a part of it. */
export const keyOfPart = (part: PairedPart): CommonKey => part.paired?.isOnly ? { fields: [part.paired.own], rule: {}, paired: part.paired } : ({
  fields: keyFields(part), rule: readingOf(part), ...(part.moved_to !== undefined && { moved: part.moved_to }), ...(part.first_by !== undefined && { firstBy: part.first_by }), ...(part.paired && { paired: part.paired }),
})
/** The matches that find the same ones in two parts of a thing, with these parts. A part that names a match takes no other one. */
export function matchesOfThing<Match extends Pick<MatchOfMap, 'id' | 'from' | 'to'>>(thing: Pick<MapThing, 'in'>, matches: readonly Match[]): Array<{ match: Match; from: string; to: string }> {
  return matches.flatMap((match) => {
    const [from, to] = [match.from, match.to].map(({ object }) => Object.entries(thing.in).find(([, part]) => part.object === object && (part.match ?? match.id) === match.id)?.[0])
    return from === undefined || to === undefined || from === to ? [] : [{ match, from, to }]
  })
}
/**
 * The things of a map with what its matches know: Support has no customer number for every fourth client, and the match of its clients with the accounts of the CRM finds the customer by name and
 * address. A part whose partners are in the one that leads goes first. A record is named by one field, and a question may read it. `objects`: those that the question may ask.
 */
export function withMatches(things: Readonly<Record<string, MapThing>>, matches: readonly MatchOfMap[], objects: Readonly<Record<string, Pick<BusinessObject, 'key' | 'fields'>>>): Record<string, MapThing> {
  if (matches.length === 0) return { ...things }
  return Object.fromEntries(Object.entries(things).map(([id, thing]) => {
    const leads = leadingPart(thing)
    const parts = new Map<string, PairedPart>(Object.entries(thing.in))
    // each record of `from` has one partner at most, so they are the ones without a number, unless they say which ones there are
    const ends = matchesOfThing(thing, matches).map(({ match, from, to }) => (from === leads ? { match, side: 'to' as const, name: to, other: from } : { match, side: 'from' as const, name: from, other: to })).sort((a, b) => Number(b.other === leads) - Number(a.other === leads) || (a.match.id < b.match.id ? -1 : 1))
    const partners = new Set<string>()
    for (const { match, side, name, other } of ends) {
      const [part, partner] = [parts.get(name)!, parts.get(other)!]
      const [object, place] = [own(objects, part.object), own(objects, partner.object)]
      const [record, ...more] = object?.key ?? []
      if (!object || !place || record === undefined || more.length > 0 || !rightsOf(own(object.fields, record)).includes('join') || place.key.length !== 1 || !rightsOf(own(place.fields, place.key[0]!)).includes('join')) continue
      // whose partner is found by another match has no key of its own to give
      if (part.paired || partner.paired || partner.match !== undefined || partners.has(name)) continue
      partners.add(other)
      parts.set(name, { ...part, paired: { match: match.id, title: match.title, side, own: record, isOnly: part.match !== undefined, partner: { object: partner.object, key: keyOfPart(partner) } } })
    }
    return [id, { ...thing, in: Object.fromEntries(parts) }]
  }))
}
/** Whether a question can say which one a row of this part is. With a match in place of a rule only where somebody knows its pairs. */
const hasKey = (part: PairedPart): boolean => part.match === undefined || part.paired !== undefined
/** Whether a question may read all that it takes to know which row stands for a thing. */
const isReadable = (table: AskableTable, { moved, firstBy }: CommonKey): boolean => (moved === undefined || mayJoin(table, [moved])) && (firstBy === undefined || rightsOf(own(table.fields, firstBy)).length > 0)
/** The same rule for the same key, whose fields have other names in another table. */
export function renamed(rule: KeyReading, fields: readonly string[], names: readonly string[]): KeyReading {
  if (rule.by_field === undefined) return rule
  return { ...rule, by_field: Object.fromEntries(Object.entries(rule.by_field).map(([name, one]) => [names[fields.indexOf(name)] ?? name, one])) }
}
/** In which object the values of a column stand, and how it is called there. */
export function placeOf({ id, thing }: Pick<AskableTable, 'id' | 'thing'>, column: string): { object: string; field: string } {
  const from = own(thing?.from, column)
  return thing && from ? { object: thing.parts.find(({ name }) => name === from.part)!.table.id, field: from.field } : { object: id, field: column }
}
/** How the thing calls a field of a part. */
const nameOf = (from: AskableThing['from'], part: string, field: string): string | undefined => Object.keys(from).find((name) => from[name]!.part === part && from[name]!.field === field)
const mayJoin = ({ fields }: AskableTable, names: readonly string[]): boolean => names.every((name) => rightsOf(own(fields, name)).includes('join'))

/** Whether a field is the number by which these parts know each other's records. They write it in their own ways, and nobody has to decide which of them counts. */
const isTheirKey = (all: ReadonlyArray<{ part: AskablePart; field: string }>): boolean => {
  const [{ part, field }] = all as [{ part: AskablePart; field: string }]
  const [at, of] = [part.key.fields.indexOf(field), part.key.fields.length]
  return at >= 0 && all.every((one) => one.part.key.fields.length === of && one.part.key.fields.indexOf(one.field) === at)
}
/**
 * `tableOf`: the object as a table, or null when nobody may ask it today. `has`: whether the question can go to a connection. `linked`: the fields of an object by which links of the map find it.
 * `elsewhere`: fields of which the part that counts was left out of `thing`, because this person may not ask its source.
 */
export function thingTable(thing: MapThing, name: string, tableOf: (object: string) => AskableTable | null, has: (connection: string) => boolean, linked: (object: string) => readonly string[], elsewhere: readonly string[] = []): AskableTable | null {
  const leads = leadingPart(thing)
  const parts = Object.entries(thing.in).flatMap(([part, one]): Array<AskablePart & { own: ThingPart }> => {
    // whose partners a match finds: the pairs are no matter of a package
    if (!hasKey(one) || !has(sourceOfPart(part, one))) return []
    const table = tableOf(one.object)
    if (table === null || table.connection !== sourceOfPart(part, one) || !mayJoin(table, keyOfPart(one).fields) || !isReadable(table, keyOfPart(one))) return []
    // of a part that somebody may not see, nobody hears that it has anything. Without the one that leads there is nothing at all, and the question says why
    if (table.seen === null && part !== leads) return []
    return [{ name: part, table, key: keyOfPart(one), ...(one.missing && { missing: one.missing }), own: one }]
  }).sort((a, b) => Number(b.name === leads) - Number(a.name === leads))
  const [lead] = parts
  if (lead?.name !== leads) return null

  const having = new Map<string, Array<{ part: AskablePart; field: string }>>()
  for (const part of parts) {
    const commonOf = commonNames(part.own)
    for (const field of Object.keys(part.table.fields)) {
      const common = commonOf(field)
      if (common !== undefined) having.set(common, [...(having.get(common) ?? []), { part, field }])
    }
  }
  const fields: Record<string, ObjectField> = {}
  const from: Record<string, { part: string; field: string }> = {}
  const open: Record<string, string[]> = {}
  const shared: Record<string, Array<{ part: string; field: string }>> = {}
  const take = (name: string, part: AskablePart, field: string): void => {
    fields[name] = part.table.fields[field]!
    from[name] = { part: part.name, field }
  }
  for (const [name, all] of having) {
    const decided = own(thing.leads, name)
    // the part that counts cannot be asked here, and another value would be a wrong one without a word
    const first = decided === undefined ? all[0] : all.find(({ part }) => part.name === decided)
    if (!first) continue
    take(name, first.part, first.field)
    if (all.length < 2 || isTheirKey(all)) continue
    shared[name] = [first, ...all.filter((one) => one !== first)].map(({ part, field }) => ({ part: part.name, field }))
    if (decided === undefined && !elsewhere.includes(name)) open[name] = all.map(({ part }) => part.name)
  }
  /** A field of this part and of no other one. Where the thing has another one of this name, the part stands in front of it: `crm_id`. */
  const nameIn = (part: AskablePart, field: string): string => {
    const known = nameOf(from, part.name, field)
    if (known !== undefined) return known
    const wanted = Object.hasOwn(fields, field) ? `${part.name.replaceAll('-', '_')}_${field}` : field
    let free = wanted
    for (let at = 2; Object.hasOwn(fields, free); at++) free = `${wanted}_${at}`
    take(free, part, field)
    return free
  }
  const key = lead.key.fields.map((field) => nameIn(lead, field))
  // the orders of the CRM hang on its account, by a number that no other source knows
  for (const part of parts) for (const field of linked(part.table.id)) if (mayJoin(part.table, [field])) nameIn(part, field)
  for (const [name, field] of Object.entries(fields)) {
    if (field.type !== 'string' || field.currency_field === undefined) continue
    // amounts are in the currency of their own row, and never in that of another system
    const currency = nameOf(from, from[name]!.part, field.currency_field)
    if (currency === undefined) { delete fields[name]; delete from[name]; delete open[name]; delete shared[name] } else if (currency !== field.currency_field) fields[name] = { ...field, currency_field: currency }
  }
  const { table } = lead
  return {
    id: thing.id, name, title: thing.title, description: thing.description ?? null, also: table.also, place: table.place, key, fields, connection: table.connection, zone: table.zone,
    ...(table.seen !== undefined && { seen: table.seen }),
    thing: { parts: parts.map(({ own: _own, ...part }) => part), from, open, shared, elsewhere: elsewhere.filter((name) => Object.hasOwn(from, name)) },
  }
}

/** Both sides need the same number of names behind ON, also where the one has two fields and the other has both in one. */
export function evenly(from: readonly string[], to: readonly string[]): [string[], string[]] {
  const most = Math.max(from.length, to.length)
  const filled = (names: readonly string[]) => Array.from({ length: most }, (_, at) => names[Math.min(at, names.length - 1)]!)
  return [filled(from), filled(to)]
}

/**
 * A link as a question follows it. Empty when one of its sides is not there. One that goes to the object of a thing goes to the thing too: by the common key, or by the number that this part alone
 * has. And one that goes to a thing goes to each object that is a part of it, because the same key says which of its rows is meant. `known`: the things of the map that the question may name.
 */
export function thingLinks(link: Link, tables: ReadonlyMap<string, AskableTable>, known: Readonly<Record<string, MapThing>>): AskableLink[] {
  const things = [...tables.values()].filter((table) => table.thing !== undefined)
  interface Side { table: string; key: CommonKey; /** It is an object that stands for a thing, and several of its rows can be one of them. */ isMany?: boolean }
  interface Whole { thing: Side; other: Side; isSame: boolean; /** Of the part over which it goes: what has no partner there has none here. */ missing?: Missing | undefined }
  const sidesOf = ({ object, thing, fields, key_rule: rule = {} }: LinkEnd): Side[] => {
    if (thing !== undefined) {
      const table = tables.get(thing)
      if (fields !== undefined) return table?.thing && fields.every((name) => Object.hasOwn(table.fields, name)) ? [{ table: thing, key: { fields, rule } }] : []
      const parts = Object.entries(own(known, thing)?.in ?? {}).flatMap(([name, part]): Side[] => {
        const object = tables.get(part.object)
        if (!hasKey(part) || !object || object.thing || object.connection !== sourceOfPart(name, part) || !mayJoin(object, keyOfPart(part).fields) || !isReadable(object, keyOfPart(part))) return []
        return [{ table: object.id, key: keyOfPart(part), isMany: isSeveralRows(part) || keyOfPart(part).paired !== undefined || object.key.some((field) => !keyFields(part).includes(field)) }]
      })
      return [...(table?.thing ? [{ table: thing, key: keyOfThing(table) }] : []), ...parts]
    }
    if (fields === undefined) return []
    // what is known of a part is known of the whole, unless the link speaks of some of its rows alone
    const wholes = link.when !== undefined ? [] : things.flatMap((table): Side[] => {
      const names = table.thing!.parts.filter((part) => part.table.id === object).map((part) => fields.map((name) => nameOf(table.thing!.from, part.name, name)))[0]
      return names === undefined || names.includes(undefined) ? [] : [{ table: table.id, key: { fields: names as string[], rule: renamed(rule, fields, names as string[]) } }]
    })
    return [...(tables.has(object!) ? [{ table: object!, key: { fields, rule } }] : []), ...wholes]
  }
  const made = (from: Side, to: Side, isSame = false, ofPart: Missing | undefined = undefined): AskableLink => {
    const [own, other] = evenly(from.key.fields, to.key.fields)
    const [isManyFrom, isManyTo] = [from.isMany || link.many === 'from' || link.many === 'both', to.isMany || link.many === 'to' || link.many === 'both']
    const many = isManyFrom && isManyTo ? 'both' : isManyFrom ? 'from' : isManyTo ? 'to' : link.many
    const missing = link.missing ?? ofPart
    return { id: link.id, from: { table: from.table, fields: own }, to: { table: to.table, fields: other }, many, when: link.when ?? null, ...(missing && { missing }), ...(!isSame && { keys: { from: from.key, to: to.key } }) }
  }
  if (!isObjectLink(link)) return sidesOf(link.from).flatMap((from) => sidesOf(link.to).filter((to) => to.table !== from.table).map((to) => made(from, to)))

  const { from, to } = link
  /** The things of which this side is a part. `isSame`: the two sides are compared as they are, as in the source in which both lie. */
  const wholeOf = (side: typeof from, other: typeof to): Whole[] => (!tables.has(other.object) ? [] : things.flatMap((table): Whole[] => {
    const at = table.thing!.parts.findIndex((one) => one.table.id === side.object)
    const part = table.thing!.parts[at]
    if (!part) return []
    // of the part that leads, its own values are at hand, and its database finds them with its index. Any other part would be one source more
    // the row that is named can have a new number, or a partner that a match found, and only that row knows it
    if (at > 0 && part.key.moved === undefined && !part.key.paired?.isOnly && part.key.fields.length === side.fields.length && part.key.fields.every((name) => side.fields.includes(name))) {
      const fields = part.key.fields.map((name) => other.fields[side.fields.indexOf(name)]!)
      return [{ thing: { table: table.id, key: keyOfThing(table) }, other: { table: other.object, key: { fields, rule: renamed(part.key.rule, part.key.fields, fields) } }, isSame: false, missing: part.missing }]
    }
    const names = side.fields.map((name) => nameOf(table.thing!.from, part.name, name))
    return names.includes(undefined) ? [] : [{ thing: { table: table.id, key: { fields: names as string[], rule: {} } }, other: { table: other.object, key: { fields: other.fields, rule: {} } }, isSame: true }]
  }))
  /** Both sides are parts of things, such as a letter about a claim and the client who wrote it: the claim then leads to the customer, by what the letter says of the client. */
  const between = ({ thing, other, isSame, missing }: Whole): AskableLink[] => things.flatMap((table) => {
    const part = table.id === thing.table ? undefined : table.thing!.parts.find((one) => one.table.id === from.object)
    const names = part && other.key.fields.map((name) => nameOf(table.thing!.from, part.name, name))
    return names === undefined || names.includes(undefined) ? [] : [made({ table: table.id, key: { fields: names as string[], rule: renamed(other.key.rule, other.key.fields, names as string[]) } }, thing, isSame, missing)]
  })
  return [
    ...wholeOf(to, from).map(({ thing, other, isSame, missing }) => made(other, thing, isSame, missing)),
    // the condition of a link speaks of the object on this side, and a thing may have another name for its field
    ...(link.when === undefined ? [...wholeOf(from, to).map(({ thing, other, isSame, missing }) => made(thing, other, isSame, missing)), ...wholeOf(to, from).flatMap(between)] : []),
  ]
}
/**
 * The rows of a source, and the thing that they are a part of: "which clients of Support are no customer of ours" asks the clients, and not the thing, because the one that leads says which
 * customers there are. Nobody writes this link down: it is the rule of the key, so it has the id of the thing, and an answer rests on the thing.
 */
export function partLinks(tables: ReadonlyMap<string, AskableTable>): AskableLink[] {
  return [...tables.values()].flatMap((thing) => (thing.thing?.parts ?? []).slice(1).flatMap(({ table: { id }, key }): AskableLink[] => {
    const object = tables.get(id)
    if (!object || object.thing || !mayJoin(object, key.fields)) return []
    const whole = keyOfThing(thing)
    const [own, other] = evenly(key.fields, whole.fields)
    // somebody who was typed in twice has two rows, and both are the one
    return [{ id: idOfThing(thing.id), from: { table: id, fields: own }, to: { table: thing.id, fields: other }, many: 'from', when: null, keys: { from: key, to: whole } }]
  }))
}
/** What a question may write for the key of a thing: the number that any of its parts has for it. They are all the same one. */
export function namesOfKey({ thing }: AskableTable): Array<readonly string[]> {
  return (thing?.parts ?? []).filter(({ key }) => !key.paired?.isOnly).flatMap(({ name, key }) => { const names = key.fields.map((field) => nameOf(thing!.from, name, field)); return names.includes(undefined) ? [] : [names as string[]] })
}
const keyOfThing = (table: AskableTable): CommonKey => {
  const { key } = table.thing!.parts[0]!
  return { fields: table.key, rule: renamed(key.rule, key.fields, table.key) }
}

/** The objects of these tables and of the parts of things among them, by their ids. */
export const objectsOf = (tables: readonly AskableTable[]): Map<string, AskableTable> => new Map(tables.flatMap((table) => (table.thing ? table.thing.parts.map((part) => part.table) : [table])).map((table) => [table.id, table]))

/** The id of a thing where the objects stand beside it: a thing and an object can have the same one. */
export const idOfThing = (id: string): string => `thing/${id}`
/** What a sum over these tables may name: every object, by its own id, and every thing by that of `idOfThing`. */
export const tablesOfSums = (tables: readonly AskableTable[]): AskableTable[] => [...objectsOf(tables).values(), ...tables.flatMap((table) => (table.thing ? [{ ...table, id: idOfThing(table.id) }] : []))]

/**
 * Of whom an answer has the value of a field, where it has to be said: several parts have it and nobody has decided which of them counts, or the one that counts is not there for whoever asks.
 * Null: it has one place, or somebody has said it.
 */
export function openNote({ thing, fields, title }: Pick<AskableTable, 'thing' | 'fields' | 'title'>, field: string): string | null {
  const named = `"${fields[field]?.title ?? field}" of ${title}`
  if (thing?.elsewhere.includes(field)) return `${named} is the one of "${thing.from[field]!.part}" here.`
  const open = own(thing?.open, field)
  if (!open) return null
  return `${named} stands in ${listed(open.map((part) => `"${part}"`))}, and nobody has decided which of them counts. This answer has the value of "${thing!.from[field]!.part}". Say so.`
}
const listed = (names: readonly string[]): string => (names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`)
