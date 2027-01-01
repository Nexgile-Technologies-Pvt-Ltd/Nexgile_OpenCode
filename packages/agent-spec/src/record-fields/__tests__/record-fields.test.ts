/** Which fields of a table say who somebody is (ONE-3, USE-11), from what the fields are called. */
import { expect, test } from 'bun:test'
import { guessFields } from '../index.ts'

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

test('a street is read together with the number of its house, and with no other number', () => {
  const fields = (names: Record<string, string>) => guessFields({ key: 'id', fields: Object.fromEntries(Object.entries(names).map(([name, title]) => [name, { title }])) }).street
  expect(fields({ street: '', number: '' })).toEqual(['street', 'number'])
  expect(fields({ street: '', house_number: '' })).toEqual(['street', 'house_number'])
  expect(fields({ ref: 'Customer number', street: '' })).toEqual(['street'])
  expect(fields({ street: 'Street', phone_number: '', account_number: 'Account number' })).toEqual(['street'])
})
