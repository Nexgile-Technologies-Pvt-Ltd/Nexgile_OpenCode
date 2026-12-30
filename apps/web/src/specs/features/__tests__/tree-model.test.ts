/**
 * DOC-2.2, the feature tree's pure model (tree-model.ts): the rows of each view with their levels and positions, the
 * filter, the keyboard model (arrows, Home, End, Enter; Alt with the arrows to move), drops, and the tree after a move.
 */
import { describe, expect, test } from 'bun:test'
import type { FeatureTreeNode, FeatureTreeSpec } from '@nexgile/platform-client'
import { applyMove, closedAtFirst, countsBelow, dropMove, dropZoneAt, featureKey, heightOf, keyMove, LONG_TREE, placeOf, shownInTree, specKey, titleMatches, treeKey, visibleRows, type KeyInput, type RowOptions, type TreeRow } from '../tree-model'

const ID = (n: number) => `0190000${n}-0000-7000-8000-000000000000`
const spec = (n: number, title: string, state: 'open' | 'finished' = 'open', unread = 0): FeatureTreeSpec => ({
  id: ID(80 + n),
  slug: title.toLowerCase().replace(/\W+/g, '-'),
  title,
  type: 'feature',
  state,
  finishedAt: state === 'finished' ? '2026-12-01T00:00:00.000Z' : null,
  updatedAt: '2026-12-01T00:00:00.000Z',
  unreadThreads: unread,
})
const node = (n: number, title: string, parent: number | null, level: number, over: Partial<FeatureTreeNode> = {}): FeatureTreeNode => ({
  id: ID(n),
  name: title.toLowerCase().replace(/\W+/g, '-'),
  title,
  parentId: parent === null ? null : ID(parent),
  position: 'i',
  suggestions: 0,
  level,
  updatedAt: `2026-12-${String(10 + n).padStart(2, '0')}T00:00:00.000Z`,
  unreadThreads: 0,
  specs: [],
  specCount: 0,
  ...over,
})

// Checkout > (Saved cards > Card token, Payments), Search; Account
const TREE: FeatureTreeNode[] = [
  node(1, 'Checkout', null, 1, { specs: [spec(1, 'Pay by link'), spec(2, 'Apple Pay', 'finished')], specCount: 2 }),
  node(2, 'Saved cards', 1, 2),
  node(3, 'Card token', 2, 3),
  node(4, 'Payments', 1, 2),
  node(5, 'Search', null, 1),
  node(6, 'account', null, 1),
]
const opts = (over: Partial<RowOptions> = {}): RowOptions => ({ view: 'tree', filter: '', collapsed: new Set(), locale: 'en', ...over })
const show = (rows: TreeRow[]) => rows.map((r) => `${'  '.repeat(r.level - 1)}${r.kind === 'feature' ? r.feature.title : r.kind === 'spec' ? `spec ${r.spec.title}` : `+${r.count}`} ${r.posinset}/${r.setsize}`)
const press = (key: string, mods: Partial<KeyInput> = {}): KeyInput => ({ key, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, ...mods })

describe('the rows of each view', () => {
  test('Tree: depth first with sub-features, then the specs (open first, as the server sends them), with level and position', () => {
    expect(show(visibleRows(TREE, opts()))).toEqual([
      'Checkout 1/3',
      '  Saved cards 1/4',
      '    Card token 1/1',
      '  Payments 2/4',
      '  spec Pay by link 3/4',
      '  spec Apple Pay 4/4',
      'Search 2/3',
      'account 3/3',
    ])
    const rows = visibleRows(TREE, opts())
    expect(rows[0]).toMatchObject({ kind: 'feature', hasChildren: true, expanded: true, parentKey: null })
    expect(rows[2]).toMatchObject({ parentKey: featureKey(ID(2)), hasChildren: false, expanded: false })
    expect(rows[4]!.key).toBe(specKey(ID(1), ID(81)))
  })

  test('a collapsed feature hides what is under it; past 50 specs a line counts the rest', () => {
    expect(show(visibleRows(TREE, opts({ collapsed: new Set([featureKey(ID(1))]) })))).toEqual(['Checkout 1/3', 'Search 2/3', 'account 3/3'])
    const many = [node(1, 'Checkout', null, 1, { specs: [spec(1, 'One')], specCount: 61 })]
    expect(show(visibleRows(many, opts()))).toEqual(['Checkout 1/1', '  spec One 1/2', '  +60 2/2'])
  })

  test('A-Z and Recently edited list every feature at the first level, each with its specs', () => {
    expect(show(visibleRows(TREE, opts({ view: 'az' }))).filter((l) => !l.startsWith(' '))).toEqual(['account 1/6', 'Card token 2/6', 'Checkout 3/6', 'Payments 4/6', 'Saved cards 5/6', 'Search 6/6'])
    expect(show(visibleRows(TREE, opts({ view: 'recent' }))).filter((l) => !l.startsWith(' '))).toEqual(['account 1/6', 'Search 2/6', 'Payments 3/6', 'Card token 4/6', 'Saved cards 5/6', 'Checkout 6/6'])
    expect(visibleRows(TREE, opts({ view: 'az' })).every((r) => (r.kind === 'feature' ? r.level === 1 : r.level === 2))).toBe(true)
  })

  test('the filter narrows all three views; in Tree the features above a match stay and are open', () => {
    expect(show(visibleRows(TREE, opts({ filter: 'TOKEN' })))).toEqual(['Checkout 1/1', '  Saved cards 1/3', '    Card token 1/1', '  spec Pay by link 2/3', '  spec Apple Pay 3/3'])
    // closed under the filter (found in the hand test: Left on an open feature did nothing while filtering)
    expect(show(visibleRows(TREE, opts({ filter: 'TOKEN', collapsed: new Set([featureKey(ID(2))]) })))).toEqual(['Checkout 1/1', '  Saved cards 1/3', '  spec Pay by link 2/3', '  spec Apple Pay 3/3'])
    expect(show(visibleRows(TREE, opts({ view: 'az', filter: 'card' })))).toEqual(['Card token 1/2', 'Saved cards 2/2'])
    expect(show(visibleRows(TREE, opts({ view: 'recent', filter: '  s ' }))).filter((l) => !l.startsWith(' '))).toEqual(['Search 1/3', 'Payments 2/3', 'Saved cards 3/3'])
    expect(visibleRows(TREE, opts({ filter: 'nothing like it' }))).toEqual([])
    // other scripts and full-width letters
    expect(titleMatches('支払い 💳', '支払')).toBe(true)
    expect(titleMatches('Ｃｈｅｃｋｏｕｔ', 'checkout')).toBe(true)
    expect(titleMatches('Checkout', '')).toBe(true)
  })

  test('a feature whose parent is not in the list is shown at the top', () => {
    expect(show(visibleRows([node(1, 'Orphan', 9, 2)], opts()))).toEqual(['Orphan 1/1'])
  })
})

describe('the keyboard model', () => {
  const rows = visibleRows(TREE, opts())
  const k = (focus: string, input: KeyInput, over: { view?: 'tree' | 'az'; mayMove?: boolean } = {}) => treeKey(rows, focus, input, { view: over.view ?? 'tree', mayMove: over.mayMove ?? true, nodes: TREE })
  const F = (n: number) => featureKey(ID(n))

  test('Up, Down, Home and End go through the visible rows; Enter opens', () => {
    expect(k(F(1), press('ArrowDown'))).toEqual({ type: 'focus', key: F(2) })
    expect(k(F(2), press('ArrowUp'))).toEqual({ type: 'focus', key: F(1) })
    expect(k(F(1), press('ArrowUp'))).toBeNull()
    expect(k(F(6), press('ArrowDown'))).toBeNull()
    expect(k(F(4), press('Home'))).toEqual({ type: 'focus', key: F(1) })
    expect(k(F(1), press('End'))).toEqual({ type: 'focus', key: F(6) })
    expect(k(F(4), press('Enter'))).toMatchObject({ type: 'open', row: { key: F(4) } })
    expect(k(specKey(ID(1), ID(81)), press('Enter'))).toMatchObject({ type: 'open', row: { kind: 'spec' } })
    // a row that is gone: the first one
    expect(k('f:gone', press('ArrowDown'))).toEqual({ type: 'focus', key: F(1) })
  })

  test('Right opens a closed feature, then goes to its first child; Left closes an open one, then goes to its parent', () => {
    expect(k(F(1), press('ArrowRight'))).toEqual({ type: 'focus', key: F(2) })
    expect(k(F(1), press('ArrowLeft'))).toEqual({ type: 'toggle', key: F(1), expanded: false })
    expect(k(F(3), press('ArrowLeft'))).toEqual({ type: 'focus', key: F(2) })
    expect(k(F(3), press('ArrowRight'))).toBeNull()
    expect(k(F(5), press('ArrowLeft'))).toBeNull()
    expect(k(specKey(ID(1), ID(81)), press('ArrowLeft'))).toEqual({ type: 'focus', key: F(1) })
    const closed = visibleRows(TREE, opts({ collapsed: new Set([F(1)]) }))
    expect(treeKey(closed, F(1), press('ArrowRight'), { view: 'tree', mayMove: true, nodes: TREE })).toEqual({ type: 'toggle', key: F(1), expanded: true })
  })

  test('Alt with the arrows moves a feature: up and down among its siblings, right under the one before, left after its parent', () => {
    expect(k(F(4), press('ArrowUp', { altKey: true }))).toEqual({ type: 'move', plan: { ok: true, featureId: ID(4), body: { parentId: ID(1), before: ID(2) } } })
    expect(k(F(2), press('ArrowDown', { altKey: true }))).toEqual({ type: 'move', plan: { ok: true, featureId: ID(2), body: { parentId: ID(1), after: ID(4) } } })
    expect(k(F(4), press('ArrowRight', { altKey: true }))).toEqual({ type: 'move', plan: { ok: true, featureId: ID(4), body: { parentId: ID(2) } } })
    expect(k(F(3), press('ArrowLeft', { altKey: true }))).toEqual({ type: 'move', plan: { ok: true, featureId: ID(3), body: { parentId: ID(1), after: ID(2) } } })
    expect(k(F(2), press('ArrowLeft', { altKey: true }))).toEqual({ type: 'move', plan: { ok: true, featureId: ID(2), body: { parentId: null, after: ID(1) } } })
  })

  test('with a filter the moves pass over the siblings the tree hides (found in the hand test: Alt+Up seemed to do nothing)', () => {
    // "search" shows Search alone; blank is no filter
    const shown = shownInTree(TREE, 'search', 'en')
    expect([...(shown ?? [])]).toEqual([ID(5)])
    expect(shownInTree(TREE, '  ', 'en')).toBeNull()
    // Search is first of what shows: Alt+Up is refused instead of moving it above a hidden Checkout
    expect(keyMove(TREE, ID(5), 'ArrowUp', shown)).toEqual({ ok: false, featureId: ID(5), reason: 'first' })
    expect(keyMove(TREE, ID(5), 'ArrowUp')).toEqual({ ok: true, featureId: ID(5), body: { parentId: null, before: ID(1) } })
    // "card" shows Checkout > Saved cards > Card token; Payments is hidden, so Saved cards is also last
    const cards = shownInTree(TREE, 'card', 'en')
    expect(keyMove(TREE, ID(2), 'ArrowDown', cards)).toEqual({ ok: false, featureId: ID(2), reason: 'last' })
    const rows = visibleRows(TREE, opts({ filter: 'card' }))
    expect(treeKey(rows, F(2), press('ArrowDown', { altKey: true }), { view: 'tree', mayMove: true, nodes: TREE, shown: cards })).toEqual({ type: 'move', plan: { ok: false, featureId: ID(2), reason: 'last' } })
  })

  test('refused moves say why: the first or last, nothing before it, the top level, too deep, not in Tree, read only; a spec does not move', () => {
    const reason = (focus: string, arrow: string, over = {}) => {
      const r = k(focus, press(arrow, { altKey: true }), over)
      return r?.type === 'move' && !r.plan.ok ? r.plan.reason : r
    }
    expect(reason(F(1), 'ArrowUp')).toBe('first')
    expect(reason(F(6), 'ArrowDown')).toBe('last')
    expect(reason(F(2), 'ArrowRight')).toBe('noPrevious')
    expect(reason(F(1), 'ArrowLeft')).toBe('top')
    expect(reason(F(4), 'ArrowUp', { view: 'az' })).toBe('notInTree')
    expect(reason(F(4), 'ArrowUp', { mayMove: false })).toBe('readOnly')
    expect(k(specKey(ID(1), ID(81)), press('ArrowUp', { altKey: true }))).toBeNull()
    // five levels: X (fourth level, with Y under it) cannot go under D, its sibling before it
    const deep = [node(1, 'A', null, 1), node(2, 'B', 1, 2), node(3, 'C', 2, 3), node(4, 'D', 3, 4), node(5, 'X', 3, 4), node(6, 'Y', 5, 5)]
    expect(keyMove(deep, ID(5), 'ArrowRight')).toEqual({ ok: false, featureId: ID(5), reason: 'tooDeep' })
    expect(keyMove(deep, ID(6), 'ArrowLeft')).toEqual({ ok: true, featureId: ID(6), body: { parentId: ID(3), after: ID(5) } })
    // other modifiers do nothing
    expect(k(F(1), press('ArrowDown', { ctrlKey: true }))).toBeNull()
    expect(k(F(1), press('ArrowDown', { altKey: true, shiftKey: true }))).toBeNull()
    expect(k(F(1), press('a'))).toBeNull()
  })
})

describe('drops and the tree after a move', () => {
  test('the top quarter of a row is before it, the bottom quarter after it, the middle under it', () => {
    expect([dropZoneAt(0, 40), dropZoneAt(9, 40), dropZoneAt(10, 40), dropZoneAt(30, 40), dropZoneAt(31, 40), dropZoneAt(5, 0)]).toEqual(['before', 'before', 'inside', 'inside', 'after', 'inside'])
  })

  test('a drop nests, places before or after; on itself, on one of its own sub-features or too deep it is refused', () => {
    expect(dropMove(TREE, ID(5), ID(1), 'inside')).toEqual({ ok: true, featureId: ID(5), body: { parentId: ID(1) } })
    expect(dropMove(TREE, ID(5), ID(2), 'before')).toEqual({ ok: true, featureId: ID(5), body: { parentId: ID(1), before: ID(2) } })
    expect(dropMove(TREE, ID(3), ID(6), 'after')).toEqual({ ok: true, featureId: ID(3), body: { parentId: null, after: ID(6) } })
    expect(dropMove(TREE, ID(1), ID(1), 'inside')).toMatchObject({ ok: false, reason: 'self' })
    expect(dropMove(TREE, ID(1), ID(3), 'inside')).toMatchObject({ ok: false, reason: 'cycle' })
    expect(dropMove(TREE, ID(1), ID(3), 'after')).toMatchObject({ ok: false, reason: 'cycle' })
    const deep = [node(1, 'A', null, 1), node(2, 'B', 1, 2), node(3, 'C', 2, 3), node(4, 'D', 3, 4), node(6, 'F', null, 1), node(7, 'G', 6, 2)]
    expect(dropMove(deep, ID(6), ID(4), 'inside')).toMatchObject({ ok: false, reason: 'tooDeep' })
    expect(dropMove(deep, ID(6), ID(4), 'after')).toMatchObject({ ok: true })
    expect(dropMove(deep, ID(9), ID(4), 'after')).toMatchObject({ ok: false, reason: 'notInTree' })
    expect(heightOf(deep, ID(1))).toBe(4)
  })

  test('applyMove gives the tree depth first with new levels; placeOf names the new place', () => {
    const moved = applyMove(TREE, ID(1), { parentId: ID(5) })
    expect(moved.map((n) => `${n.title}@${n.level}`)).toEqual(['Search@1', 'Checkout@2', 'Saved cards@3', 'Card token@4', 'Payments@3', 'account@1'])
    expect(placeOf(moved, ID(1))).toMatchObject({ level: 2, parent: { id: ID(5) }, position: 1, count: 1 })
    const before = applyMove(TREE, ID(6), { parentId: null, before: ID(1) })
    expect(before.map((n) => n.title)).toEqual(['account', 'Checkout', 'Saved cards', 'Card token', 'Payments', 'Search'])
    const after = applyMove(TREE, ID(2), { parentId: ID(1), after: ID(4) })
    expect(after.map((n) => n.title)).toEqual(['Checkout', 'Payments', 'Saved cards', 'Card token', 'Search', 'account'])
    expect(placeOf(after, ID(2))).toMatchObject({ level: 2, position: 2, count: 2 })
    expect(applyMove(TREE, 'nope', { parentId: null })).toEqual(TREE)
  })
})

describe('BIG-1: a long tree', () => {
  /** `roots` features at the top, each with a chain of four below it. */
  const forest = (roots: number): FeatureTreeNode[] =>
    Array.from({ length: roots }, (_, r) => Array.from({ length: 5 }, (_, l): FeatureTreeNode => ({ ...node(1, `R${r} L${l}`, null, l + 1), id: `r${r}l${l}`, parentId: l === 0 ? null : `r${r}l${l - 1}` }))).flat()

  test('how many stand below each, on every level', () => {
    const counts = countsBelow(TREE)
    expect([...counts]).toEqual([[ID(1), 3], [ID(2), 1]])
    // a feature whose parent somebody may not see, and a loop that only a broken tree has: it ends
    expect(countsBelow([{ id: 'a', parentId: 'gone' }, { id: 'b', parentId: 'a' }] as FeatureTreeNode[]).get('a')).toBe(1)
    countsBelow([{ id: 'a', parentId: 'b' }, { id: 'b', parentId: 'a' }] as FeatureTreeNode[])
  })
  test('it opens with its first level only; a short one is open as before', () => {
    expect(closedAtFirst(forest(LONG_TREE / 5), null).size).toBe(0)
    const nodes = forest(LONG_TREE / 5 + 1)
    const closed = closedAtFirst(nodes, null)
    expect(visibleRows(nodes, opts({ collapsed: closed })).map((r) => r.level)).toEqual(Array(LONG_TREE / 5 + 1).fill(1))
    // the last of each chain has nothing to close
    expect(closed.has(featureKey('r0l3'))).toBe(true)
    expect(closed.has(featureKey('r0l4'))).toBe(false)
  })
  test('the way to the feature that somebody came from is open, and it alone', () => {
    const nodes = forest(100)
    const rows = visibleRows(nodes, opts({ collapsed: closedAtFirst(nodes, 'r7l3') }))
    expect(rows).toHaveLength(103)
    expect(rows.filter((r) => r.level > 1).map((r) => r.kind === 'feature' && r.feature.id)).toEqual(['r7l1', 'r7l2', 'r7l3'])
  })
})
