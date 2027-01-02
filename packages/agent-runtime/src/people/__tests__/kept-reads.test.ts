import { expect, test } from 'bun:test'
import { KeptReads } from '../kept-reads.ts'

test('what was asked for longest ago goes first, and there is never more than fits', () => {
  const kept = new KeptReads<string>(10)
  kept.keep('a', 'A', 4)
  kept.keep('b', 'B', 4)
  expect(kept.of('a')).toBe('A')
  kept.keep('c', 'C', 4)
  expect(['a', 'b', 'c'].map((key) => kept.of(key))).toEqual(['A', undefined, 'C'])
  // all of the room for one
  kept.keep('d', 'D', 10)
  expect(['a', 'c', 'd'].map((key) => kept.of(key))).toEqual([undefined, undefined, 'D'])
})

test('one that is larger than all of the room is not kept, and throws nobody out', () => {
  const kept = new KeptReads<string>(10)
  kept.keep('a', 'A', 10)
  kept.keep('b', 'B', 11)
  expect(['a', 'b', 'never asked'].map((key) => kept.of(key))).toEqual(['A', undefined, undefined])
})

test('the same one once more counts once', () => {
  const kept = new KeptReads<string>(10)
  for (let n = 0; n < 5; n++) kept.keep('a', `A${n}`, 6)
  kept.keep('b', 'B', 4)
  expect([kept.of('a'), kept.of('b')]).toEqual(['A4', 'B'])
})
