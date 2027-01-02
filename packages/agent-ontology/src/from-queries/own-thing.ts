/**
 * A thing that nobody has named yet (#2519). A number over several tables goes over a thing, because only a thing says what one row of it is. A company that counts its turnover out of invoices and
 * customers has never said that an invoice is a thing, and everybody there knows it. So the rows of one table can become one, and a person looks at it together with the number.
 */
import { nameOfId, rightsOf, type MapForNumbers } from '@nexgile/agent-spec/meanings'
import type { BusinessObject, MapThing } from '@nexgile/agent-spec/schema'
import { aboutOf, nameOfThing } from '../across/words.ts'
import { freeId, idFrom } from '../entry/map.ts'
import type { SaidNumber } from './into-map.ts'

/** A question names tables and things by their ids, so a thing never has that of a table. `of`: its table, whose name says what it is where the title has letters that no id has. */
export function freeThing(title: string, of: Pick<BusinessObject, 'id' | 'table'>, { things, objects }: Pick<MapForNumbers, 'things' | 'objects'>): string {
  const instead = nameOfThing(aboutOf(of.table?.split('.').at(-1) ?? of.id)) ?? of.id
  const id = idFrom(title, 'thing', instead)
  return [id, idFrom(`${title} as one`, 'thing', `${instead} as one`)].find((one) => !Object.hasOwn(things, one) && !Object.hasOwn(objects, one)) ?? freeId(id, new Set([...Object.keys(things), ...Object.keys(objects)]))
}

/** One of it is one row of this table, also where a year and a number together tell its rows apart. Null: a thing has the table already, its rows have no key that may bring tables together, or it only says how amounts are changed. */
export function thingOfRows(object: BusinessObject, map: Pick<MapForNumbers, 'things' | 'objects'>): MapThing | null {
  const [first, ...others] = object.key
  if (object.questions === undefined || object.rates !== undefined || first === undefined) return null
  if (object.key.some((name) => object.fields[name] === undefined || !rightsOf(object.fields[name]).includes('join'))) return null
  if (Object.values(map.things).some((thing) => Object.values(thing.in).some((part) => part.object === object.id))) return null
  const { title, state, source, owner, valid } = object
  return { id: freeThing(title, object, map), title, in: { [object.questions.connection]: { object: object.id, ...(others.length === 0 ? { key: first } : { key: object.key, join: '-' }) } }, state, source, owner, valid } as MapThing
}

/** Whether its rows are the lines of one of these tables: a part of their key leads to it, as the number of the invoice does in its lines. */
export function isLineOf({ id, key }: BusinessObject, tables: readonly string[], { links }: Pick<MapForNumbers, 'links'>): boolean {
  return Object.values(links).some(({ from, to, many }) => {
    const [line, head] = many === 'to' ? [to, from] : [from, to]
    return line.object === id && head.object !== undefined && head.object !== id && tables.includes(head.object) && (line.fields ?? []).some((name) => key.includes(name))
  })
}

const TEXT = /"(?:[^"\\]|\\.)*"/g
/** Those of these things that a number names: it goes over one, or takes a field of one. */
export function thingsIn({ thing, formula, where = '', day = '', rates }: SaidNumber, things: Iterable<MapThing>): MapThing[] {
  const names = new Set([...[formula, where, day, rates?.day ?? ''].join(' ').replace(TEXT, '""').matchAll(/(?<![\w.])([a-z_]\w*)\./gi)].map(([, name]) => name))
  return [...things].filter(({ id }) => id === thing || names.has(nameOfId(id)))
}
