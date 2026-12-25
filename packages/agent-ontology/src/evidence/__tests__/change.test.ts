/** What a look adds to the facts that an entry is compared with. */
import { expect, test } from 'bun:test'
import { UNKNOWN, withNew, type Fact, type Facts } from '../index.ts'

const fact = (sort: string, more: Partial<Fact> = {}): Fact => ({ what: 'x', sort, ...more })

test('nothing new is null, whatever else is there or not there', () => {
  const before: Facts = { a: fact('text', { names: { id: 'text' } }), b: fact('text') }
  expect(withNew(before, before)).toBeNull()
  expect(withNew(before, { a: before.a! })).toBeNull()
  // what the source does not say today was known before
  expect(withNew(before, { ...before, b: fact(UNKNOWN) })).toBeNull()
  // a name that is gone stays known, or its place would be offered to a new one
  expect(withNew(before, { ...before, a: fact('text', { names: {} }) })).toBeNull()
})

test('a part that is seen for the first time, and new names beside one that was there', () => {
  const before: Facts = { a: fact('table', { names: { id: 'text' }, says: { words: 'Old' } }) }
  expect(withNew(before, { ...before, b: fact('text') })).toEqual({ ...before, b: fact('text') })
  expect(withNew(before, { a: fact('table', { names: { id: 'text', note: 'text' }, says: { words: 'New' } }) })).toEqual({ a: fact('table', { names: { id: 'text', note: 'text' }, says: { words: 'Old' } }) })
  expect(before).toEqual({ a: fact('table', { names: { id: 'text' }, says: { words: 'Old' } }) })
})
