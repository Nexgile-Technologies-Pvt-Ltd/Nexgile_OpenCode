import { expect, test } from 'bun:test'
import { type ComesOfIt, shownBefore, ShownBeforeView } from '../index.ts'

const letters = (count: number, text = 'Dear you.'): ComesOfIt => ({ parts: Array.from({ length: count }, (_, at) => ({ to: `Person ${at + 1}`, title: 'Your offer', text })), people: count })

test('what is not there is said as nothing, and what only the function needs is not shown', () => {
  const view = shownBefore({ parts: [{ to: 'Kim', text: 'Hello', files: ['f-1'], raw: { html: '<p>Hello</p>' } }], people: 1 } as ComesOfIt)
  expect(view).toEqual({ as: null, parts: [{ to: 'Kim', title: null, text: 'Hello', files: ['f-1'] }], others: [], people: 1, records: null, leftOut: [], facts: [] })
  expect(ShownBeforeView.parse(view)).toEqual(view)
  expect(shownBefore({ as: { name: 'Acme lamps', handle: '@acme-lamps' }, parts: [], leftOut: [{ name: 'Lee', why: 'wants_none' }], facts: [{ kind: 'at', value: '2027-01-21T09:00:00Z' }] })).toMatchObject({ as: { name: 'Acme lamps', handle: '@acme-lamps' }, leftOut: [{ name: 'Lee', why: 'wants_none' }], facts: [{ kind: 'at', value: '2027-01-21T09:00:00Z' }] })
})

test('of many letters the first ones are whole, and of the others everybody reads who gets them', () => {
  const view = shownBefore(letters(200))
  expect([view.parts.length, view.others.length, view.others[0], view.people]).toEqual([20, 180, 'Person 21', 200])
  expect(shownBefore(letters(20)).others).toEqual([])
  // long ones are fewer, and one is always there as a whole
  const long = shownBefore(letters(5, 'x'.repeat(90_000)))
  expect([long.parts.length, long.others.length]).toEqual([2, 3])
  expect(shownBefore(letters(2, 'x'.repeat(300_000))).parts).toHaveLength(1)
})

test('a list of records has no text, so all of them stand there', () => {
  expect(shownBefore({ parts: Array.from({ length: 200 }, (_, at) => ({ to: `Account ${at}` })), records: 200 }).parts).toHaveLength(200)
})
