/**
 * DOC-2.1, the pure parts of the feature tree (feature-tree.ts): siblings' order, the depth-first arrangement with
 * levels (an orphan or a cycle goes to the top rather than out), and the keys a move writes (one between its
 * neighbours, or all spread again when there is no room). The routes are tested in feature-tree.integration.ts.
 */
import { describe, expect, test } from 'bun:test'
import { FEATURE_TREE_MAX_DEPTH } from '@nexgile/platform-client'
import { isOrderKey, keyBetween, spreadKeys } from '@nexgile/spec-model/order-key'
import { arrangeFeatures, compareSiblings, inTreeOrder, keysBetween, placeIn, SPREAD_AFTER_CHARS, type TreeFeatureRow } from '../feature-tree.ts'

const at = new Date('2026-12-19T00:00:00Z')
const row = (id: string, parentId: string | null, position: string | null, title = id): TreeFeatureRow => ({ id, name: id, title, parentId, position, updatedAt: at })
const shape = (rows: TreeFeatureRow[]) => arrangeFeatures(rows).map((f) => `${f.id}@${f.level}${f.treeParentId ? `<${f.treeParentId}` : ''}`)

describe('compareSiblings', () => {
  test('by key in byte order, a feature without a key last, then by title (any case), name and id', () => {
    const rows = [row('d', null, null, 'beta'), row('a', null, 'v'), row('b', null, 'V'), row('c', null, 'i'), row('e', null, null, 'Alpha')]
    expect([...rows].sort(compareSiblings).map((r) => r.id)).toEqual(['b', 'c', 'a', 'e', 'd'])
    // the same key: by title, then name, then id
    const tie = [row('z', null, 'i', 'Same'), row('y', null, 'i', 'same'), { ...row('x', null, 'i', 'Same'), name: 'a-name' }]
    expect([...tie].sort(compareSiblings).map((r) => r.id)).toEqual(['x', 'y', 'z'])
    expect(compareSiblings(row('a', null, 'i'), row('a', null, 'i'))).toBe(0)
  })
})

describe('inTreeOrder (GRN-5.1: the Ask the agent prompt)', () => {
  const doc = (id: string, kind: string, parentId: string | null = null, position: string | null = null) => ({ ...row(id, parentId, position), kind })
  const listed = (rows: ReturnType<typeof doc>[]) => inTreeOrder(rows).map((r) => `${r.id}${r.treeParentId ? `<${r.treeParentId}` : ''}`)

  test('the features take the place of the first one, in the tree order; the other rows keep theirs', () => {
    const rows = [doc('product', 'product'), doc('saved', 'feature', 'checkout', 'i'), doc('checkout', 'feature', null, 'v'), doc('search', 'feature', null, 'i'), doc('tech', 'steering'), doc('req', 'requirements')]
    expect(listed(rows)).toEqual(['product', 'search', 'checkout', 'saved<checkout', 'tech', 'req'])
  })

  test('no feature: the rows as they are; a parent that is not among them puts the feature at the top', () => {
    expect(listed([doc('b', 'product'), doc('a', 'steering')])).toEqual(['b', 'a'])
    expect(listed([doc('x', 'feature', 'not-listed'), doc('first', 'product')])).toEqual(['x', 'first'])
    expect(inTreeOrder([])).toEqual([])
  })
})

describe('arrangeFeatures', () => {
  test('depth first, siblings in order, with levels', () => {
    const rows = [row('payments', 'checkout', 'v'), row('search', null, 'v'), row('checkout', null, 'i'), row('saved', 'checkout', 'i'), row('token', 'saved', 'i')]
    expect(shape(rows)).toEqual(['checkout@1', 'saved@2<checkout', 'token@3<saved', 'payments@2<checkout', 'search@1'])
    expect(arrangeFeatures([])).toEqual([])
  })

  test('a parent that is not live, or the feature itself, counts as none', () => {
    expect(shape([row('a', 'deleted-one', 'v'), row('b', null, 'i'), row('c', 'c', 'x')])).toEqual(['b@1', 'a@1', 'c@1'])
  })

  test('rows caught in a cycle go to the top, each once, rather than out', () => {
    const out = shape([row('a', 'b', 'i'), row('b', 'a', 'v'), row('top', null, 'i')])
    expect(out).toEqual(['top@1', 'a@1', 'b@2<a'])
  })

  test('a level past the limit (only a fault makes one) is shown at the limit', () => {
    const rows = Array.from({ length: FEATURE_TREE_MAX_DEPTH + 2 }, (_, i) => row(`l${i + 1}`, i === 0 ? null : `l${i}`, 'i'))
    const levels = arrangeFeatures(rows).map((f) => f.level)
    expect(levels).toEqual([1, 2, 3, 4, 5, 5, 5])
  })
})

describe('placeIn', () => {
  const ids = (order: Array<{ id: string; position: string | null }>, moved: string) => {
    const { keys, spread } = placeIn(order, moved)
    const next = order.map((f) => ({ ...f, position: keys.get(f.id) ?? f.position }))
    return { keys, spread, next }
  }
  const inOrder = (rows: Array<{ position: string | null }>) => rows.every((r, i) => i === 0 || (r.position !== null && rows[i - 1]!.position !== null && rows[i - 1]!.position! < r.position))

  test('between its neighbours, first, last and alone: only the moved key changes', () => {
    for (const [order, moved] of [
      [[{ id: 'a', position: 'i' }, { id: 'm', position: null }, { id: 'b', position: 'v' }], 'm'],
      [[{ id: 'm', position: 'z' }, { id: 'a', position: 'i' }], 'm'],
      [[{ id: 'a', position: 'i' }, { id: 'm', position: '1' }], 'm'],
      [[{ id: 'm', position: null }], 'm'],
    ] as const) {
      const { keys, spread, next } = ids([...order], moved)
      expect(spread).toBe(false)
      expect([...keys.keys()]).toEqual([moved])
      expect(isOrderKey(keys.get(moved)!)).toBe(true)
      expect(inOrder(next)).toBe(true)
    }
  })

  test('spread again when a neighbour has no key, the neighbours are out of order or not keys, or the key grows too long', () => {
    const cases: Array<Array<{ id: string; position: string | null }>> = [
      [{ id: 'a', position: null }, { id: 'm', position: 'i' }, { id: 'b', position: 'v' }],
      [{ id: 'a', position: 'v' }, { id: 'm', position: 'i' }, { id: 'b', position: 'i' }],
      [{ id: 'a', position: 'Not A Key' }, { id: 'm', position: 'i' }],
    ]
    // two neighbours whose keys leave no short room between them
    let left = 'i'
    let right = keyBetween(left, null)
    while (keyBetween(left, right).length <= SPREAD_AFTER_CHARS) right = keyBetween(left, right)
    cases.push([{ id: 'a', position: left }, { id: 'm', position: null }, { id: 'b', position: right }])
    for (const order of cases) {
      const { keys, spread, next } = ids(order, 'm')
      expect(spread).toBe(true)
      expect(keys.size).toBe(order.length)
      expect([...keys.values()].every((k) => isOrderKey(k) && k.length <= SPREAD_AFTER_CHARS)).toBe(true)
      expect(inOrder(next)).toBe(true)
    }
  })

  test('a hundred moves to the front of the same list stay in order and within the column', () => {
    let order = spreadKeys(5).map((position, i) => ({ id: `f${i}`, position: position as string | null }))
    let spreads = 0
    for (let n = 0; n < 100; n++) {
      const last = order[order.length - 1]!
      const moved = [last, ...order.slice(0, -1)]
      const { keys, spread } = placeIn(moved, last.id)
      if (spread) spreads++
      order = moved.map((f) => ({ ...f, position: keys.get(f.id) ?? f.position }))
      expect(inOrder(order)).toBe(true)
      expect(order.every((f) => f.position!.length <= 64)).toBe(true)
    }
    expect(spreads).toBeLessThan(100)
  })
})

describe('keysBetween', () => {
  const ordered = (keys: string[], a: string | null, b: string | null) => keys.every((k, i) => isOrderKey(k) && (i === 0 ? a === null || a < k : keys[i - 1]! < k) && (b === null || k < b))

  test('n short keys in order between two keys, the start or the end', () => {
    for (const [a, b] of [[null, null], ['i', null], [null, 'i'], ['i', 'j'], ['i', 'i1']] as const) {
      for (const n of [0, 1, 2, 3, 7, 200]) {
        const keys = keysBetween(a, b, n)!
        expect(keys).toHaveLength(n)
        expect(ordered(keys, a, b)).toBe(true)
        expect(Math.max(0, ...keys.map((k) => k.length))).toBeLessThanOrEqual((a?.length ?? 0) + (b?.length ?? 0) + 3)
      }
    }
  })

  test('null when the ends are not keys in order, or a key would grow past the limit', () => {
    expect(keysBetween('j', 'i', 1)).toBeNull()
    expect(keysBetween('i', 'i', 1)).toBeNull()
    expect(keysBetween('Not A Key', null, 1)).toBeNull()
    expect(keysBetween('i' + '0'.repeat(46) + '1', 'i' + '0'.repeat(46) + '2', 3)).toBeNull()
  })
})
