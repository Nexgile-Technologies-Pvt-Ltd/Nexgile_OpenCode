/** In what the quantities of a source are counted: what stands beside them, in their comments and in their names, and what nobody says. */
import { describe, expect, test } from 'bun:test'
import { withPeoplesWords } from '../../entry/asked.ts'
import { EMPTY_MAP } from '../../entry/index.ts'
import { answers, draftsOf, fileOf, group, object, read } from '../../from-openapi/__tests__/api.ts'
import { memoryDatabase, table } from '../../from-sql/__tests__/memory-database.ts'
import { draftFromDatabase, placeDrafts } from '../../from-sql/index.ts'
import { unitSaid, unitsIn } from '../units.ts'

const number = (more: object = {}) => ({ type: 'string', format: 'decimal', ...more })
const text = (more: object = {}) => ({ type: 'string', ...more })

test('the words that somebody has written about a number', () => {
  const said = {
    'Weight in kg': 'kg', 'Net weight (kg)': 'kg', 'Gewicht in Kilogramm': 'kg', 'Poids en kilogrammes': 'kg', 'Peso en kg, sin el palet': 'kg', 'Menge in Litern': null, 'Volume in litres': 'l', 'Length [mm]': 'mm', 'in Tonnen': 't',
    'Verbrauch in kWh': 'kWh', 'Output (MWh)': 'MWh', 'Fläche in m²': 'm²', 'size in square metres': 'm²', 'Distance in Kilometern': null,
  }
  expect(Object.fromEntries(Object.keys(said).map((one) => [one, unitSaid(one)]))).toEqual(said)
  for (const nothing of ['', 'Weight', 'The price in EUR per kg', 'in kg per box', 'in kg/m', 'Density (kg/m³)', 'In grams or in kilograms', 'In gear', 'in total', 'en la tienda', 'How many are in a box']) expect([nothing, unitSaid(nothing)]).toEqual([nothing, null])
})

describe('the numbers of a table', () => {
  test('have their unit beside them, in their comment or in their name', () => {
    expect(unitsIn({ quantity: { type: 'integer' }, uom: text(), weight: number({ description: 'Gross, in kg.' }), height_cm: number(), price: number({ currency: 'EUR' }), unit_price: number(), rate: number(), name: text() })).toEqual({
      units: { quantity: { unit_field: 'uom' }, weight: { unit: 'kg' }, height_cm: { unit: 'cm' } }, guess: null,
    })
    // what somebody has written about it counts more than its name
    expect(unitsIn({ weight_kg: number({ description: 'Despite its name it is in grams.' }) }).units).toEqual({ weight_kg: { unit: 'g' } })
    // a price in euros for a kilogram, a number whose unit somebody has said, and a text
    expect(unitsIn({ price_kg: number({ description: 'Price (kg)' }), amount: { type: 'integer', unit: 'boxes' }, size_kg: text() }).units).toEqual({})
  })
  test('the column with the units is one only when units stand in it', () => {
    const fields = { quantity: number(), unit: text() }
    const of = (values?: string[]) => unitsIn(fields, undefined, (name) => (name === 'unit' ? values : undefined))
    expect([of(), of(['KG', 'ST']), of(['Sales', 'Service'])].map(({ units }) => units)).toEqual([{ quantity: { unit_field: 'unit' } }, { quantity: { unit_field: 'unit' } }, {}])
    expect(unitsIn({ quantity: number(), unit: text({ enum: ['kg', 'box'] }) }).units).toEqual({ quantity: { unit_field: 'unit' } })
  })
  test('where every row has the same unit it is the one of the number, and a person is asked', () => {
    expect(unitsIn({ MENGE: number(), LABST: number(), MEINS: text() }, undefined, (name) => (name === 'MEINS' ? ['ST'] : undefined))).toEqual({
      units: { MENGE: { unit: 'ST' }, LABST: { unit: 'ST' } },
      guess: { value: { MENGE: 'ST', LABST: 'ST' }, text: 'Is everything in "MENGE" and "LABST" counted in ST?', reason: 'Nothing else is in "MEINS" today. If that can change, name the field with the unit of each row instead: then nobody adds up several units.' },
    })
  })
})

describe('a draft', () => {
  const row = (id: number, uom: string) => ({ id, qty: id, uom, weight: id })
  test('from a database has the units, and where only one is there it asks', async () => {
    const tables = [
      table('shop.lines', { id: 'integer', qty: 'decimal', uom: 'text(3)', weight: 'decimal' }, { primaryKey: ['id'], comments: { weight: 'Weight of the line in kg' }, data: [row(1, 'KG'), row(2, 'ST'), row(3, 'ST')] }),
      table('shop.stock', { id: 'integer', qty: 'decimal', uom: 'text(3)' }, { primaryKey: ['id'], data: [row(1, 'ST'), row(2, 'ST')].map(({ weight: _, ...rest }) => rest) }),
    ]
    const reader = memoryDatabase(tables)
    const drafts = await draftFromDatabase({ reader, tables: tables.map(({ schema, name }) => ({ schema, name })), questions: true, exampleValues: true })
    const { map } = await placeDrafts(EMPTY_MAP, reader, drafts, { kind: 'program', name: 'from-sql' }, '2027-01-02T00:00:00Z', { ask: 'warehouse' })
    const of = (at: string) => { const { content, open } = map.entries.find(({ kind, content }) => kind === 'object' && content.table === at)!; return [content.fields, (open ?? []).filter(({ code }) => code === 'unit')] as const }
    expect(of('shop.lines')).toEqual([expect.objectContaining({ qty: expect.objectContaining({ unit_field: 'uom' }), weight: expect.objectContaining({ unit: 'kg' }) }), []])
    expect(of('shop.stock')).toEqual([expect.objectContaining({ qty: expect.objectContaining({ unit: 'ST' }) }), [expect.objectContaining({ kind: 'guess', field: 'fields', risk: 'middle', value: { qty: 'ST' } })]])
  })
  test('from the description of a service has them in the thing, and the answer of the call stays as it was', async () => {
    const drafts = await draftsOf(fileOf({ '/shipments/{id}': { get: answers(group({ id: { type: 'string' }, weight: { type: 'number', description: 'Weight in kg' }, quantity: { type: 'integer' }, uom: { type: 'string' } })) } }))
    expect(object(drafts, 'shipment')!.fields).toMatchObject({ weight: { unit: 'kg' }, quantity: { unit_field: 'uom' } })
    expect(JSON.stringify(read(drafts, 'GET /shipments/{id}').output)).not.toMatch(/"unit(_field)?"/)
  })
  test('that is made again leaves what people have said about it, also where they call the column something else', () => {
    const entry = (fields: object) => ({ id: 'order', questions: { connection: 'erp', rows: [] }, fields }) as never
    const qty = (found: object, known: object, holder = {}) => {
      const { unit, unit_field } = (withPeoplesWords(entry({ qty: number(found), MEINS: text() }), entry({ qty: number(known), ...holder })).fields as { qty: { unit?: string; unit_field?: string } }).qty
      return unit ?? unit_field
    }
    expect([qty({}, { unit: 'kg' }), qty({ unit_field: 'MEINS' }, { unit: 'kg' }), qty({ unit_field: 'MEINS' }, {}), qty({}, {}), qty({}, { unit_field: 'material.unit' })]).toEqual(['kg', 'kg', 'MEINS', undefined, 'material.unit'])
    expect(qty({}, { unit_field: 'unit' }, { unit: text({ column: 'MEINS' }) })).toBe('MEINS')
    // numbers of the company can be made of a column that is added up already: only people change what it is
    expect(qty({ unit_field: 'MEINS' }, { agents_may: ['show', 'add_up'] })).toBeUndefined()
  })
})
