/**
 * Which tables each row of a table leads to, so that none of its rows counts twice (#2462). An order leads to its customer, and the customer to the
 * account of the CRM: what stands there can split the orders. A customer does not lead to an order, because there are several: whoever splits the
 * customers by something of their orders counts a customer once for each of them.
 *
 * It reads only the map: links that say which side has several, and things whose parts are one and the same. A way goes over objects and things.
 */
import type { BusinessObject } from '../../schema/objects.ts'
import { isObjectLink, type Link, type LinkEnd } from '../../schema/links.ts'
import type { Match } from '../../schema/matches.ts'
import { commonNames, isSeveralRows, keyFields, leadingPart, ownField, type MapThing } from '../../schema/things.ts'
import { isNever, rightsOf } from '../rows.ts'
import { withMatches } from './matched.ts'

/** An object or a thing of the map: `object/order`, `thing/customer`. */
export type Place = `object/${string}` | `thing/${string}`
export const objectPlace = (id: string): Place => `object/${id}`
export const thingPlace = (id: string): Place => `thing/${id}`
export const placeId = (place: Place): string => place.slice(place.indexOf('/') + 1)
export const isObjectPlace = (place: Place): boolean => place.startsWith('object/')

/** From one place to the next one. `link`: the link of the map that leads there. Null: the object is a part of the thing, or the thing has this part. */
export interface Step {
  from: Place
  to: Place
  link: string | null
}
interface Edge extends Step {
  /** One row of `from` can have several of `to`. */
  isMany: boolean
}
/** Why no question may go a step of the map: a column by which its table may not be brought together with others, or partners that only a match finds. */
export type Closed = { object: string } & ({ field: string } | { match: string })

export interface MapForReach {
  objects: Readonly<Record<string, BusinessObject>>
  things: Readonly<Record<string, MapThing>>
  links: Readonly<Record<string, Link>>
  /** Of a package, or of a map whose things do not know yet what its matches find (`withMatches`). */
  matches?: Readonly<Record<string, Match>>
}

/** Two ways of the same length: the map does not say which one is meant. */
export interface Unclear { ways: readonly [readonly Step[], readonly Step[]] }
/** What leads to several, and where: the order has several lines. */
export interface Several { way: readonly Step[]; at: Step }

/**
 * The map for a question that takes only rows with one value in these fields, such as names in one language: of a table with a line for each language it has one line for each product then. `fixed`: for
 * an object its fields.
 */
export function mapOfOne<M extends MapForReach>(map: M, fixed: ReadonlyMap<string, ReadonlySet<string>>): M {
  const isOne = ({ object, fields = [] }: LinkEnd): boolean => {
    const names = object === undefined ? undefined : fixed.get(object)
    return names !== undefined && map.objects[object!]!.key.every((name) => names.has(name) || fields.includes(name))
  }
  let isChanged = false
  const links = Object.fromEntries(Object.entries(map.links).map(([id, link]) => {
    const [isManyFrom, isManyTo] = [(link.many === 'from' || link.many === 'both') && !isOne(link.from), (link.many === 'to' || link.many === 'both') && !isOne(link.to)]
    const many = isManyFrom && isManyTo ? 'both' : isManyFrom ? 'from' : isManyTo ? 'to' : 'none'
    isChanged ||= many !== link.many
    return [id, { ...link, many } as Link]
  }))
  return isChanged ? { ...map, links } : map
}

/** Whoever asks knows the pairs of this match (`withMatches`). */
const hasPairs = (part: object): boolean => 'paired' in part && part.paired !== undefined
const own = <T>(record: Readonly<Record<string, T>>, id: string): T | undefined => (Object.hasOwn(record, id) ? record[id] : undefined)
/** No way of a question that somebody means is longer, and a map can have thousands of links. */
const LONGEST_WAY = 6

const linksOn = (way: readonly Step[]): number => way.filter(({ link }) => link !== null).length
const oneOf = (way: readonly Step[] | Unclear): readonly Step[] => ('ways' in way ? way.ways[0] : way)

export class Reach {
  private readonly map: MapForReach
  private readonly edges = new Map<Place, Edge[]>()
  private readonly known = new Map<Place, Map<Place, readonly Step[] | Unclear>>()
  /** Steps that nobody may go. They stay among the others: who closes the way that is meant wants a refusal, and no other way with another meaning. */
  private readonly closed = new Map<string, Closed>()

  /** The check of a package says it at the key and at the link itself (KEY_NOT_JOINED, LINK_NOT_JOINED) that a column may not join, and each number over them would only say it once more. */
  private readonly isSaidAlready: boolean

  constructor(map: MapForReach, { isSaidAlready = false }: { isSaidAlready?: boolean } = {}) {
    this.map = map
    this.isSaidAlready = isSaidAlready
    for (const thing of Object.values(map.matches ? withMatches(map.things, Object.values(map.matches), map.objects) : map.things)) this.partsOf(thing)
    for (const link of Object.values(map.links)) this.along(link)
  }

  private add(from: Place, to: Place, link: string | null, isMany: boolean): void {
    if (from === to) return
    const all = this.edges.get(from)
    const edge = { from, to, link, isMany }
    if (all) all.push(edge)
    else this.edges.set(from, [edge])
  }

  private close(from: Place, to: Place, link: string | null, closed: Closed | null): void {
    if (closed) for (const step of [[from, to], [to, from]]) this.closed.set([...step, link].join(' '), closed)
  }

  /** The first column among these by which tables may not be brought together. A table that no question can ask has no such right, and a column that is not there is the finding of another check. */
  private closedBy(id: string, fields: readonly string[], isSaid: boolean): Closed | null {
    const object = own(this.map.objects, id)
    const field = object?.questions === undefined ? undefined : fields.find((name) => { const field = own(object.fields, name); return field !== undefined && !rightsOf(field).includes('join') })
    return field === undefined || (isSaid && !isNever(own(object!.fields, field))) ? null : { object: id, field }
  }

  private partsOf(thing: MapThing): void {
    const to = thingPlace(thing.id)
    for (const part of Object.values(thing.in)) {
      const object = own(this.map.objects, part.object)
      if (object === undefined) continue
      this.close(objectPlace(part.object), to, null, part.match === undefined || hasPairs(part) ? this.closedBy(part.object, [...keyFields(part), ...(part.moved_to === undefined ? [] : [part.moved_to])], this.isSaidAlready) : { object: part.object, match: part.match })
      this.add(objectPlace(part.object), to, null, false)
      // a thing is there once, whatever its source says: of two rows with its key one counts, as in every question (docs/agents/questions-across.md)
      this.add(to, objectPlace(part.object), null, false)
    }
  }

  /** Where the fields of a side stand: in its object, or in the part of the thing that has them. Null: in none, or they lie in two. */
  private holderOf({ object, thing, fields }: LinkEnd): Place | null {
    if (object !== undefined) return own(this.map.objects, object) ? objectPlace(object) : null
    const found = thing === undefined ? undefined : own(this.map.things, thing)
    if (found === undefined) return null
    if (fields === undefined) return thingPlace(found.id)
    const holders = new Set(fields.map((field) => fieldOfThing(this.map, found, field)?.object))
    const [one] = holders
    return holders.size === 1 && one !== undefined ? objectPlace(one) : null
  }

  private along(link: Link): void {
    const [from, to] = [this.holderOf(link.from), this.holderOf(link.to)]
    if (from === null || to === null) return
    const connections = [link.from, link.to].map(({ object }) => (object === undefined ? undefined : own(this.map.objects, object)?.questions?.connection))
    // a link between two sources, or to a thing, has no finding of its own
    const isSaid = this.isSaidAlready && connections[0] !== undefined && connections[0] === connections[1]
    for (const [{ thing, fields }, place] of [[link.from, from], [link.to, to]] as const) {
      if (fields === undefined) continue
      const names = thing === undefined ? fields : fields.map((field) => fieldOfThing(this.map, this.map.things[thing]!, field)!.field)
      this.close(from, to, link.id, this.closedBy(placeId(place), names, isSaid))
    }
    this.add(from, to, link.id, link.many === 'to' || link.many === 'both')
    this.add(to, from, link.id, link.many === 'from' || link.many === 'both')
  }

  /**
   * All places to which each row of `base` leads, with the shortest way, or two that are equally short. Itself has an empty way. Of two that are equally short the one
   * with fewer links is meant: the parts of a thing are the same thing, and a link leads to another one. The customer of a return is the one of the return, and not that of its order.
   */
  from(base: Place): ReadonlyMap<Place, readonly Step[] | Unclear> {
    const before = this.known.get(base)
    if (before) return before
    const found = new Map<Place, readonly Step[] | Unclear>([[base, []]])
    let edge: Place[] = [base]
    for (let length = 0; length < LONGEST_WAY && edge.length > 0; length++) {
      const next = new Map<Place, readonly Step[] | Unclear>()
      for (const place of edge) {
        const way = found.get(place)!
        for (const { isMany, ...step } of this.edges.get(place) ?? []) {
          if (isMany || found.has(step.to)) continue
          const other = next.get(step.to)
          const mine = 'ways' in way ? { ways: [[...way.ways[0], step], [...way.ways[1], step]] as const } : [...way, step]
          const [links, before] = [linksOn(oneOf(mine)), other === undefined ? Number.POSITIVE_INFINITY : linksOn(oneOf(other))]
          if (links < before) next.set(step.to, mine)
          else if (links === before && isWay(other)) next.set(step.to, { ways: [other, oneOf(mine)] })
        }
      }
      for (const [place, way] of next) found.set(place, way)
      edge = [...next.keys()]
    }
    this.known.set(base, found)
    return found
  }

  /**
   * The way from the rows of one object to another one. The part of a thing is reached over the thing: the country of the customer of a claim is that of
   * the client who wrote it, and not of whoever placed the order that it names. `over`: the thing that is meant, where an object is a part of several.
   */
  to(base: string, object: string, over?: string): readonly Step[] | Unclear | undefined {
    const way = this.drawn(base, object, over)
    return isWay(way) && this.closedOn(way) ? undefined : way
  }

  /** The next best way to the same object over other links, which somebody else may have meant. Null: there is only one. */
  another(base: string, object: string, over?: string): readonly Step[] | null {
    const way = this.to(base, object, over)
    if (!isWay(way)) return null
    const others = way.flatMap(({ link }) => {
      if (link === null) return []
      const { [link]: _, ...links } = this.map.links
      const next = new Reach({ ...this.map, links }).to(base, object, over)
      return next === undefined ? [] : [oneOf(next)]
    })
    return others.toSorted((a, b) => linksOn(a) - linksOn(b))[0] ?? null
  }

  /** What closes the way that the map draws. Null: nothing does, or there is none. */
  whyClosed(base: string, object: string, over?: string): Closed | null {
    const way = this.drawn(base, object, over)
    return isWay(way) ? this.closedOn(way) : null
  }

  private closedOn(way: readonly Step[]): Closed | null {
    for (const { from, to, link } of way) { const closed = this.closed.get([from, to, link].join(' ')); if (closed) return closed }
    return null
  }

  private drawn(base: string, object: string, over?: string): readonly Step[] | Unclear | undefined {
    if (base === object) return []
    const [all, goal] = [this.from(objectPlace(base)), objectPlace(object)]
    const things = (this.edges.get(goal) ?? []).filter(({ to, link }) => link === null && !isObjectPlace(to))
    const thing = things.length === 1 ? things[0] : things.find(({ to }) => over !== undefined && to === thingPlace(over))
    const way = thing === undefined ? undefined : all.get(thing.to)
    if (!isWay(way)) return all.get(goal)
    const at = way.findIndex(({ to }) => to === goal)
    // the row that is named can be another one than the one that counts for the thing
    const isNamedOnly = Object.values(own(this.map.things, placeId(thing!.to))!.in).some((part) => part.object === object && isSeveralRows(part))
    if (at >= 0 && !isNamedOnly) return way.slice(0, at + 1)
    const last = this.edges.get(thing!.to)!.find(({ to }) => to === goal)!
    return last.isMany ? undefined : [...way, { from: last.from, to: last.to, link: null }]
  }

  /** Why a place is not among them: the first step of the shortest way at which one row has several. Null: no link leads there at all. */
  severalOn(base: Place, goal: Place): Several | null {
    const ways = new Map<Place, readonly Edge[]>([[base, []]])
    let edge: Place[] = [base]
    for (let length = 0; length < LONGEST_WAY && edge.length > 0; length++) {
      const next: Place[] = []
      for (const place of edge) {
        for (const one of this.edges.get(place) ?? []) {
          if (ways.has(one.to)) continue
          ways.set(one.to, [...ways.get(place)!, one])
          next.push(one.to)
        }
      }
      const way = ways.get(goal)
      if (way) { const at = way.find(({ isMany }) => isMany); return at ? { way, at } : null }
      edge = next
    }
    return null
  }

  /** The places beside this one, whichever side has several. */
  beside(place: Place): Place[] {
    return [...new Set((this.edges.get(place) ?? []).map(({ to }) => to))]
  }
}

/**
 * In which object the value of a field of a thing counts, and how it is called there. Where several parts have it, the one that the map names counts, and
 * without a word about it the part that leads. Undefined: no part has it, or several do and the leading one is none of them.
 */
export function fieldOfThing({ objects }: Pick<MapForReach, 'objects'>, thing: MapThing, name: string): { part: string; object: string; field: string } | undefined {
  const has = Object.entries(thing.in).flatMap(([part, one]) => {
    const object = own(objects, one.object)
    const field = ownField(one, name)
    return object !== undefined && Object.hasOwn(object.fields, field) && commonNames(one)(field) === name ? [{ part, object: one.object, field }] : []
  })
  const said = thing.leads !== undefined && Object.hasOwn(thing.leads, name) ? thing.leads[name] : leadingPart(thing)
  return has.find(({ part }) => part === said) ?? (has.length === 1 ? has[0] : undefined)
}

export const isWay = (way: readonly Step[] | Unclear | undefined): way is readonly Step[] => way !== undefined && !('ways' in way)
const listed = (names: readonly string[]): string => (names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`)

/** Why one row of a table does not lead to one row of a place: it has several, there are two ways, or there is none. Null: it leads there. */
export function whyIn(map: MapForReach, reach: Reach, from: string, object: string, over?: string): string | null {
  const to = objectPlace(object)
  const titleOf = (place: Place): string => `"${(isObjectPlace(place) ? own(map.objects, placeId(place)) : own(map.things, placeId(place)))?.title ?? placeId(place)}"`
  const way = reach.to(from, object, over)
  if (isWay(way)) return null
  if (way !== undefined) {
    const over = way.ways.map((steps) => listed(steps.slice(0, -1).map((step) => titleOf(step.to))))
    return `There are two ways from ${titleOf(objectPlace(from))} to ${titleOf(to)}${over[0] === over[1] ? '' : `, over ${over[0]} and over ${over[1]}`}, and nobody has said which one is meant. Draw a link that leads there directly.`
  }
  const closed = reach.whyClosed(from, object, over)
  if (closed) {
    if ('match' in closed) return `The rows of ${titleOf(objectPlace(closed.object))} find their partners only by the match "${closed.match}", and that one cannot be used here: it is not in the map, it is not approved yet, or a key of its two lists may not bring tables together.`
    return `"${own(own(map.objects, closed.object)!.fields, closed.field)?.title ?? closed.field}" of ${titleOf(objectPlace(closed.object))} may not bring tables together: "agents_may" does not say "join" for it.`
  }
  const several = reach.severalOn(objectPlace(from), to)
  if (several === null) return `No link of the map leads from ${titleOf(objectPlace(from))} to ${titleOf(to)}. Draw one.`
  return `One row of ${titleOf(several.at.from)} can have several of ${titleOf(several.at.to)}, so it would count once for each of them.`
}
