/** SOU-1: how much of what people wrote one answer after the areas lays beside the pages, and beside which of them (compare.ts). */
import { expect, test } from 'bun:test'
import { COMPARED_CHARS, COMPARISONS_MOST, helpingOf, pagesByText } from '../compare.ts'

test('few characters for each answer, more where the answers that are left would not reach everything, and never more than one can compare', () => {
  expect([0, 24_000, 120_000].map((chars) => helpingOf(chars, 0))).toEqual([COMPARED_CHARS.least, COMPARED_CHARS.least, COMPARED_CHARS.least])
  expect([helpingOf(160_000, 0), helpingOf(160_000, 4), helpingOf(1_000_000, 0)]).toEqual([20_000, 40_000, COMPARED_CHARS.most])
  // answer after answer takes the same part of a Knowledge that fits, and nothing is left over
  let left = 200_000
  for (let answers = 0; answers < COMPARISONS_MOST; answers++) left -= Math.min(left, helpingOf(left, answers))
  expect(left).toBe(0)
  // the last answer takes what it can, for what did not fit into the ones before it
  expect([helpingOf(1_000, COMPARISONS_MOST - 1), helpingOf(1_000, COMPARISONS_MOST)]).toEqual([COMPARED_CHARS.most, COMPARED_CHARS.most])
})

test('each text has its own page beside it, also a short text beside a long one, and a page with every word does not come first', () => {
  const set = (words: string) => new Set(words.split(' '))
  const pages = ['the delivery costs parcel euros free', 'the voucher code capital letters', 'the order parcel euros voucher delivery customer page shop card stock plant price list month light water garden', 'the desk stock count'].map(set)
  const texts = ['the free delivery of a parcel costs euros', 'the voucher has a code'].map(set)
  expect(pagesByText(pages, texts)).toEqual([0, 1, 2, 3])
  expect(pagesByText(pages, [set('the voucher has a code')])[0]).toBe(1)
  // no word in common: not near; no page and no text: nothing
  expect(pagesByText(pages, [set('zebra')])).toEqual([])
  expect([pagesByText([], texts), pagesByText(pages, [])]).toEqual([[], []])
})
