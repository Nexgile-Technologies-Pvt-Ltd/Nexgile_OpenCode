/** ONE-3: what the form of a match finds by itself in two objects, and which fields it says may not be compared yet. */
import { expect, test } from 'bun:test'
import { closedFields, comparedIn, guessCompared, guessFields, withCompared } from '../match-fields'

const object = (names: readonly string[], over: Record<string, unknown> = {}) => ({ key: 'id', fields: Object.fromEntries(['id', ...names].map((name) => [name, { type: 'string', title: '' }])), ...over })

test('finds who it is and where they live, whatever the table calls it', () => {
  expect(guessFields(object(['name', 'street', 'postal_code', 'town', 'country', 'phone', 'mail', 'born', 'vat']))).toEqual({
    name: ['name'], street: ['street'], postalCode: ['postal_code'], town: ['town'], country: ['country'], phone: ['phone'], mail: ['mail'], born: ['born'], number: ['vat'],
  })
  // a CRM
  expect(guessFields(object(['Name', 'BillingStreet', 'BillingCity', 'BillingPostalCode', 'BillingCountry', 'Phone', 'OwnerId', 'Website']))).toEqual({
    name: ['Name'], street: ['BillingStreet'], town: ['BillingCity'], postalCode: ['BillingPostalCode'], country: ['BillingCountry'], phone: ['Phone'],
  })
  // an ERP
  expect(guessFields(object(['NAME1', 'NAME2', 'STRAS', 'PSTLZ', 'ORT01', 'LAND1', 'TELF1', 'STCEG', 'ERDAT'], { key: 'id' }))).toEqual({
    name: ['NAME1', 'NAME2'], street: ['STRAS'], postalCode: ['PSTLZ'], town: ['ORT01'], country: ['LAND1'], phone: ['TELF1'], number: ['STCEG'],
  })
  // people, in German
  expect(guessFields(object(['vorname', 'nachname', 'strasse', 'hausnummer', 'plz', 'ort', 'telefonNr', 'email', 'geburtsdatum']))).toEqual({
    name: ['vorname', 'nachname'], street: ['strasse', 'hausnummer'], postalCode: ['plz'], town: ['ort'], mail: ['email'], born: ['geburtsdatum'],
  })
})

test('takes the words of people before those of the table, never the key, and no field twice', () => {
  const said = { key: 'customer_name', fields: { customer_name: { title: 'Name' }, f1: { title: 'Firma' }, f2: { title: 'E-Mail address' }, f3: { title: 'Address' }, microphone: {}, filename: {} } }
  expect(guessFields(said)).toEqual({ name: ['f1'], mail: ['f2'], street: ['f3'] })
  expect(guessFields({})).toEqual({})
})

test('compares what both have, in the order of a record', () => {
  const both = guessCompared(object(['phone', 'name', 'plz']), object(['name', 'postcode', 'mail']))
  expect(both).toEqual([{ as: 'name', from: ['name'], to: ['name'] }, { as: 'postalCode', from: ['plz'], to: ['postcode'] }])
  const content = withCompared({ title: 'x' }, [...both].reverse())
  expect(content).toEqual({ title: 'x', compare: both })
  expect(comparedIn({ compare: [...both, { as: 'shoe size', from: ['a'], to: ['b'] }, null, 'name'] })).toEqual(both)
})

test('names each field that the map does not open for joining, once', () => {
  const read = new Map([
    ['object/a', { fields: { name: { title: 'Name', agents_may: ['show', 'join'] }, phone: { title: 'Phone', agents_may: ['show'] }, mail: { agents_may: 'never' }, town: { title: 'Town' } } }],
    ['object/b', { fields: { name: { agents_may: ['join'] }, phone: { agents_may: ['join'] } } }],
  ])
  const content = { from: { object: 'a' }, to: { object: 'b' }, compare: [{ as: 'name', from: ['name'], to: ['name'] }, { as: 'phone', from: ['phone'], to: ['phone'] }, { as: 'mail', from: ['mail', 'mail'], to: ['name'] }, { as: 'town', from: ['town', 'gone'], to: ['name'] }] }
  expect(closedFields(content, read)).toEqual([{ object: 'a', field: 'phone', title: 'Phone' }, { object: 'a', field: 'mail', title: 'mail' }, { object: 'a', field: 'town', title: 'Town' }])
  expect(closedFields(content, new Map())).toEqual([])
})
