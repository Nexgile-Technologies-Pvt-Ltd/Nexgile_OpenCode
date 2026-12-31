import { describe, expect, test } from 'bun:test'
import { branchesOf, CUT_LIMITS, type FeatureToCut } from '../branches.ts'

const f = (id: string, parentId: string | null, files = 5, isWritten = false): FeatureToCut => ({ id, parentId, code: id.toUpperCase(), name: `Feature ${id}`, files, isWritten })
const family = (id: string, children: number, files = 5): FeatureToCut[] => [f(id, null, files), ...Array.from({ length: children }, (_, i) => f(`${id}-${i + 1}`, id, files))]

describe('the branches of a tree', () => {
  test('one family is one branch', () => {
    expect(branchesOf(family('a', 3))).toEqual([{ name: 'Feature a', features: ['a', 'a-1', 'a-2', 'a-3'], files: 20, neighbours: [] }])
  })

  test('small families go together, larger ones stay alone', () => {
    const branches = branchesOf([...family('a', 1), ...family('b', 1), ...family('c', 4), ...family('d', 0), ...family('e', 0)])
    expect(branches.map((b) => b.features)).toEqual([['a', 'a-1', 'b', 'b-1'], ['c', 'c-1', 'c-2', 'c-3', 'c-4'], ['d', 'e']])
    expect(branches[0]!.name).toBe('Feature a, Feature b')
  })

  test('a large family is divided where the tree divides it', () => {
    const tree = [...family('a', 9), ...['x', 'y'].map((c) => f(`a-1-${c}`, 'a-1'))]
    const ordered = [tree[0]!, tree[1]!, ...tree.slice(10), ...tree.slice(2, 10)]
    const branches = branchesOf(ordered)
    expect(branches.map((b) => b.features)).toEqual([['a', 'a-1', 'a-1-x', 'a-1-y', 'a-2', 'a-3'], ['a-4', 'a-5', 'a-6', 'a-7', 'a-8', 'a-9']])
    expect(branches[1]!.neighbours).toEqual(['a', 'a-1', 'a-2', 'a-3'])
  })

  test('a feature with more files than a branch takes stands alone', () => {
    const branches = branchesOf([f('a', null, 10), f('a-1', 'a', 400), f('a-2', 'a', 60), f('a-3', 'a', 30)])
    expect(branches.map((b) => [b.features, b.files])).toEqual([[['a'], 10], [['a-1'], 400], [['a-2', 'a-3'], 90]])
  })

  test('nobody writes what is written, and the others may link to it', () => {
    const branches = branchesOf([f('a', null, 5, true), f('a-1', 'a'), f('b', null, 5, true)])
    expect(branches).toEqual([{ name: 'Feature a-1', features: ['a-1'], files: 5, neighbours: ['a', 'b'] }])
    expect(branchesOf([f('a', null, 5, true)])).toEqual([])
    expect(branchesOf([])).toEqual([])
  })

  test('every feature is in one branch, within the limits', () => {
    const tree = Array.from({ length: 12 }, (_, i) => family(`t${i}`, i * 2, 3 + i * 4)).flat()
    const branches = branchesOf(tree)
    expect(branches.flatMap((b) => b.features).sort()).toEqual(tree.map((x) => x.id).sort())
    for (const b of branches) {
      expect(b.features.length).toBeLessThanOrEqual(CUT_LIMITS.pages)
      expect(b.files <= CUT_LIMITS.files || b.features.length === 1).toBe(true)
      expect(b.name.length).toBeLessThanOrEqual(CUT_LIMITS.nameChars)
      expect(b.neighbours.some((n) => b.features.includes(n))).toBe(false)
    }
  })
})
