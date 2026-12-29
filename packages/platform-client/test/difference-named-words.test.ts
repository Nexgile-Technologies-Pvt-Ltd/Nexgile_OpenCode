/** What a passage of a difference comes from (`DifferencePlace.named`) takes every source of a requirement whole. */
import { expect, test } from 'bun:test'
import { DIFFERENCE_LIMITS, REQUIREMENT_SOURCE_LIMITS } from '../src/index.ts'

test('the name and the words of a source fit', () => {
  expect([DIFFERENCE_LIMITS.namedChars, DIFFERENCE_LIMITS.namedWordsChars]).toEqual([REQUIREMENT_SOURCE_LIMITS.labelChars, REQUIREMENT_SOURCE_LIMITS.quoteChars])
})
