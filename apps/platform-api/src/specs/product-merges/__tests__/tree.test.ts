/** RPL-8: the feature tree of the target as the choices make it. */
import { describe, expect, test } from 'bun:test'
import type { MergeSide } from '@nexgile/platform-client'
import { leading, nameOfRow, targetTree, type TreeFeature, type TreeRow } from '../tree.ts'

const feature = (id: string, position: number, aboveIds: string[] = [], more: Partial<TreeFeature> = {}): TreeFeature => ({ id, side: id[0] as MergeSide, title: id, position, aboveIds, gone: false, ...more })
const row = (id: string, choice: TreeRow['choice'], side: MergeSide | null, ...features: TreeFeature[]): TreeRow => ({ id, name: null, choice, side, features })
const shown = (rows: TreeRow[], above = 0) => targetTree(rows, above).map((n) => `${'-'.repeat(n.level)}${n.name}`)

describe('targetTree', () => {
  test('a row stands where the side that it is taken from had it, below rows of either side', () => {
    const rows = [
      row('1', 'side', 'a', feature('a1', 0), feature('b1', 1)),
      row('2', 'side', 'b', feature('a2', 1), feature('b2', 2, ['b1'])),
      row('3', 'side', 'a', feature('a3', 2, ['a2'])),
    ]
    expect(shown(rows)).toEqual(['-a1', '--b2', '---a3'])
  })

  test('what is above it and dropped, open or nowhere is passed over', () => {
    const rows = [row('1', 'side', 'a', feature('a1', 0)), row('2', 'drop', null, feature('a2', 1, ['a1'])), row('3', null, null, feature('a3', 2, ['a2', 'a1'])), row('4', 'new', null, feature('a4', 3, ['a3', 'a2', 'a1']))]
    expect(shown(rows)).toEqual(['-a1', '--a4'])
    expect(shown([row('4', 'new', null, feature('a4', 3, ['a3']))])).toEqual(['-a4'])
    expect(shown([])).toEqual([])
  })

  test('two features the other way round in two products: the first keeps its place, and nothing is lost', () => {
    const rows = [row('1', 'side', 'b', feature('a1', 0), feature('b2', 1, ['b1'])), row('2', 'side', 'a', feature('a2', 1, ['a1']), feature('b1', 0))]
    const nodes = targetTree(rows)
    expect(nodes.map((n) => n.row).sort()).toEqual(['1', '2'])
    expect(nodes.filter((n) => n.parent === null)).toHaveLength(1)
  })

  test('no deeper than five levels, with the levels that the folder takes', () => {
    const chain = Array.from({ length: 5 }, (_, n) => row(String(n), 'side', 'a', feature(`a${n}`, n, Array.from({ length: n }, (_x, k) => `a${n - 1 - k}`))))
    expect(shown(chain)).toEqual(['-a0', '--a1', '---a2', '----a3', '-----a4'])
    expect(shown(chain, 3)).toEqual(['-a0', '--a1', '--a2', '--a3', '--a4'])
    // a branch of B below the end of a branch of A
    const mixed = [...chain.slice(0, 4), row('4', 'side', 'b', feature('a4', 4, ['a3', 'a2', 'a1', 'a0']), feature('b0', 0)), row('5', 'side', 'b', feature('b1', 1, ['b0'])), row('6', 'side', 'b', feature('b2', 2, ['b1', 'b0']))]
    expect(Math.max(...targetTree(mixed).map((n) => n.level))).toBeLessThanOrEqual(5)
    expect(targetTree(mixed)).toHaveLength(7)
  })

  test('its name: the one that was typed, else of the side it is taken from, else of the first; a deleted one last', () => {
    const both = [feature('a1', 0), feature('b1', 0)]
    expect(nameOfRow(row('1', 'side', 'b', ...both))).toBe('b1')
    expect(nameOfRow(row('1', 'new', null, ...both))).toBe('a1')
    expect(nameOfRow({ ...row('1', 'side', 'b', ...both), name: 'Till' })).toBe('Till')
    expect(leading({ side: null, features: [feature('a1', 0, [], { gone: true }), feature('b1', 0)] })?.id).toBe('b1')
    expect(leading({ side: 'a', features: [feature('a2', 5), feature('a1', 3), feature('b1', 0)] })?.id).toBe('a1')
  })
})
