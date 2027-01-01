/**
 * A thing that nobody has named yet (#2519). A number over several tables goes over a thing, because only a thing says what one row of it is. A company that counts its turnover out of invoices and
 * customers has never said that an invoice is a thing, and everybody there knows it. So the rows of one table can become one, and a person looks at it together with the number.
 */
import { nameOfId, rightsOf, type MapForNumbers } from '@nexgile/agent-spec/meanings'
import type { BusinessObject, MapThing } from '@nexgile/agent-spec/schema'
import { freeId, idFrom } from '../entry/map.ts'
import type { SaidNumber } from './into-map.ts'

/** A question names tables and things by their ids, so a thing never has that of a table. */
export function freeThing(title: string, { things, objects }: Pick<MapForNumbers, 'things' | 'objects'>): string {
  const id = idFrom(title, 'thing')
  return [id, idFrom(`${title} as one`, 'thing')].find((one) => !Object.hasOwn(things, one) && !Object.hasOwn(objects, one)) ?? freeId(id, new Set([...Object.keys(things), ...Object.keys(objects)]))
}

/** One of it is one row of this table. Null: a thing has the table already, or its rows have no key of one column by which they could be told apart. */
export function thingOfRows(object: BusinessObject, map: Pick<MapForNumbers, 'things' | 'objects'>): MapThing | null {
  const [key, more] = object.key
  if (object.questions === undefined || key === undefined || more !== undefined) return null
  const field = object.fields[key]
  if (field === undefined || !rightsOf(field).includes('join')) return null
  if (Object.values(map.things).some((thing) => Object.values(thing.in).some((part) => part.object === object.id))) return null
  const { title, state, source, owner, valid } = object
  return { id: freeThing(title, map), title, in: { [object.questions.connection]: { object: object.id, key } }, state, source, owner, valid } as MapThing
}

const TEXT = /"(?:[^"\\]|\\.)*"/g
/** Those of these things that a number names: it goes over one, or takes a field of one. */
export function thingsIn({ thing, formula, where = '', day = '', rates }: SaidNumber, things: Iterable<MapThing>): MapThing[] {
  const names = new Set([...[formula, where, day, rates?.day ?? ''].join(' ').replace(TEXT, '""').matchAll(/(?<![\w.])([a-z_]\w*)\./gi)].map(([, name]) => name))
  return [...things].filter(({ id }) => id === thing || names.has(nameOfId(id)))
}
