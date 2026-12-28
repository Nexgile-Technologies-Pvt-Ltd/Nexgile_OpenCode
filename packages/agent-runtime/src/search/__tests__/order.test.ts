/** The order of what a search has found (KBS-4): the score, the second order, and what says the same as something better. */
import { describe, expect, test } from 'bun:test'
import { notTwice, samenessOf, scoreOf, UNKNOWN_SCALE, withSecondOrder } from '../order.ts'

const scale = { from: 0.7, to: 0.9, alike: 0.9 }
const round = (value: number) => Math.round(value * 1_000) / 1_000

describe('The score', () => {
  test('lies between 0 and 1, whatever goes in', () => {
    for (const share of [-1, 0, 0.3, 1, 2]) for (const likeness of [null, -1, 0, 0.7, 0.8, 1, 2]) for (const weight of [0, 0.3, 0.5, 0.6, 1]) {
      const score = scoreOf({ share, likeness }, weight, scale)
      expect(score >= 0 && score <= 1).toBe(true)
    }
  })
  test('is higher with more of the words, with more likeness, and with both than with one of them', () => {
    const at = (share: number, likeness: number | null) => scoreOf({ share, likeness }, 0.6, scale)
    expect(at(1, null)).toBeGreaterThan(at(0.5, null))
    expect(at(0, 0.88)).toBeGreaterThan(at(0, 0.8))
    expect(at(0.5, 0.8)).toBeGreaterThan(Math.max(at(0.5, null), at(0, 0.8)))
    expect(at(0, 0.7)).toBe(0)
  })
  test('goes by the weight: at 0 only words count, at 1 only the meaning, and at a half both in full', () => {
    expect([scoreOf({ share: 1, likeness: 0.9 }, 0, scale), scoreOf({ share: 0, likeness: 0.9 }, 0, scale)].map(round)).toEqual([1, 0])
    expect([scoreOf({ share: 1, likeness: 0.8 }, 1, scale), scoreOf({ share: 1, likeness: null }, 1, scale)].map(round)).toEqual([0.5, 0])
    expect([scoreOf({ share: 1, likeness: null }, 0.5, scale), scoreOf({ share: 0, likeness: 0.9 }, 0.5, scale)].map(round)).toEqual([1, 1])
    expect(round(scoreOf({ share: 1, likeness: null }, 0.6, scale))).toBe(0.8)
  })
  test('of a model that nobody has measured is its likeness as it is', () => {
    expect(round(scoreOf({ share: 0, likeness: 0.42 }, 1, UNKNOWN_SCALE))).toBe(0.42)
  })
})

describe('A second order', () => {
  test('counts as much as the first one', () => {
    // the last becomes the best of the second model, and the first one its worst
    expect(withSecondOrder(['a', 'b', 'c'], [0.1, 0.5, 0.9])).toEqual(['a', 'c', 'b'])
    // with the same sum, the first order holds
    expect(withSecondOrder(['a', 'b', 'c'], [0.9, 0.1, 0.8])).toEqual(['a', 'b', 'c'])
    expect(withSecondOrder(['a', 'b'], [0.1, 0.9])).toEqual(['a', 'b'])
  })
  test('that says the same changes nothing, and what was not read stays behind', () => {
    expect(withSecondOrder(['a', 'b', 'c', 'd'], [0.5, 0.5])).toEqual(['a', 'b', 'c', 'd'])
    expect(withSecondOrder(['a', 'b', 'c', 'd'], [])).toEqual(['a', 'b', 'c', 'd'])
    expect(withSecondOrder([], [])).toEqual([])
    const ten = Array.from({ length: 10 }, (_, at) => at)
    expect(withSecondOrder([...ten, 10, 11], ten.map((at) => at)).slice(10)).toEqual([10, 11])
  })
  test('loses nothing and doubles nothing', () => {
    const all = Array.from({ length: 50 }, (_, at) => at)
    expect(withSecondOrder(all, all.map((at) => Math.sin(at * 7))).toSorted((a, b) => a - b)).toEqual(all)
  })
})

describe('Whether two parts say the same', () => {
  const vector = (...values: number[]) => {
    const length = Math.hypot(...values)
    return new Float32Array(values.map((value) => value / length))
  }
  test('by their vectors: from the number of the model on', () => {
    const same = samenessOf([{ text: 'a', vector: vector(1, 0) }, { text: 'b', vector: vector(1, 0) }, { text: 'c', vector: vector(1, 0.3) }, { text: 'd', vector: vector(0, 1) }], 0.9)
    expect(round(same(0, 1))).toBe(1)
    expect(same(0, 2)).toBeGreaterThan(0)
    expect(same(0, 2)).toBeLessThan(1)
    expect(same(0, 3)).toBe(0)
    expect(same(0, 2)).toBe(same(2, 0))
  })
  test('by their words when there are no vectors', () => {
    const same = samenessOf([{ text: 'A refund within some days for every guest', vector: null }, { text: 'a refund within some days for every guest!', vector: vector(1, 0) }, { text: 'The pool opens in summer', vector: null }, { text: '', vector: null }, { text: '', vector: null }], 0.9)
    expect([same(0, 1), same(0, 2), same(3, 4), same(0, 3)]).toEqual([1, 0, 0, 0])
  })
  test('another number, another code or another day says something else: half of it at the most', () => {
    const texts = ['Paid back within 14 days', 'Paid back within 30 days', 'Paid back within 14 days', 'Paid back within 14.0 days', 'Paid back within 14 days, AB-12', 'Paid back within ١٤ days']
    const same = samenessOf(texts.map((text) => ({ text, vector: vector(1, 0) })), 0.9)
    expect([1, 2, 3, 4, 5].map((other) => round(same(0, other)))).toEqual([0.5, 1, 0.5, 0.5, 0.5])
  })
})

describe('Not twice the same', () => {
  const sameness = (pairs: Record<string, number>) => (one: number, other: number) => pairs[`${Math.min(one, other)}-${Math.max(one, other)}`] ?? 0
  test('a part that repeats a better one stands behind those that say something else', () => {
    expect(notTwice([0.9, 0.89, 0.5], sameness({ '0-1': 1 }), 3)).toEqual([0, 2, 1])
    expect(notTwice([0.9, 0.89, 0.5], sameness({ '0-1': 1 }), 2)).toEqual([0, 2])
  })
  test('without anything alike the order stays, the first always stays first, and equal ones keep their order', () => {
    expect(notTwice([0.9, 0.8, 0.7], () => 0, 3)).toEqual([0, 1, 2])
    expect(notTwice([0.5, 0.5, 0.5], () => 0, 3)).toEqual([0, 1, 2])
    expect(notTwice([0.5, 0.5, 0.5], () => 1, 3)).toEqual([0, 1, 2])
    expect([notTwice([], () => 1, 3), notTwice([1], () => 1, 0)]).toEqual([[], []])
  })
  test('what is a little alike and fits much better stays above', () => {
    expect(notTwice([0.9, 0.85, 0.2], sameness({ '0-1': 0.3 }), 3)).toEqual([0, 1, 2])
  })
})
