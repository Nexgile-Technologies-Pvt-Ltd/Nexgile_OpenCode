import { expect, test } from 'bun:test'
import { FIELDS } from '../fields.ts'
import { matchRow, placesOf } from '../row.ts'

const at: Partial<Record<(typeof FIELDS)[number], number[]>> = { name: [1, 2], street: [3, 4], phone: [5, 6], mail: [7] }
const places = placesOf((field) => at[field] ?? [])
const row = (...values: Array<string | null>): Record<string, string | null> => {
  const [key, ...fields] = matchRow('7', ['7', ...values], places)
  return { key: key!, ...Object.fromEntries(FIELDS.flatMap((field, n) => (fields[n] === null ? [] : [[field, fields[n]!]]))) }
}

test('several columns of a name or a street are one text, and phones and addresses stay apart', () => {
  expect(row('Lamp', 'House Ltd', 'High Street', '12', '+44 1', '+44 2', 'a@lamp.test')).toEqual({ key: '7', name: 'Lamp House Ltd', street: 'High Street 12', phone: '+44 1, +44 2', mail: 'a@lamp.test' })
})
test('what is empty, or only spaces, is left out, and nothing comes in its place', () => {
  expect(row(' Lamp ', null, '   ', '', null, '+44 2', null)).toEqual({ key: '7', name: 'Lamp', phone: '+44 2' })
  expect(matchRow('7', ['7'], places)).toEqual(['7', ...FIELDS.map(() => null)])
})
test('a text that is too long for a name is none', () => {
  expect(row('x'.repeat(1_000), null, null, null, null, null, null)['name']).toHaveLength(1_000)
  expect(row('x'.repeat(1_001), null, null, null, null, null, null)).toEqual({ key: '7' })
})
