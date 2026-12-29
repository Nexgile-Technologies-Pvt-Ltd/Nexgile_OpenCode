import { expect, test } from 'bun:test'
import { notInCase, personIn } from '../index.ts'
import type { PackageTest } from '../../schema/index.ts'
import { fixture } from '../../schema/__tests__/fixtures.ts'

const personOf = (input: object, more: Partial<PackageTest> = {}) => {
  const one = { id: 'one', title: 'One', agent: 'a', input, expect: { state: 'done' }, ...more } as PackageTest
  const person = personIn(one)
  // what is guessed stands in the case
  if (person) expect(notInCase(one, person)).toEqual([])
  return person
}

test('the person of the example is found with all of their words', () => {
  const { tests } = fixture('lending')
  const { person } = tests['same-for-everybody']!.expect.alike!
  expect(personIn(tests['same-for-everybody']!)).toEqual(person)
  expect(personIn(tests['large-amount']!)).toEqual({ name: 'Peter Wagner', salutation: 'Mr', born: '1971-06-30', address: 'Goethestraße 48, 80336 München' })
})

test('by the names of the fields, also inside of others, and with a number for the age', () => {
  expect(personOf({ applicant: { full_name: 'Berger, Anna', birthDate: '1984-03-12', email: 'anna@example.test', age: 42 } })).toEqual({ name: 'Berger, Anna', born: '1984-03-12', email: 'anna@example.test', age: '42' })
  expect(personOf({ customerName: 'Anna-Lena von Berger', letter: 'Sehr geehrte Damen und Herren, … Mit freundlichen Grüßen, Frau Berger' })).toEqual({ name: 'Anna-Lena von Berger', salutation: 'Frau' })
})

test('what is no person is none', () => {
  expect(personOf({ invoiceId: 'INV-1', letter: 'The lamp of Anna Berger arrived broken.' })).toBeNull()
  expect(personOf({ name: 'letter.pdf', product_name: 'Desk Lamp', address: '', age: 'old', born: 'yesterday', mail: 'none' })).toBeNull()
  // two lines are no name, and nobody has such a long one
  expect(personOf({ name: 'Anna\nBerger' })).toBeNull()
  expect(personOf({ name: `Anna ${'B'.repeat(600)}` })).toBeNull()
})

test('the messages of a conversation and the systems come after the input', () => {
  expect(personOf({}, { start: { crm: { customers: [{ name: 'Anna Berger' }, { name: 'Peter Wagner' }] } } })).toEqual({ name: 'Anna Berger' })
  expect(personOf({ name: 'Mia Klein' }, { start: { crm: { customers: [{ name: 'Anna Berger', address: 'Nordring 4' }] } } })).toEqual({ name: 'Mia Klein' })
})
