import { expect, test } from 'bun:test'
import { likeWords, numberSought } from '../like-words.ts'

test('every word on its own, without the marks around it', () => {
  expect(likeWords('geo errors')).toBe('{"%geo%","%errors%"}')
  expect(likeWords('  Checkout:   Tasks ')).toBe('{"%Checkout%","%Tasks%"}')
  expect(likeWords('Returns (feature)')).toBe('{"%Returns%","%feature%"}')
})

test("signs of a pattern, quotes and backslashes are a word's own characters", () => {
  expect(likeWords('100%_')).toBe('{"%100\\\\%\\\\_%"}')
  expect(likeWords('Shop\\Admin "x"')).toBe('{"%Shop\\\\\\\\Admin%","%\\"x\\"%"}')
  expect(likeWords('(')).toBe('{"%(%"}')
})

test('a NUL is left out: the database refuses a text that has one', () => {
  expect(likeWords('geo\0 errors')).toBe('{"%geo%","%errors%"}')
  expect(likeWords('\0')).toBe('{"%%"}')
})

test('a key or its number', () => {
  expect(['OP-12', 'op-12', ' 12 ', '#12'].map((q) => numberSought(q, 'OP'))).toEqual([12, 12, 12, 12])
  expect(['CR-12', 'OP-', 'OP-0', '012', '12 days', 'OP-12 export', '1234567890', ''].map((q) => numberSought(q, 'OP'))).toEqual(Array(8).fill(null))
})
