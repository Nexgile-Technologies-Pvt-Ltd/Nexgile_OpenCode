import { expect, test } from 'bun:test'
import { stillList } from '../still-list.ts'

const one = (id: string, day: number, title = id) => ({ id, title, until: `2027-01-${String(day).padStart(2, '0')}T00:00:00.000Z` })
const told = (list: ReturnType<typeof stillList<ReturnType<typeof one>>>) => [list.entries.map(({ entry, isGone }) => `${entry.id}${isGone ? ' gone' : ''}`), list.waiting]

test('the first answer stands as it is', () => {
  expect(told(stillList([], [one('a', 1), one('b', 2)], true))).toEqual([['a', 'b'], 0])
})

test('a new entry waits, also one that would come first, and nothing moves', () => {
  expect(told(stillList([one('b', 2), one('c', 3)], [one('a', 1), one('b', 2), one('c', 3), one('d', 4)], true))).toEqual([['b', 'c'], 2])
})

test('one that is not open any more keeps its place and is marked', () => {
  expect(told(stillList([one('a', 1), one('b', 2), one('c', 3)], [one('a', 1), one('c', 3)], true))).toEqual([['a', 'b gone', 'c'], 0])
  expect(told(stillList([one('a', 1)], [], true))).toEqual([['a gone'], 0])
})

test('one that a new one has pushed over the end of the page is not called gone', () => {
  // the page holds two, and "a" came
  expect(told(stillList([one('b', 2), one('c', 3)], [one('a', 1), one('b', 2)], false))).toEqual([['b', 'c'], 1])
  // before the end of the page it would be there
  expect(told(stillList([one('b', 2), one('c', 3)], [one('c', 3), one('d', 4)], false))).toEqual([['b gone', 'c'], 1])
})

test('what the Runtime says new about an entry shows in its place', () => {
  expect(stillList([one('a', 1, 'old')], [one('a', 1, 'new')], true).entries[0]!.entry.title).toBe('new')
})
