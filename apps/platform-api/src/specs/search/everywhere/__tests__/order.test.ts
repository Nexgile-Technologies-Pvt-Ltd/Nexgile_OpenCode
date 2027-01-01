/** EAS-5: the order of hits from several kinds. */
import { describe, expect, test } from 'bun:test'
import { SPECS_SEARCH_NAMED_KINDS, type SpecsSearchSnippet } from '@nexgile/platform-client'
import { bestOfEach, byWeight, TAB_OF_NAMED, titleHasWords, wordsApart, type Weight } from '../order.ts'

/** A snippet whose marked words stand in brackets. */
function marked(text: string): SpecsSearchSnippet {
  const marks: Array<[number, number]> = []
  let plain = ''
  for (const part of text.split(/(\[[^\]]*\])/)) {
    if (!part.startsWith('[')) plain += part
    else {
      marks.push([plain.length, plain.length + part.length - 2])
      plain += part.slice(1, -1)
    }
  }
  return { text: plain, marks }
}

const plain: Weight = { isNamed: false, isPast: false, isExact: false, inTitle: false, apart: 0 }

describe('how near the words stand', () => {
  test.each([
    ['a [deputy] [approves] the [invoice]', 3, 1],
    ['[deputy] [approves] [invoice]', 3, 0],
    ['the nearest place counts: [deputy] of somebody who then [approves]; [deputy] [approves]', 2, 0],
    ['two forms of one word are one word: [approve], [approves], a [deputy]', 2, 1],
    ['[Café] and [cafe]', 1, 0],
    ['only [deputy] is here', 2, 20],
    ['nothing is marked', 2, 40],
    ['', 1, 20],
  ])('%s', (text, asked, apart) => {
    expect(wordsApart(marked(text), asked)).toBe(apart)
  })
})

test('a title has the words that are marked, in any form', () => {
  const snippet = marked('A [deputy] [approves] it')
  expect(titleHasWords('Deputies approve', snippet)).toBe(true)
  expect(titleHasWords('The deputy approved', snippet)).toBe(true)
  expect(titleHasWords('Deputy', snippet)).toBe(false)
  expect(titleHasWords('Deputy', marked('nothing'))).toBe(false)
})

test('what was named, then what holds today, then the exact words, then a title, then the nearest words', () => {
  const inOrder: Weight[] = [
    { ...plain, isNamed: true, isPast: true, apart: 90 },
    { ...plain, isExact: true, inTitle: true, apart: 9 },
    { ...plain, isExact: true, apart: 1 },
    { ...plain, isExact: true, apart: 2 },
    { ...plain, inTitle: true, apart: 8 },
    { ...plain, apart: 0 },
    { ...plain, isPast: true, isExact: true, inTitle: true },
  ]
  expect(inOrder.toReversed().toSorted(byWeight)).toEqual(inOrder)
})

describe('the best of each kind', () => {
  const of = (kind: string, ...weights: Array<Partial<Weight>>) => weights.map((w, i) => ({ id: `${kind}${i + 1}`, weight: { ...plain, ...w } }))
  const many = of('r', ...Array.from({ length: 30 }, () => ({ isExact: true })))

  test('a kind with many hits leaves room for one with a single hit', () => {
    const found = bestOfEach([many, of('k', { apart: 3 }), of('f', { apart: 7 }), []], 6)
    expect(found.map((x) => x.id)).toEqual(['r1', 'k1', 'f1', 'r2', 'r3', 'r4'])
  })

  test('within a round the better hit is first, and the order of a kind stays its own', () => {
    const found = bestOfEach([of('r', { apart: 9 }, { apart: 0 }), of('k', { isExact: true }, { apart: 5 }), of('f', { inTitle: true })], 9)
    expect(found.map((x) => x.id)).toEqual(['k1', 'f1', 'r1', 'r2', 'k2'])
  })

  test('what is as good stays in the order of the tabs', () => {
    expect(bestOfEach([of('r', {}), of('d', {}), of('k', {})], 3).map((x) => x.id)).toEqual(['r1', 'd1', 'k1'])
  })

  test('nothing, and one kind alone', () => {
    expect(bestOfEach([], 5)).toEqual([])
    expect(bestOfEach([[], []], 5)).toEqual([])
    expect(bestOfEach([many], 3).map((x) => x.id)).toEqual(['r1', 'r2', 'r3'])
  })
})

test('every kind that is found by its name has a tab, but a project', () => {
  expect(SPECS_SEARCH_NAMED_KINDS.filter((kind) => TAB_OF_NAMED[kind] === null)).toEqual(['project'])
})
