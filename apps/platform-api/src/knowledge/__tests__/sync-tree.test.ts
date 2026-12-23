/** SRC-3: where something is in a source's folders, and what becomes of an original once that is known (sync-tree.ts). */
import { describe, expect, test } from 'bun:test'
import { listedDigest, type ListedItem } from '../sync-rules.ts'
import { FolderTree, outcomeOf, type TreeFolder } from '../sync-tree.ts'

const treeWith = (rows: Array<[id: string, name: string, parent: string | null]>, top: string | null = null, leftOut: string[] = []) =>
  new FolderTree(new Map<string, TreeFolder>(rows.map(([id, name, parent]) => [id, { id, name, parent }])), top, new Set(leftOut))

const LIBRARY: Array<[string, string, string | null]> = [
  ['root', 'root', null],
  ['hr', 'HR', 'root'],
  ['pay', 'Pay', 'hr'],
  ['2026', '2026', 'pay'],
  ['it', 'IT', 'root'],
]

describe('FolderTree', () => {
  test('a path has the names from the top, without the name of the listing itself', () => {
    const tree = treeWith(LIBRARY)
    expect(tree.in('root')).toEqual({ zone: 'in', path: [] })
    expect(tree.in('2026')).toEqual({ zone: 'in', path: ['HR', 'Pay', '2026'] })
    expect(tree.in('hr')).toEqual({ zone: 'in', path: ['HR'] })
    // the same answer when it was asked for something above before
    expect(tree.in('2026')).toEqual({ zone: 'in', path: ['HR', 'Pay', '2026'] })
  })

  test('below a chosen folder paths start there, and everything else is outside', () => {
    const tree = treeWith(LIBRARY, 'hr')
    expect(tree.in('hr')).toEqual({ zone: 'in', path: [] })
    expect(tree.in('2026')).toEqual({ zone: 'in', path: ['Pay', '2026'] })
    expect([tree.in('it'), tree.in('root')]).toEqual([{ zone: 'outside' }, { zone: 'outside' }])
    expect(tree.unlisted).toEqual({ zone: 'outside' })
    expect(treeWith(LIBRARY).unlisted).toEqual({ zone: 'in', path: [] })
  })

  test('what is in a left-out folder is left out at every depth, and what is beside it is not', () => {
    const tree = treeWith(LIBRARY, null, ['pay'])
    expect(tree.in('2026')).toEqual({ zone: 'left_out', path: ['HR', 'Pay', '2026'] })
    expect(tree.in('pay').zone).toBe('left_out')
    expect(tree.in('hr').zone).toBe('in')
    // a left-out folder outside the chosen one stays outside
    expect(treeWith(LIBRARY, 'it', ['pay']).in('2026').zone).toBe('outside')
  })

  test('a folder nobody named, one below it, and a ring of folders are unknown', () => {
    const tree = treeWith([...LIBRARY, ['a', 'A', 'b'], ['b', 'B', 'a'], ['orphan', 'Orphan', 'nowhere']])
    for (const id of ['nowhere', 'orphan', 'a', 'b']) expect(tree.in(id)).toEqual({ zone: 'unknown' })
    expect(tree.in('2026').zone).toBe('in')
  })

  test('two hundred levels and fifty thousand folders are no trouble', () => {
    const deep: Array<[string, string, string | null]> = [['root', 'root', null]]
    for (let i = 0; i < 200; i++) deep.push([`d${i}`, `D${i}`, i === 0 ? 'root' : `d${i - 1}`])
    for (let i = 0; i < 50_000; i++) deep.push([`w${i}`, `W${i}`, `d${i % 200}`])
    const tree = treeWith(deep)
    const at = performance.now()
    for (let i = 0; i < 50_000; i++) expect(tree.in(`w${i}`).zone).toBe('in')
    const place = tree.in('w199')
    expect('path' in place ? place.path.length : 0).toBe(201)
    expect(performance.now() - at).toBeLessThan(5_000)
  })
})

describe('outcomeOf', () => {
  const item: ListedItem = { name: 'a.md', folders: [], url: null, version: '1', modifiedAt: null, contentType: 'text/markdown', size: 4, parent: '2026' }
  const { parent: _parent, ...plain } = item
  const placed: ListedItem = { ...plain, folders: ['HR', 'Pay', '2026'] }
  const row = (over: Partial<Parameters<typeof outcomeOf>[0]> = {}) => ({ externalId: 'x', item, problem: null, heldListed: null, heldState: null, refused: false, ...over })
  const all = treeWith(LIBRARY)

  test('an original gets its folders, and is unchanged when the listing says what the copy has', () => {
    expect(outcomeOf(row(), all, true)).toEqual({ external_id: 'x', action: 'copy', state: 'pending', item: placed, code: null })
    const held = { heldListed: listedDigest(placed), heldState: 'current' }
    expect(outcomeOf(row(held), all, true)).toMatchObject({ action: 'copy', state: 'unchanged' })
    // in another folder, back from the source, or with refused personal data it is looked at again
    expect(outcomeOf(row({ ...held, item: { ...item, parent: 'it' } }), all, true)).toMatchObject({ state: 'pending', item: { folders: ['IT'] } })
    expect(outcomeOf(row({ ...held, heldState: 'withdrawn' }), all, true)).toMatchObject({ state: 'pending' })
    expect(outcomeOf(row({ ...held, refused: true }), all, true)).toMatchObject({ state: 'pending' })
    // without a version only the bytes can tell
    expect(outcomeOf(row({ item: { ...item, version: null }, heldState: 'current' }), all, true)).toMatchObject({ state: 'pending' })
  })

  test('outside the chosen folder it is dropped, or withdrawn when a copy is here', () => {
    const tree = treeWith(LIBRARY, 'it')
    expect(outcomeOf(row(), tree, true)).toMatchObject({ action: 'drop' })
    expect(outcomeOf(row({ heldState: 'withdrawn' }), tree, true)).toMatchObject({ action: 'drop' })
    expect(outcomeOf(row({ heldState: 'current' }), tree, true)).toMatchObject({ action: 'withdraw', state: 'pending', code: null })
    // what is wrong with it does not matter there
    expect(outcomeOf(row({ problem: 'too_large' }), tree, true)).toMatchObject({ action: 'drop' })
  })

  test('a reason leaves it out where it is; a filter takes a copy away, and what the source cannot give does not', () => {
    expect(outcomeOf(row({ problem: 'too_large' }), all, true)).toMatchObject({ action: 'copy', state: 'left_out', code: 'too_large', item: { folders: ['HR', 'Pay', '2026'] } })
    expect(outcomeOf(row({ problem: 'too_large', heldState: 'current' }), all, true)).toMatchObject({ action: 'copy', state: 'left_out', code: 'too_large' })
    expect(outcomeOf(row({ problem: 'filter_size' }), all, true)).toMatchObject({ action: 'copy', state: 'left_out', code: 'filter_size' })
    expect(outcomeOf(row({ problem: 'filter_size', heldState: 'current' }), all, true)).toMatchObject({ action: 'withdraw', state: 'pending', code: 'filter_size' })
    expect(outcomeOf(row({ problem: 'filter_size', heldState: 'withdrawn' }), all, true)).toMatchObject({ action: 'copy', state: 'left_out' })
    const without = treeWith(LIBRARY, null, ['pay'])
    // the folder is the reason a person knows best
    expect(outcomeOf(row({ problem: 'unsupported_type' }), without, true)).toMatchObject({ state: 'left_out', code: 'filter_folder' })
    expect(outcomeOf(row({ heldState: 'current' }), without, false)).toMatchObject({ action: 'withdraw' })
  })

  test('in a folder nobody named, a list of changes cannot place it, and a full listing puts it at the top or outside', () => {
    const lost = row({ item: { ...item, parent: 'nowhere' } })
    expect(outcomeOf(lost, all, false)).toBe('lost')
    expect(outcomeOf(lost, all, true)).toMatchObject({ action: 'copy', item: { folders: [] } })
    expect(outcomeOf(lost, treeWith(LIBRARY, 'hr'), true)).toMatchObject({ action: 'drop' })
  })
})
