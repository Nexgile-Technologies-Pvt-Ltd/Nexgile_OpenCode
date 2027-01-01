/**
 * A match of the map (ONE-3, #2443) in a thing: two lists of its parts have no number in common, and the match finds the same ones in both by name, address and phone. What it finds is a part of
 * no map and of no package. Whoever asks a question has the two lists compared, and the plan of the question only says that it needs their pairs.
 */
import { KEY_RULE_FIELDS, type KeyReading } from '../../schema/key-rules.ts'
import type { BusinessObject } from '../../schema/objects.ts'
import { keyFields, leadingPart, type MapThing, type ThingPart } from '../../schema/things.ts'
import { rightsOf } from '../rows.ts'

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

/** The matches that know partners of the records of these objects, each with the object in which the partners are. `things`: as `withMatches` gives them. */
export const matchesAmong = (things: Readonly<Record<string, MapThing>>, objects: readonly string[]): Array<{ match: string; partner: string }> =>
  Object.values(things).flatMap((thing) => Object.values(thing.in).flatMap((part: PairedPart) => (part.paired && objects.includes(part.object) ? [{ match: part.paired.match, partner: part.paired.partner.object }] : [])))
