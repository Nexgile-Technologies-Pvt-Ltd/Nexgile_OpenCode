/**
 * Where a company counts today, and what each place says (DRF-2, docs/cloud/company-map-drafts.md): a view, a procedure, a kept answer, or a question that people ask again and again. The query
 * is read as text (`from-queries`), and nothing of it is ever run to find out what it means.
 */
import { Reach, type MapForNumbers } from '@nexgile/agent-spec/meanings'
import type { BusinessObject, MapThing, ObjectField } from '@nexgile/agent-spec/schema'
import type { EntryContent } from '../../entry/entry.ts'
import type { Engine } from '../../from-models/sql/rows.ts'
import type { Note, Why } from '../../from-models/why.ts'
import { fieldForColumn } from '../../from-sql/objects.ts'
import { functionsIn } from '../../from-models/formula.ts'
import { columnName, columnsOf } from '../../from-models/tree.ts'
import { intoMap, isCurrency, numbersIn, type FoundNumber, type InMap, type MapAt, type Query, type Tables } from '../../from-queries/index.ts'
import { termsIn } from './money.ts'
import { calledIn, currencyOf, isQuantity, type Called } from './names.ts'
import type { ModelNumber } from './said.ts'
import { measureIn, type Measure } from './same.ts'

/** `paper`: a document says how it is counted. `table`: a model read it out of the tables, and nobody has written it down. */
export const PLACE_KINDS = ['view', 'procedure', 'answer', 'question', 'paper', 'table'] as const
export type PlaceKind = (typeof PLACE_KINDS)[number]

export interface CountingPlace {
  /** The same in each run: `view dbo.v_sales_month`. */
  id: string
  kind: PlaceKind
  /** The key of its source. */
  connection: string
  /** What everybody may read who sees the draft. Null for an answer or a question of somebody: its words are theirs. */
  name: string | null
  /** Null: nobody may read how it is made. */
  query: Query | null
  why?: Why
  /** The id of the kept answer. */
  answer?: string
  /** So often the same was asked. */
  times?: number
  /** The file of a document, whose name only those read who may open it. */
  file?: string
}
export interface PlaceNumber extends Called, Pick<FoundNumber, 'day' | 'period' | 'isSum' | 'by'> {
  place: CountingPlace
  column: string
  said: InMap['said']
  instead: InMap['instead']
  measure: Measure
  notes: readonly Note[]
  /** The tables of the source that are in it, by their places. */
  tables: readonly string[]
  /** Tables of which amounts are added up as they stand, whatever their currency is: nothing in the query changes them or chooses one. */
  anyCurrency: readonly string[]
  /** What a model said about it (`said.ts`). */
  model?: ModelNumber
  /** The group of a place that it says it is, although it is counted in another way. */
  means?: string
}
/** A number of a model beside those that were found. `table`: whose rows it goes through. */
export function placeOfModel(number: ModelNumber, { connection, table, paper, tables, means }: { connection: string; table: string; paper: { file: string; name: string } | null; tables: readonly string[]; means: string | null }): PlaceNumber {
  const { id, title, said, measure } = number
  const { name } = calledIn(title, null)
  return {
    place: { id: `model ${id}`, kind: paper ? 'paper' : 'table', connection, name: paper ? paper.name : table, query: null, ...(paper && { file: paper.file }) }, column: id, title, name, unit: said.unit ?? null,
    said, instead: null, measure, notes: [], tables, anyCurrency: [], day: null, period: null, isSum: false, by: [], model: number, ...(means !== null && { means }),
  }
}
export interface PlaceLeft { place: CountingPlace; /** Null: nothing of the place could be read. */ column: string | null; why: Why }
export interface ReadPlaces {
  numbers: PlaceNumber[]
  left: PlaceLeft[]
  /** The map with what these numbers need of its objects. */
  map: MapForNumbers
  /** Objects that say more now than before. */
  changed: Set<string>
  /** Things of which nobody has spoken yet, and over which some of these numbers go. */
  things: MapThing[]
}
export interface ReadingOf extends Pick<MapAt, 'ownThing'> {
  tables: Tables
  engine: Engine | null
  /** The object of the map for a table of this source. */
  objectOf(table: string): string | null
}

/** Reads all places of one source, one after the other: what the first needs of an object, the next one finds there. */
export function readPlaces(places: readonly CountingPlace[], { tables, engine, objectOf, ownThing }: ReadingOf, before: MapForNumbers): ReadPlaces {
  const result: ReadPlaces = { numbers: [], left: [], map: before, changed: new Set(), things: [] }
  const readings = places.map((place) => ({ place, reading: place.query && numbersIn(place.query, tables, engine) }))
  // one view says "EUR" and the next one only "margin"
  const usual = currencyOf(readings.flatMap(({ reading }) => reading?.columns.map(({ name }) => name) ?? []))
  for (const { place, reading } of readings) {
    if (!reading || reading.refused) { result.left.push({ place, column: null, why: reading?.refused ?? place.why ?? { code: 'not_readable' } }); continue }
    for (const one of reading.columns) {
      if (one.is === 'left') result.left.push({ place, column: one.name, why: one.why })
      if (one.is !== 'number') continue
      // what somebody asked about one customer is their question, and no number of the company
      if (place.name === null && isAboutOne(one.number, result.map, objectOf)) continue
      const called = calledIn(one.name, place.name)
      const into = called.unit !== null && /^[A-Z]{3}$/.test(called.unit) ? called.unit : usual
      const told = intoMap(one.number, { map: result.map, objectOf, into, ...(ownThing && { ownThing }) })
      if (!told.ok) { result.left.push({ place, column: one.name, why: told.why }); continue }
      const map = told.objects.length === 0 && !told.thing ? result.map
        : { ...result.map, objects: { ...result.map.objects, ...Object.fromEntries(told.objects.map((object) => [object.id, object])) }, ...(told.thing && { things: { ...result.map.things, [told.thing.id]: told.thing } }) }
      const measure = measureIn(told.said, map, new Reach(map))
      if (!measure) { result.left.push({ place, column: one.name, why: { code: 'does_not_fit' } }); continue }
      result.map = map
      for (const { id } of told.objects) result.changed.add(id)
      if (told.thing) result.things.push(told.thing)
      const { day, period, isSum, by, notes, tables: used } = one.number
      const unit = told.said.unit ?? called.unit
      result.numbers.push({ place, column: one.name, ...called, unit, said: { ...told.said, ...(unit !== null && { unit }) }, instead: told.instead, measure, day, period, isSum, by, notes, tables: used, anyCurrency: told.isRated ? [] : anyCurrencyIn(one.number) })
    }
  }
  return result
}

function isAboutOne({ where }: FoundNumber, { objects, links }: MapForNumbers, objectOf: ReadingOf['objectOf']): boolean {
  return columnsOf(where).some(({ table, field }) => {
    const id = objectOf(table)
    const object = id === null ? undefined : objects[id]
    const name = object && fieldForColumn(object as unknown as EntryContent, field)
    if (!object || !name) return false
    return object.key.includes(name) || object.fields[name]?.personal === true || Object.values(links).some(({ from, to }) => [from, to].some((end) => end.object === id && end.fields?.includes(name)))
  })
}
function anyCurrencyIn({ formula, where, rates }: FoundNumber): string[] {
  if (rates) return []
  // net * kurs is in the company's own currency, whatever that of its row is
  const asTheyStand = termsIn(formula, { nameIn: columnName, columnOf: ({ field }) => field }).flatMap(({ columns, rates: taken }) => (taken.length > 0 ? [] : columns))
  const added = [...asTheyStand, ...functionsIn(formula).flatMap(({ name, args }) => (name === 'min' || name === 'max' ? columnsOf(args[0] ?? null) : []))].filter(({ field }) => !isQuantity(field))
  const chosen = new Set(columnsOf(where).filter(({ field }) => isCurrency(field)).map(({ table }) => table))
  return [...new Set(added.map(({ table }) => table))].filter((table) => !chosen.has(table))
}

/** An entry of the map with what numbers need of it: what may be added up, which column has the currency, and the table of rates. Its words and everything else stay. */
export function withNeeds(content: EntryContent, object: BusinessObject): EntryContent {
  const fields = content.fields as Record<string, ObjectField>
  const changed = Object.fromEntries(Object.entries(fields).map(([name, field]): [string, ObjectField] => {
    const after = object.fields[name] as (ObjectField & { currency_field?: string }) | undefined
    if (!after) return [name, field]
    return [name, { ...field, ...(after.agents_may !== undefined && { agents_may: after.agents_may }), ...(after.currency_field !== undefined && { currency_field: after.currency_field }) } as ObjectField]
  }))
  return { ...content, fields: changed, ...(object.rates !== undefined && { rates: object.rates }) }
}
