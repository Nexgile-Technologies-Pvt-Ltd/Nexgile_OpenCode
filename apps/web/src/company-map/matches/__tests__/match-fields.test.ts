/** ONE-3: what the form of a match finds by itself in two objects, and which fields it says may not be compared yet. */
import { expect, test } from 'bun:test'
import { closedFields, comparedIn, guessCompared, opened, withCompared } from '../match-fields'

const object = (names: readonly string[], over: Record<string, unknown> = {}) => ({ key: 'id', fields: Object.fromEntries(['id', ...names].map((name) => [name, { type: 'string', title: '' }])), ...over })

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

test('opens fields for joining and for nothing else', () => {
  const list = { title: 'Client', key: 'id', fields: { id: { agents_may: ['show', 'join'] }, name: { type: 'string', agents_may: ['show'] }, street: { personal: true, agents_may: 'never' }, town: { title: 'Town' } } }
  const open = opened(list, ['name', 'street', 'town', 'id', 'gone'])
  // what nothing might touch is compared now, and never shown
  expect(open).toEqual({ title: 'Client', key: 'id', fields: {
    id: { agents_may: ['show', 'join'] }, name: { type: 'string', agents_may: ['show', 'join'] }, street: { personal: true, agents_may: ['join'] }, town: { title: 'Town', agents_may: ['join'] },
  } })
  const content = { from: { object: 'a' }, to: { object: 'a' }, compare: [{ as: 'street', from: ['name', 'street', 'town'], to: ['id'] }] }
  expect([list, open].map((object) => closedFields(content, new Map([['object/a', object]])).length)).toEqual([3, 0])
})
