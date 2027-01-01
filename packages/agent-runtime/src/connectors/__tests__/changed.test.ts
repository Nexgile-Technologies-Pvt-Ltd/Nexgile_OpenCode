/** A system that is another one than on the day when the package was made (#2215): what whoever reads the run finds out from its first answer. */
import { describe, expect, test } from 'bun:test'
import type { Json, JsonObject } from '../../contracts/index.ts'
import type { CallFailure } from '../failure.ts'
import { fitted, outputSchemaOf } from '../output.ts'

const text = (more: JsonObject = {}): JsonObject => ({ type: 'string', ...more })
const object = (properties: JsonObject, required: string[] = []): JsonObject => ({ type: 'object', properties, required })
const amount = text({ format: 'decimal', sent_as: 'number' })
const CUSTOMER = object({ id: text(), status: text({ enum: ['open', 'paid'] }), creditLimit: amount, days: { type: 'integer' }, lines: { type: 'array', items: object({ sku: text(), unitPrice: amount }, ['sku']) } }, ['id', 'status'])
const FIRST_DAY: JsonObject = { id: 'a', status: 'open', creditLimit: 500.5, days: 3, lines: [{ sku: 'x', unitPrice: 1.5 }] }
const LIST: JsonObject = { type: 'array', items: object({ id: text() }, ['id']) }

function answer(value: Json, schema = CUSTOMER): { output?: Json; notes?: string[]; no?: string } {
  const notes: string[] = []
  try {
    return { output: fitted(outputSchemaOf(schema), value, 'the ERP', notes), notes }
  } catch (error) {
    return { no: (error as CallFailure).message.replace('The answer of the ERP does not fit the output that the package names: ', '') }
  }
}
const without = (name: string, more: JsonObject): JsonObject => Object.fromEntries([...Object.entries(FIRST_DAY).filter(([one]) => one !== name), ...Object.entries(more)])

describe('a field has another name', () => {
  test('one that has to be there: the answer is refused, and the message has the new name when only its letters are others', () => {
    expect(answer(without('id', { ID: 'a' }))).toEqual({ no: '"id" is missing. It has "ID", which the package does not name: perhaps the system calls it so now.' })
    // another word can be anything, also the name of a person by which a system keeps its list
    expect(answer(without('id', { 'Ada Lovelace': 'a' }))).toEqual({ no: '"id" is missing.' })
  })

  test('one that may be missing: the answer fits, and a note says what stands in its place, once for all rows', () => {
    expect(answer(FIRST_DAY)).toMatchObject({ notes: [] })
    const { output, notes } = answer(without('creditLimit', { credit_limit: 500.5, lines: [{ sku: 'x', 'Unit-Price': 1.5 }, { sku: 'y', 'Unit-Price': 2 }] }))
    expect(output).toEqual({ id: 'a', status: 'open', days: 3, lines: [{ sku: 'x' }, { sku: 'y' }] })
    expect(notes).toEqual([
      '"creditLimit" is not in this answer. It has "credit_limit", which the package does not name: perhaps the system calls it so now.',
      '"lines[].unitPrice" is not in this answer. It has "Unit-Price", which the package does not name: perhaps the system calls it so now.',
    ])
  })

  test('a name that only sounds alike, is a field of the package, or holds more than letters says nothing', () => {
    const both = object({ creditLimit: amount, credit_limit: amount })
    expect(answer({ credit_limit: 1 }, both).notes).toEqual([])
    for (const name of ['creditLimits', 'credit', 'c\nr e d i t Limit', `credit${'_'.repeat(40)}limit`]) expect({ name, notes: answer(without('creditLimit', { [name]: 1 })).notes }).toEqual({ name, notes: [] })
  })
})

test('a value is of another kind, or has one more possible value: the message says what the package names, and never the value', () => {
  expect(answer(without('days', { days: '3 days of Ada' }))).toEqual({ no: '"days" is of another kind: the package names a whole number, and it came as a text.' })
  expect(answer(without('creditLimit', { creditLimit: null })).no).toMatch(/^"creditLimit" has nothing in it \(null\).*"nullable: true" in the output lets it through\.$/)
  expect(answer(without('status', { status: 'blocked because of Ada' }))).toEqual({ no: '"status" has a value that is not possible there: it is none of "open", "paid", which the package names.' })
  expect(answer(without('status', { status: 'OPEN' }))).toEqual({ no: '"status" has a value that is not possible there: it is "open" in other letters, and the package names "open", "paid".' })
  const many = object({ x: text({ enum: Array.from({ length: 50 }, (_, at) => `v${at}`) }) })
  expect(answer({ x: 'Ada' }, many).no).toMatch(/none of "v0", .*"v11", …, which/)
  for (const [field, value, said] of [
    [text({ format: 'date' }), '31.01.2027', 'a day such as "2027-01-31"'], [text({ format: 'date-time' }), '2027-01-31 09:00', 'a time with its zone such as "2027-01-31T09:00:00Z"'],
    [{ type: 'integer', minimum: 1, maximum: 5 }, 9, 'at least 1, at most 5'], [text({ maxLength: 3 }), 'Ada Lovelace', 'at most 3 characters'],
  ] as Array<[JsonObject, Json, string]>) expect(answer({ x: value }, object({ x: field }))).toEqual({ no: `"x" has a value that is not possible there: the package names ${said}.` })
})

describe('the answer comes in an envelope', () => {
  test('one record, and a list: the message says where it lies now', () => {
    const now = (name: string) => `What the package names lies in "${name}" of the answer: perhaps the system puts it there now.`
    expect(answer({ data: FIRST_DAY })).toEqual({ no: `"id" is missing. ${now('data')}` })
    expect(answer({ items: [{ id: 'a' }], next: null }, LIST)).toEqual({ no: `it is of another kind: the package names a list, and it came as a group of fields. ${now('items')}` })
    expect(answer({ items: [] }, LIST).no).toContain(now('items'))
  })

  test('nothing has to be there: an empty record is no good answer without a word', () => {
    const loose = object({ name: text(), phone: text() })
    expect(answer({ data: { name: 'Ada' } }, loose)).toEqual({ output: {}, notes: ['Nothing that the package names is in this answer. It lies in "data": perhaps the system puts it there now.'] })
    expect(answer({}, loose)).toEqual({ output: {}, notes: [] })
    expect(answer({ name: 'Ada', data: { name: 'Bo' } }, loose).notes).toEqual([])
  })

  test('the name of an envelope that nobody knows, and one that holds something else, are not said', () => {
    expect(answer({ 'Ada Lovelace': FIRST_DAY })).toEqual({ no: '"id" is missing.' })
    for (const inside of [[], 'x', null, { other: 1 }, { ...FIRST_DAY, status: 'new' }] as Json[]) expect(answer({ data: inside })).toEqual({ no: '"id" is missing.' })
    expect(answer([FIRST_DAY])).toEqual({ no: 'it is of another kind: the package names a group of fields, and it came as a list.' })
  })
})

test('a list of 50,000 rows is looked at in a moment', () => {
  const rows = Array.from({ length: 50_000 }, (_, at) => ({ sku: `s${at}`, unit_price: 1 }))
  const before = performance.now()
  expect(answer({ ...FIRST_DAY, lines: rows }).notes).toHaveLength(1)
  expect(performance.now() - before).toBeLessThan(1_000)
})
