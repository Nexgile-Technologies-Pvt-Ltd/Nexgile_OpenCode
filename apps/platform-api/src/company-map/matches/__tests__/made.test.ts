import { expect, test } from 'bun:test'
import type { MatchedPair } from '@nexgile/data-across/match'
import { MADE_MS, MadePairs } from '../made.ts'

const pairs = (many: number): MatchedPair[] => Array.from({ length: many }, () => ({}) as MatchedPair)

test('pairs are there for ten minutes, and not one moment longer', () => {
  const made = new MadePairs()
  const [few] = [pairs(3)]
  made.put('mine', few, 1_000)
  expect(made.find('mine', 1_000)).toEqual({ pairs: few, at: 1_000 })
  expect(made.find('mine', 1_000 + MADE_MS - 1)?.pairs).toBe(few)
  expect(made.find('somebody else', 1_000)).toBeNull()
  expect(made.find('mine', 1_000 + MADE_MS)).toBeNull()
  // and it is gone, not only hidden
  expect(made.find('mine', 1_000)).toBeNull()
})

test('a clock that went back finds nothing that was made later', () => {
  const made = new MadePairs()
  made.put('mine', pairs(1), 5_000)
  expect(made.find('mine', 4_000)).toBeNull()
})

test('when there are too many, the oldest go, and one that is too large is not kept at all', () => {
  const made = new MadePairs()
  for (const [at, name] of ['a', 'b', 'c'].entries()) made.put(name, pairs(400_000), at)
  expect(['a', 'b', 'c'].map((name) => made.find(name, 3) !== null)).toEqual([false, true, true])
  // the same one again counts once
  made.put('c', pairs(500_000), 4)
  expect(['b', 'c'].map((name) => made.find(name, 4)?.pairs.length)).toEqual([400_000, 500_000])
  made.put('d', pairs(1_000_001), 5)
  expect(['b', 'c', 'd'].map((name) => made.find(name, 5) !== null)).toEqual([true, true, false])
  made.forget()
  expect(made.find('b', 5)).toBeNull()
  made.put('e', pairs(900_000), 6)
  expect(made.find('e', 6)).not.toBeNull()
})
