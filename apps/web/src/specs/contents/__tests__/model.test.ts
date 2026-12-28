/** DOC-7: the rows, the filter, the keys and the drops of the specification's contents, with no page. */
import { describe, expect, test } from 'bun:test'
import type { ContentsSpec, SpecContents, SpecFolder } from '@nexgile/platform-client'
import { arrowMove, dropOn, folderChoices, isFiltered, itemsOf, neighbours, NO_FILTER, partKey, partRows, pathNames, treeAfter, totalsOf, zoneAt, type PartRow } from '../model'
import { closedAtStart, parseViewState, ROWS_OPEN_AT_START, type TreeViewState } from '../view-state'

const folder = (id: string, parentId: string | null, position: string, name = id, description: string | null = null): SpecFolder => ({ id, parentId, position, name, description, updatedAt: '2026-12-27T10:00:00.000Z' })
const spec = (id: string, over: Partial<ContentsSpec> = {}): ContentsSpec => ({
  id, projectId: 'p', slug: id, title: `Spec ${id}`, type: 'feature', workflow: { flow: 'requirements-first', designLevel: null, approvals: {} } as unknown as ContentsSpec['workflow'],
  repositoryId: null, documents: [], createdBy: null, createdAt: '2026-12-27T10:00:00.000Z', updatedAt: '2026-12-27T10:00:00.000Z', workItems: { total: 0, done: 0 }, finished: false, ...over,
})

/** 1 Shop (1.1 Checkout (1.1.1 cart, 1.1.2 pay), 1.2 look), 2 Back office (empty); loose: the vision and `loose`. */
const contents: SpecContents = {
  enabled: true, mayEdit: true, partial: false,
  tree: {
    folders: [folder('shop', null, 'i'), folder('checkout', 'shop', 'i', 'Checkout', 'From the cart to the order'), folder('back', null, 'r', 'Back office')],
    places: [
      { kind: 'spec', id: 'cart', folderId: 'checkout', position: 'i' },
      { kind: 'spec', id: 'pay', folderId: 'checkout', position: 'r' },
      { kind: 'spec', id: 'look', folderId: 'shop', position: 'r' },
    ],
  },
  specs: [spec('cart', { workItems: { total: 4, done: 1 } }), spec('pay', { type: 'bugfix', finished: true, workItems: { total: 2, done: 2 } }), spec('look', { title: 'Façade' }), spec('loose')],
  documents: [{ id: 'vision', kind: 'product', name: 'vision', title: 'Vision', updatedAt: '2026-12-27T10:00:00.000Z' }],
}
const { folders } = contents.tree
const items = itemsOf(contents)
const rows = partRows(folders, items)
const row = (key: string) => rows.find((r) => r.key === key)!
const names = (list: readonly PartRow[]) => list.map((r) => `${r.number}${r.number ? ' ' : ''}${r.key}`)

describe('the rows', () => {
  test('folders with what is in them, numbered; then what is in no folder', () => {
    expect(names(rows)).toEqual(['1 folder:shop', '1.1 folder:checkout', '1.1.1 spec:cart', '1.1.2 spec:pay', '1.2 spec:look', '2 folder:back', 'document:vision', 'spec:loose'])
    expect(rows.map((r) => [r.level, r.posinset, r.setsize, r.hasChildren])).toEqual([[1, 1, 2, true], [2, 1, 2, true], [3, 1, 2, false], [3, 2, 2, false], [2, 2, 2, false], [1, 2, 2, false], [1, 1, 2, false], [1, 2, 2, false]])
  })

  test('a closed folder hides all that is in it, and a number does not change', () => {
    expect(names(partRows(folders, items, { closed: new Set(['shop']) }))).toEqual(['1 folder:shop', '2 folder:back', 'document:vision', 'spec:loose'])
    expect(names(partRows(folders, items, { closed: new Set(['checkout']) }))).toEqual(['1 folder:shop', '1.1 folder:checkout', '1.2 spec:look', '2 folder:back', 'document:vision', 'spec:loose'])
  })

  test('one folder alone, with the numbers of the whole', () => {
    expect(names(partRows(folders, items, { within: 'checkout' }))).toEqual(['1.1 folder:checkout', '1.1.1 spec:cart', '1.1.2 spec:pay'])
  })

  test('the filter: words in any case and without their accents, with the folders on the way', () => {
    const found = partRows(folders, items, { filter: { ...NO_FILTER, text: 'facade' } })
    expect(found.map((r) => [r.key, r.onTheWay])).toEqual([['folder:shop', true], ['spec:look', false]])
    // a folder that matches, by its line too, shows with all that is in it
    expect(names(partRows(folders, items, { filter: { ...NO_FILTER, text: 'CART order' } }))).toEqual(['1 folder:shop', '1.1 folder:checkout', '1.1.1 spec:cart', '1.1.2 spec:pay'])
    expect(names(partRows(folders, items, { filter: { ...NO_FILTER, type: 'bugfix' } }))).toEqual(['1 folder:shop', '1.1 folder:checkout', '1.1.2 spec:pay'])
    expect(names(partRows(folders, items, { filter: { ...NO_FILTER, type: 'document' } }))).toEqual(['document:vision'])
    expect(names(partRows(folders, items, { filter: { ...NO_FILTER, phase: 'finished' } }))).toEqual(['1 folder:shop', '1.1 folder:checkout', '1.1.2 spec:pay'])
    expect(partRows(folders, items, { filter: { ...NO_FILTER, text: 'nothing like it' } })).toEqual([])
    expect([isFiltered(NO_FILTER), isFiltered({ ...NO_FILTER, text: '  ' }), isFiltered({ ...NO_FILTER, type: 'feature' })]).toEqual([false, false, true])
  })

  test('the totals of a folder hold those of the folders in it', () => {
    const totals = totalsOf(folders, items)
    expect(totals.get('shop')).toMatchObject({ specs: 3, finished: 1, items: 6, done: 3 })
    expect(totals.get('back')).toMatchObject({ specs: 0 })
    expect(totals.get(null)).toMatchObject({ specs: 4, documents: 1 })
  })

  test('the part before and after one, over the borders of folders', () => {
    expect(neighbours(folders, items, 'spec:pay')).toMatchObject({ number: '1.1.2', before: { key: 'spec:cart' }, after: { key: 'spec:look' } })
    expect(neighbours(folders, items, 'spec:look')).toMatchObject({ number: '1.2', before: { key: 'spec:pay' }, after: null })
    expect(neighbours(folders, items, 'spec:loose')).toBeNull()
    expect(pathNames(folders, 'checkout')).toEqual(['shop', 'Checkout'])
    expect(folderChoices(folders, items).map((c) => `${c.number} ${c.name} ${c.level}`)).toEqual(['1 shop 1', '1.1 Checkout 2', '2 Back office 1'])
  })
})

describe('moves', () => {
  const arrow = (key: string, a: 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight') => arrowMove(folders, items, rows, key, a)
  const cart = { kind: 'spec' as const, id: 'cart' }

  test('Alt with an arrow', () => {
    expect(arrow('spec:cart', 'ArrowUp')).toMatchObject({ ok: false, reason: 'first' })
    expect(arrow('spec:cart', 'ArrowDown')).toEqual({ ok: true, body: { entries: [cart], to: 'checkout', after: { kind: 'spec', id: 'pay' } } })
    expect(arrow('spec:cart', 'ArrowRight')).toMatchObject({ ok: false, reason: 'noFolderBefore' })
    expect(arrow('spec:cart', 'ArrowLeft')).toEqual({ ok: true, body: { entries: [cart], to: 'shop', after: { kind: 'folder', id: 'checkout' } } })
    // at the top there are folders only
    expect(arrow('spec:look', 'ArrowLeft')).toMatchObject({ ok: true, body: { to: null } })
    expect(arrow('spec:look', 'ArrowRight')).toMatchObject({ ok: true, body: { to: 'checkout' } })
    expect(arrow('folder:back', 'ArrowRight')).toMatchObject({ ok: true, body: { to: 'shop' } })
    expect(arrow('folder:shop', 'ArrowLeft')).toMatchObject({ ok: false, reason: 'top' })
    expect(arrow('folder:back', 'ArrowDown')).toMatchObject({ ok: false, reason: 'last' })
    expect(arrow('spec:loose', 'ArrowUp')).toMatchObject({ ok: false, reason: 'loose' })
    expect(arrow('spec:loose', 'ArrowRight')).toMatchObject({ ok: true, body: { to: 'back' } })
  })

  test('where on a row a drop goes', () => {
    const someFolder = [{ kind: 'folder' as const, id: 'back' }]
    expect([2, 20, 38].map((y) => zoneAt(row('folder:checkout'), [cart], y, 40))).toEqual(['before', 'inside', 'after'])
    // beside a folder of the top there is no place for a spec
    expect([2, 20, 38].map((y) => zoneAt(row('folder:shop'), [cart], y, 40))).toEqual(['inside', 'inside', 'inside'])
    expect([2, 20, 38].map((y) => zoneAt(row('folder:shop'), someFolder, y, 40))).toEqual(['before', 'inside', 'after'])
    expect([2, 38].map((y) => zoneAt(row('spec:pay'), [cart], y, 40))).toEqual(['before', 'after'])
  })

  test('drops, and why one is refused', () => {
    expect(dropOn(folders, items, [cart], row('folder:back'), 'inside')).toEqual({ ok: true, body: { entries: [cart], to: 'back' } })
    expect(dropOn(folders, items, [cart], row('spec:look'), 'before')).toEqual({ ok: true, body: { entries: [cart], to: 'shop', before: { kind: 'spec', id: 'look' } } })
    expect(dropOn(folders, items, [cart], row('spec:cart'), 'before')).toBeNull()
    expect(dropOn(folders, items, [cart], row('spec:loose'), 'before')).toEqual({ ok: true, body: { entries: [cart], to: null } })
    expect(dropOn(folders, items, [{ kind: 'folder', id: 'shop' }], row('folder:checkout'), 'inside')).toEqual({ ok: false, reason: 'cycle', key: 'folder:shop' })
  })

  test('the tree after a move is what the rules say, and null when they refuse it', () => {
    const next = treeAfter(contents.tree, items, { entries: [cart], to: null })!
    expect(next.places.map((p) => p.id)).toEqual(['pay', 'look'])
    expect(names(partRows(next.folders, itemsOf({ ...contents, tree: next }))).slice(0, 3)).toEqual(['1 folder:shop', '1.1 folder:checkout', '1.1.1 spec:pay'])
    expect(treeAfter(contents.tree, items, { entries: [{ kind: 'folder', id: 'shop' }], to: 'checkout' })).toBeNull()
  })
})

describe('the keyboard', () => {
  const key = (at: string, k: string, over: Partial<{ altKey: boolean; ctrlKey: boolean; shiftKey: boolean }> = {}, mayMove = true, list = rows) => partKey(list, at, { key: k, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, ...over }, mayMove)

  test('goes through the rows, opens, closes, chooses and moves', () => {
    expect(key('folder:shop', 'ArrowDown')).toEqual({ type: 'focus', key: 'folder:checkout' })
    expect(key('folder:shop', 'ArrowUp')).toBeNull()
    expect(key('folder:shop', 'End')).toEqual({ type: 'focus', key: 'spec:loose' })
    expect(key('spec:loose', 'Home')).toEqual({ type: 'focus', key: 'folder:shop' })
    expect(key('folder:shop', 'ArrowLeft')).toEqual({ type: 'toggle', folderId: 'shop', open: false })
    expect(key('folder:shop', 'ArrowRight', {}, true, partRows(folders, items, { closed: new Set(['shop']) }))).toEqual({ type: 'toggle', folderId: 'shop', open: true })
    expect(key('folder:shop', 'ArrowRight')).toEqual({ type: 'focus', key: 'folder:checkout' })
    expect(key('spec:cart', 'ArrowLeft')).toEqual({ type: 'focus', key: 'folder:checkout' })
    expect(key('spec:cart', 'Enter')).toMatchObject({ type: 'open' })
    expect(key('folder:back', 'Enter')).toBeNull()
    expect(key('spec:cart', ' ')).toEqual({ type: 'select', key: 'spec:cart' })
    expect(key('spec:cart', 'ArrowUp', { altKey: true })).toEqual({ type: 'move', arrow: 'ArrowUp' })
  })

  test('leaves the keys of the browser alone, and a reader moves and chooses nothing', () => {
    expect(key('spec:cart', 'ArrowUp', { ctrlKey: true })).toBeNull()
    expect(key('spec:cart', 'f')).toBeNull()
    expect(key('spec:cart', 'ArrowUp', { altKey: true }, false)).toBeNull()
    expect(key('spec:cart', ' ', {}, false)).toBeNull()
  })
})

describe('what a browser keeps', () => {
  test('only what it understands', () => {
    const tree = { toggled: [], here: null, only: 'all' as const }
    expect(parseViewState('{"view":"contents","closed":["a",3]}')).toEqual({ view: 'contents', closed: ['a'], tree })
    for (const text of [null, '', '{', '7', '{"view":"other","closed":"a"}', '{"tree":7}']) expect(parseViewState(text)).toEqual({ view: null, closed: null, tree })
  })
  test('PGE-4: how the tree beside a document was left', () => {
    const tree = { toggled: [['spec:a', true], ['features', false]], here: { of: 'spec:a', closed: ['folder:b'] }, only: 'mine' }
    expect(parseViewState(JSON.stringify({ view: null, closed: null, tree })).tree).toEqual(tree as TreeViewState)
    const odd = { toggled: [['spec:a', 'yes'], ['spec:b'], 7, ['spec:c', false]], here: { closed: ['folder:b'] }, only: 'yours' }
    expect(parseViewState(JSON.stringify({ tree: odd })).tree).toEqual({ toggled: [['spec:c', false]], here: null, only: 'all' })
    // a browser does not keep more and more of it: the oldest go
    const many = parseViewState(JSON.stringify({ tree: { toggled: Array.from({ length: 1_000 }, (_, i) => [`spec:${i}`, true]) } })).tree.toggled
    expect([many.length, many.at(-1)]).toEqual([400, ['spec:999', true]])
  })
  test('a long index starts closed', () => {
    expect(closedAtStart([{ id: 'a' }], ROWS_OPEN_AT_START)).toEqual([])
    expect(closedAtStart([{ id: 'a' }], ROWS_OPEN_AT_START + 1)).toEqual(['a'])
  })
})
