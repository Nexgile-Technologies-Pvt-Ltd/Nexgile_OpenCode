/**
 * What tables and columns are called in the question to a model about numbers, and back (DRF-2, docs/cloud/company-map-drafts.md). A model writes `order.entered_on` rightly and `VBAK.ERDAT` only now
 * and then, so each has its title as its name, where it has one. What the answer says is put back into the names of the map.
 */
import { isKeptWord } from '@nexgile/agent-spec/expr'
import { fieldOfThing, nameOfId, namesInText, type MapForNumbers } from '@nexgile/agent-spec/meanings'
import { leadingPart, type BusinessObject, type MapThing, type ObjectField } from '@nexgile/agent-spec/schema'
import type { SaidNumber } from '../../from-queries/index.ts'
import { whereToday } from './back.ts'

export const isClosed = ({ agents_may: rights }: ObjectField): boolean => rights === 'never'

/** "Entered on" as somebody writes it in a formula: `entered_on`. Null: nothing of it can stand there. */
function asName(title: string | undefined): string | null {
  const name = (title ?? '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '')
  return /^[a-z][a-z0-9_]{1,40}$/.test(name) && !isKeptWord(name) ? name : null
}
/**
 * What tables and columns are called in the question: by their titles where there is one, because a model writes `order.entered_on` rightly and `VBAK.ERDAT` only now and then. What the answer says is
 * put back into the names of the map, and those of the map are understood too.
 */
export interface ShownNames {
  /** Of a thing or an object. */
  table(id: string): string
  column(object: string, field: string): string
  /** The thing or the object that is meant. */
  thing(name: string): MapThing | null
  object(name: string): BusinessObject | null
  field(object: BusinessObject, name: string): string | null
}
export function shownNames({ things, objects }: Pick<MapForNumbers, 'things' | 'objects'>): ShownNames {
  const asked = Object.values(objects).filter(({ questions }) => questions !== undefined)
  const taken = new Set([...Object.keys(things), ...Object.keys(objects)].map(nameOfId))
  const titles = Map.groupBy(asked, ({ title }) => asName(title) ?? '')
  // the table of letters can be called claim too, and then the thing has the name
  const ofThings = new Set(Object.keys(things).map(nameOfId))
  const besideThing = (name: string): string => { let own = name; while (ofThings.has(own)) own = `${own}_row`; return own }
  const tables = new Map(asked.map((object) => { const name = asName(object.title); return [object.id, name !== null && titles.get(name)!.length === 1 && !taken.has(name) ? name : besideThing(nameOfId(object.id))] as const }))
  const columns = new Map(asked.map(({ id, fields }) => {
    const named = Map.groupBy(Object.entries(fields), ([, { title }]) => asName(title) ?? '')
    return [id, new Map(Object.entries(fields).map(([field, { title }]) => { const name = asName(title); return [field, name !== null && named.get(name)!.length === 1 && !Object.hasOwn(fields, name) ? name : field] as const }))] as const
  }))
  const [tablesBack, columnsBack] = [new Map([...tables].map(([id, name]) => [name, id])), new Map([...columns].map(([id, own]) => [id, new Map([...own].map(([field, name]) => [name, field]))]))]
  // `dbo.VBAK` and `VBAK` stand beside the name in the question
  const lastOf = (table: string): string => table.replaceAll('"', '').split('.').at(-1)!.toLowerCase()
  const inSource = (name: string): string | undefined => { const own = asked.filter(({ table }) => table !== undefined && (table === name || lastOf(table) === lastOf(name))); return own.length === 1 ? own[0]!.id : undefined }
  return {
    table: (id) => tables.get(id) ?? nameOfId(id), column: (object, field) => columns.get(object)?.get(field) ?? field,
    thing: (name) => Object.values(things).find(({ id }) => nameOfId(id) === name || id === name) ?? null,
    object: (name) => { const id = tablesBack.get(name) ?? asked.find((one) => nameOfId(one.id) === name || one.id === name)?.id ?? inSource(name); return id === undefined ? null : objects[id]! },
    // `is_test_account` of a column that is called "Test account"
    field: ({ id, fields }, name) => [name, name.replace(/^is_/, '')].flatMap((one) => (Object.hasOwn(fields, one) ? one : columnsBack.get(id)?.get(one) ?? []))[0] ?? null,
  }
}

/** `object`: its columns stand without a name in front. Of a number over a thing it is the leading table, or the one that leads to this thing. */
export interface Home { thing: MapThing | null; object: BusinessObject }
export interface At { object: string; field: string; schema: ObjectField }
/** The thing and the table over which a number goes. */
export function homeIn({ thing: thingId, object: objectId }: SaidNumber, map: MapForNumbers): Home | null {
  const thing = thingId === undefined ? null : map.things[thingId] ?? null
  const object = map.objects[thing ? thing.in[leadingPart(thing)]!.object : objectId ?? '']
  return object ? { thing, object } : null
}
export const isPartOf = (thing: MapThing, { id }: BusinessObject): boolean => Object.values(thing.in).some(({ object }) => object === id)

/** The column that a name means, in the words of the map or in those of the question. */
export function fieldNamed(map: Pick<MapForNumbers, 'objects' | 'things'>, names: ShownNames, { thing, object }: Home, name: string): At | null {
  const inObject = (one: BusinessObject | null, field: string): At | null => { const own = one && names.field(one, field); return one && own !== null ? { object: one.id, field: own!, schema: one.fields[own!]! } : null }
  /** As the map calls it, or as it stands in the question: of the part that leads first. */
  const inThing = (one: MapThing, field: string): At | null => {
    const at = fieldOfThing(map, one, field)
    if (at) return inObject(map.objects[at.object]!, at.field)
    const first = leadingPart(one)
    for (const part of [first, ...Object.keys(one.in).filter((each) => each !== first)]) { const found = inObject(map.objects[one.in[part]!.object] ?? null, field); if (found) return found }
    return null
  }
  if (!name.includes('.')) return thing === null || !isPartOf(thing, object) ? inObject(object, name) : inThing(thing, name)
  const [table, column] = name.split('.') as [string, string]
  const other = names.thing(table)
  const found = (other && inThing(other, column)) ?? inObject(names.object(table), column)
  return thing === null && found?.object !== object.id ? null : found
}

/** A number of the map in the words of the question: `sum(net_amount)` over `order`, and not `sum(NETWR)`. */
export function shownSaid(map: MapForNumbers, { thing: thingId, object: objectId, formula, day, unit, ...rows }: SaidNumber): { over: string; formula: string; where: string; day: string; unit: string } {
  const names = shownNames(map)
  const where = whereToday({ ...rows, day })
  const thing = thingId === undefined ? null : map.things[thingId] ?? null
  const object = map.objects[thing ? thing.in[leadingPart(thing)]!.object : objectId ?? '']
  if (!object) return { over: '', formula, where: where ?? '', day: day ?? '', unit: unit ?? '' }
  const home: Home = { thing, object }
  const shown = (name: string): string => {
    const at = fieldNamed(map, names, home, name)
    if (!at) return name
    const column = names.column(at.object, at.field)
    if (at.object === object.id) return column
    const own = Object.values(map.things).find((one) => isPartOf(one, map.objects[at.object]!))
    return `${own ? nameOfId(own.id) : names.table(at.object)}.${column}`
  }
  const over = thing ? 'thing' as const : 'object' as const
  const all = (text: string, isFormula: boolean): string => (namesInText(text, { over, isFormula }) ?? []).toReversed().reduce((now, { name, from, isNumber }) => (isNumber ? now : `${now.slice(0, from)}${shown(name)}${now.slice(from + name.length)}`), text)
  return { over: thing ? nameOfId(thing.id) : names.table(object.id), formula: all(formula, true), where: where === undefined ? '' : all(where, false), day: day === undefined ? '' : shown(day), unit: unit ?? '' }
}
