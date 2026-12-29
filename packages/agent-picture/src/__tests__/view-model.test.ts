/** The keys, the search and the sizes of the picture. */
import { describe, expect, test } from 'bun:test'
import type { Fields, Picture } from '../picture.ts'
import { findSteps, fitZoom, MOVES, moveFrom, nextZoom, paperZoom, startZoom, ZOOMS, type Move } from '../view-model.ts'
import { madeUpWorkflow, picture, steps } from './workflows.ts'

const step = (id: string, more: Fields = {}): Fields => ({ id, title: id, kind: 'read', read: 'x', ...more })
const branch = (id: string, ...inside: Fields[]) => ({ id, title: id, when: 'always', steps: inside })
const shop = steps(
  step('a'),
  step('b', { on_failure: { steps: [step('fix'), step('tell')], then: 'stop' } }),
  { id: 'c', title: 'c', kind: 'choose', branches: [branch('one', step('d'), step('e')), branch('empty'), branch('two', { id: 'f', title: 'f', kind: 'parallel', branches: [branch('x', step('g')), branch('y', step('h'))] })], otherwise: { steps: [step('i')] } },
  step('j'),
)
const go = (of: Picture, from: string | null, move: Move) => {
  const key = moveFrom(of, of.steps.find(({ id }) => id === from)?.key ?? null, move)
  return of.steps.find((one) => one.key === key)?.id
}

describe('the arrow keys', () => {
  test('down goes through every step once, in the order of the file, and up the same way back', () => {
    const order = ['a', 'b', 'fix', 'tell', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j']
    expect(shop.steps.map(({ id }) => id)).toEqual(order)
    order.forEach((id, index) => {
      expect([id, go(shop, id, 'next')]).toEqual([id, order[Math.min(index + 1, order.length - 1)]])
      expect([id, go(shop, id, 'previous')]).toEqual([id, order[Math.max(index - 1, 0)]])
    })
    expect([go(shop, 'e', 'first'), go(shop, 'e', 'last')]).toEqual(['a', 'j'])
  })
  test('right goes to the branch beside it, past an empty one, and out of the innermost frame when it was the last', () => {
    expect(go(shop, 'd', 'beside')).toBe('f')
    expect(go(shop, 'e', 'beside')).toBe('f')
    expect(go(shop, 'g', 'beside')).toBe('h')
    expect(go(shop, 'h', 'beside')).toBe('i')
    expect(go(shop, 'i', 'beside')).toBe('i')
  })
  test('left goes back, and right from a step to what is done when it fails', () => {
    expect(go(shop, 'i', 'before')).toBe('f')
    expect(go(shop, 'h', 'before')).toBe('g')
    expect(go(shop, 'g', 'before')).toBe('d')
    expect(go(shop, 'd', 'before')).toBe('d')
    expect(go(shop, 'b', 'beside')).toBe('fix')
    expect(go(shop, 'tell', 'before')).toBe('b')
    expect(go(shop, 'tell', 'beside')).toBe('tell')
  })
  test('without a step yet, any key takes the first one; an empty workflow has none', () => {
    for (const move of Object.values(MOVES)) expect(go(shop, null, move)).toBe('a')
    expect(moveFrom(picture({ id: 'w', steps: [] }), null, 'next')).toBeNull()
  })
  test('in made-up workflows no key leaves the workflow, and every step is reached', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const made = picture(madeUpWorkflow(60, seed))
      const keys = new Set(made.steps.map(({ key }) => key))
      for (const { key } of made.steps) for (const move of Object.values(MOVES)) expect(keys.has(moveFrom(made, key, move)!)).toBe(true)
      const seen = new Set<string>()
      for (let key = moveFrom(made, null, 'first'); key && !seen.has(key); key = moveFrom(made, key, 'next')) seen.add(key)
      expect(seen.size).toBe(60)
    }
  })
})

test('the search finds steps that have every word, whatever their case, and nothing for spaces', () => {
  const texts = new Map([['1', 'book the refund\nfinance-lead'], ['2', 'refuse the refund'], ['3', 'مراجعة الفاتورة']])
  expect(findSteps(texts, 'REFUND')).toEqual(['1', '2'])
  expect(findSteps(texts, '  refund   finance ')).toEqual(['1'])
  expect(findSteps(texts, 'الفاتورة')).toEqual(['3'])
  expect(findSteps(texts, '   ')).toEqual([])
  expect(findSteps(texts, 'nothing')).toEqual([])
})

test('the sizes: steps up and down end at the limits, and a wide picture begins in a size that can be read', () => {
  expect(nextZoom(1, 1)).toBe(1.25)
  expect(nextZoom(0.9, -1)).toBe(0.8)
  expect(nextZoom(ZOOMS[0], -1)).toBe(ZOOMS[0])
  expect(nextZoom(2, 1)).toBe(2)
  expect([startZoom(500, 1000), startZoom(1250, 1000), startZoom(9000, 1000), startZoom(500, 0)]).toEqual([1, 0.8, 0.67, 1])
  expect([fitZoom({ width: 500, height: 4000 }, { width: 1000, height: 1000 }), fitZoom({ width: 10, height: 10 }, { width: 1000, height: 1000 }), fitZoom({ width: 90_000, height: 10 }, { width: 1000, height: 1000 })]).toEqual([0.25, 1, 0.25])
  // small, wide, long and still to be read on one sheet, and so long that it goes on on the next one
  expect([paperZoom({ width: 300, height: 400 }), paperZoom({ width: 1280, height: 400 }), paperZoom({ width: 600, height: 1200 }), paperZoom({ width: 800, height: 4000 })]).toEqual([1, 0.5, 0.65, 0.8])
})
