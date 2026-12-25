import { expect, test } from 'bun:test'
import { likeWords } from '../like-words.ts'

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
