/**
 * "Waits for" loops (SPC-10 step 1): `findCycle` names the loop a new link would close, `parentCycle` the loop a new
 * parent would close. Pure functions; the service runs them under the project's dependency lock.
 */
import { describe, expect, test } from 'bun:test'
import { findCycle, graphOf, parentCycle } from '../dependencies.ts'

const graph = (edges: Array<[string, string]>) => graphOf(edges.map(([itemId, waitsForId]) => ({ itemId, waitsForId })))

describe('findCycle', () => {
  test('no loop in an empty graph or a chain going the other way', () => {
    expect(findCycle(graph([]), 'a', 'b')).toBeNull()
    // b waits for c; adding "a waits for b" makes a → b → c, no loop
    expect(findCycle(graph([['b', 'c']]), 'a', 'b')).toBeNull()
  })

  test('a link to itself is a loop of one', () => {
    expect(findCycle(graph([]), 'a', 'a')).toEqual(['a'])
  })

  test('a direct back link: b waits for a, adding a waits for b closes [b, a]', () => {
    expect(findCycle(graph([['b', 'a']]), 'a', 'b')).toEqual(['b', 'a'])
  })

  test('a longer loop is named from the new target back to the item', () => {
    // c waits for b, b waits for a... adding "a waits for c" closes c → b → a
    const g = graph([
      ['c', 'b'],
      ['b', 'a'],
    ])
    expect(findCycle(g, 'a', 'c')).toEqual(['c', 'b', 'a'])
  })

  test('the shortest way back is named when there are several', () => {
    const g = graph([
      ['d', 'c'],
      ['c', 'b'],
      ['b', 'a'],
      ['d', 'a'],
    ])
    expect(findCycle(g, 'a', 'd')).toEqual(['d', 'a'])
  })

  test('a diamond without a loop, and a graph that has a loop elsewhere, answer null', () => {
    const diamond = graph([
      ['a', 'b'],
      ['a', 'c'],
      ['b', 'd'],
      ['c', 'd'],
    ])
    expect(findCycle(diamond, 'e', 'a')).toBeNull()
    const elsewhere = graph([
      ['x', 'y'],
      ['y', 'x'],
    ])
    expect(findCycle(elsewhere, 'a', 'b')).toBeNull()
  })

  test('a long chain is walked without recursion', () => {
    const edges: Array<[string, string]> = []
    for (let i = 1; i < 20_000; i++) edges.push([`n${i}`, `n${i - 1}`])
    const loop = findCycle(graph(edges), 'n0', 'n19999')
    expect(loop?.length).toBe(20_000)
    expect(loop?.[0]).toBe('n19999')
    expect(loop?.at(-1)).toBe('n0')
  })
})

describe('graphOf', () => {
  test('groups the rows by item', () => {
    expect(
      graphOf([
        { itemId: 'a', waitsForId: 'b' },
        { itemId: 'a', waitsForId: 'c' },
        { itemId: 'b', waitsForId: 'c' },
      ]),
    ).toEqual(
      new Map([
        ['a', ['b', 'c']],
        ['b', ['c']],
      ]),
    )
  })
})

describe('parentCycle', () => {
  test('an item cannot be its own parent', () => {
    expect(parentCycle(new Map(), 'a', 'a')).toEqual(['a'])
  })

  test('a parent that has the item above it closes a loop', () => {
    // c's parent is b, b's parent is a; making a's parent c closes c → b → a
    const parents = new Map<string, string | null>([
      ['c', 'b'],
      ['b', 'a'],
      ['a', null],
    ])
    expect(parentCycle(parents, 'a', 'c')).toEqual(['c', 'b', 'a'])
  })

  test('an unrelated parent, and a loop that does not include the item, answer null', () => {
    const parents = new Map<string, string | null>([
      ['b', 'r'],
      ['r', null],
      ['x', 'y'],
      ['y', 'x'],
    ])
    expect(parentCycle(parents, 'a', 'b')).toBeNull()
    expect(parentCycle(parents, 'a', 'x')).toBeNull()
  })
})
