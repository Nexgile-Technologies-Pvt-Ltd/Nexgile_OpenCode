import { expect, test } from 'bun:test'
import { NO_GROUP, shownPlaces } from '../hidden.ts'

const shown = (sizes: Record<string, number>) => Object.fromEntries(shownPlaces(Object.entries(sizes).map(([place, people]) => ({ place, people }))))

test('a group of four has no numbers, one of five has', () => {
  expect(shown({ a: 5, b: 4, c: 1 })).toEqual({ a: 'shown', b: 'small', c: 'small' })
  expect(shown({ a: 5, b: 6 })).toEqual({ a: 'shown', b: 'shown' })
})
test('one small group alone would be the rest of all: the next smallest is hidden with it', () => {
  expect(shown({ shop: 12, data: 8, design: 4 })).toEqual({ shop: 'shown', data: 'covers', design: 'small' })
  expect(shown({ shop: 12, data: 8, design: 4, other: 1 })).toEqual({ shop: 'shown', data: 'shown', design: 'small', other: 'small' })
})
test('until five people are together, or nobody is left', () => {
  expect(shown({ a: 1, b: 5 })).toEqual({ a: 'small', b: 'covers' })
  expect(shown({ a: 1, b: 2 })).toEqual({ a: 'small', b: 'small' })
})
test('people in no group are treated as one group; when nobody is, what stands there is nobody’s', () => {
  expect(shown({ a: 9, [NO_GROUP]: 3 })).toEqual({ a: 'covers', [NO_GROUP]: 'small' })
  expect(shown({ a: 9, [NO_GROUP]: 0 })).toEqual({ a: 'shown', [NO_GROUP]: 'shown' })
})
test('a group of which nobody knows how many it had is hidden', () => {
  expect(shown({ a: 9, gone: 0, b: 7 })).toEqual({ a: 'shown', gone: 'small', b: 'covers' })
})
test('the order in which they come changes nothing', () => {
  expect(shown({ y: 6, x: 6, s: 2 })).toEqual(shown({ s: 2, x: 6, y: 6 }))
})
