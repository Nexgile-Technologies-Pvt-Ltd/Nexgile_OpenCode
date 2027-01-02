/**
 * What a number can be split by (#2462): each field to which every row of every sum in it leads. The map says so, and no agent guesses it: turnover by
 * the region of the customer is possible, turnover by product is not, because an order has several products and would count once for each of them.
 */
import type { ObjectField } from '../../schema/objects.ts'
import type { MapThing } from '../../schema/things.ts'
import { isNever, rightsOf } from '../rows.ts'
import { whyNoDays } from './days.ts'
import type { AcrossNumber, FieldAt } from './number.ts'
import { fieldOfThing, isWay, Reach, whyIn, type MapForReach, type Step } from './reach.ts'

export interface Split extends FieldAt {
  /** As people and questions write it: `customer.region`, `order.channel`. */
  name: string
  /** What people read: `Region`. */
  title: string
  /** For each part of the number the way from its rows to this field. Empty: its own table has it. */
  ways: Map<string, readonly Step[]>
}
export const DAY_SPLITS = ['year', 'quarter', 'month', 'week', 'day'] as const
/** What comes again: all Mondays together, or every January of several years. */
export const DAY_CYCLES = ['quarter_of_year', 'month_of_year', 'weekday', 'day_of_month'] as const
export const isCycle = (by: string): by is (typeof DAY_CYCLES)[number] => (DAY_CYCLES as readonly string[]).includes(by)

export interface Splits {
  fields: Split[]
  /** By the day of each sum. */
  days: { isPossible: true } | { isPossible: false; why: string }
}

const inNames = (id: string): string => id.replaceAll('-', '_')
const own = <T>(record: Readonly<Record<string, T>>, id: string): T | undefined => (Object.hasOwn(record, id) ? record[id] : undefined)
const mayGroup = (field: ObjectField): boolean => !isNever(field) && rightsOf(field).includes('group')

/** All fields of the map by which this number can be split, those of things first. */
export function splitsOf(map: MapForReach & { numbers: Readonly<Record<string, { title: string }>> }, number: Pick<AcrossNumber, 'parts'>, reach = new Reach(map)): Splits {
  const fields: Split[] = []
  const taken = new Set<string>()
  const waysTo = (object: string, over: string | undefined): Split['ways'] | null => {
    const ways = new Map<string, readonly Step[]>()
    for (const part of number.parts) {
      const way = reach.to(part.object, object, over)
      if (!isWay(way)) return null
      ways.set(part.name, way)
    }
    return ways
  }
  if (number.parts.length === 0) return { fields, days: { isPossible: false, why: 'Nothing is added up in this number.' } }
  const known = new Map<string, Split['ways'] | null>()
  const add = (name: string, { object, field, over }: FieldAt): void => {
    const place = `${object}\n${field}`
    const schema = own(own(map.objects, object)!.fields, field)!
    if (taken.has(place) || !mayGroup(schema) || own(map.objects, object)!.questions === undefined) return
    const way = `${object}\n${over ?? ''}`
    if (!known.has(way)) known.set(way, waysTo(object, over))
    const ways = known.get(way)
    if (!ways) return
    taken.add(place)
    fields.push({ object, field, ...(over !== undefined && { over }), name, title: schema.title ?? field, ways })
  }
  for (const thing of Object.values(map.things)) {
    for (const name of namesOfThing(map, thing)) { const at = fieldOfThing(map, thing, name); if (at) add(`${inNames(thing.id)}.${name}`, { object: at.object, field: at.field, over: thing.id }) }
  }
  const inThings = new Set(Object.values(map.things).flatMap((thing) => Object.values(thing.in).map(({ object }) => object)))
  for (const object of Object.values(map.objects)) {
    // what several sources say of one thing counts once, and the thing has said where
    if (!inThings.has(object.id)) for (const field of Object.keys(object.fields)) add(`${inNames(object.id)}.${field}`, { object: object.id, field })
  }
  const why = whyNoDays(map, number.parts)
  return { fields, days: why === null ? { isPossible: true } : { isPossible: false, why } }
}

function namesOfThing({ objects }: MapForReach, thing: MapThing): string[] {
  return [...new Set(Object.values(thing.in).flatMap(({ object, fields = {} }) => {
    const renamed = new Set(Object.values(fields))
    return [...Object.keys(fields), ...Object.keys(own(objects, object)?.fields ?? {}).filter((name) => !renamed.has(name))]
  }))]
}

/**
 * Why a number cannot be split by a field: for the first of its sums that does not lead there. Null: it can. `isCounted`: nobody sees the lines, only how many there are, so what may be shown is enough
 * ("how many customers owe more than their limit?", with a line for each of their numbers).
 */
export function whyNotSplit(map: MapForReach & { numbers: Readonly<Record<string, { title: string }>> }, number: Pick<AcrossNumber, 'parts' | 'id'>, { object, field, over }: FieldAt, reach = new Reach(map), isCounted = false): string | null {
  const schema = own(own(map.objects, object)?.fields ?? {}, field)
  if (schema === undefined) return `There is no field "${field}".`
  const title = schema.title ?? field
  if (!mayGroup(schema) && !(isCounted && rightsOf(schema).includes('show'))) return `Nothing may be split by "${title}": the map does not say "group" for it.`
  for (const part of number.parts) {
    const why = whyIn(map, reach, part.object, object, over)
    if (why !== null) return `"${own(map.numbers, part.number)?.title ?? part.number}" cannot be split by "${title}". ${why}`
  }
  return null
}
