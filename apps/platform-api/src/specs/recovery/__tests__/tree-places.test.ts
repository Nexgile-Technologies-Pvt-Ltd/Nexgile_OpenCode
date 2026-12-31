import { describe, expect, test } from 'bun:test'
import type { TreeAnswer, TreeFeature } from '@nexgile/spec-model/product-reading'
import { placeFiles, placesByOwner, unreadRows, withNeighbours, type FoundThing } from '../tree-places.ts'

const feature = (code: string, from: string[], over: Partial<TreeFeature> = {}): TreeFeature => ({ code, name: `Name of ${code}`, does: 'x', under: null, from, alsoReads: [], page: null, differs: [], ...over })
const code = (id: string, repositoryId: string, files: string[], alsoReads: string[] = []): FoundThing => ({ id, code: { repositoryId, files, alsoReads }, sources: [] })

describe('files that nobody named', () => {
  test('go where the files beside them went, else those of the folder above', () => {
    const owners = withNeighbours(['a/x/1', 'a/x/2', 'a/x/3', 'a/y/4', 'b/5'], new Map([['a/x/1', 7], ['a/x/2', 7], ['b/5', 3]]))
    expect(Object.fromEntries(owners)).toEqual({ 'a/x/1': 7, 'a/x/2': 7, 'a/x/3': 7, 'a/y/4': 7, 'b/5': 3 })
  })

  test('stay without one when nobody has any file of the repository', () => {
    expect([...withNeighbours(['a/1'], new Map()).values()]).toEqual([null])
  })
})

describe('places', () => {
  test('whole folders where one has all of it, else its own files or single ones', () => {
    const places = placesByOwner(new Map([['src/a/1', 1], ['src/a/deep/2', 1], ['src/b/3', 1], ['src/b/4', 1], ['src/b/deep/5', 2], ['src/c/6', 1], ['src/c/7', 2], ['main', 2]]))
    expect(places.get(1)).toEqual([{ path: 'src/a/', files: 2 }, { path: 'src/b/*', files: 2 }, { path: 'src/c/6', files: 1 }])
    expect(places.get(2)).toEqual([{ path: 'main', files: 1 }, { path: 'src/b/deep/', files: 1 }, { path: 'src/c/7', files: 1 }])
  })

  test('the whole repository', () => {
    expect(placesByOwner(new Map([['a', 0], ['b/c', 0]])).get(0)).toEqual([{ path: '/', files: 2 }])
  })
})

describe('the tree of a run', () => {
  const answer: TreeAnswer = {
    features: [feature('CART', ['a1', 'b1', 'd1'], { differs: [{ kind: 'differs', short: 's', text: 't', a: 'd1', b: 'a1' }] }), feature('CART-P', ['a2'], { under: 'CART', alsoReads: ['a1'] })],
    shared: [{ name: 'Mail', does: 'x', from: ['a3'] }],
    leftOut: [{ why: 'tools', text: 'Scripts', from: ['a4'] }, { why: 'plan_only', text: 'Gift cards', from: ['d2'] }, { why: 'unused', text: 'Nothing any more', from: [] }],
  }
  const found: FoundThing[] = [
    code('a1', 'web', ['src/cart/a.ts', 'src/cart/b.ts']),
    code('a2', 'web', ['src/pay/a.ts'], ['src/mail/m.ts', 'src/pay/a.ts']),
    code('a3', 'web', ['src/mail/m.ts']),
    code('a4', 'web', ['bin/seed.ts']),
    code('b1', 'app', ['lib/cart.dart']),
    { id: 'd1', code: null, sources: [{ kind: 'knowledge', id: 'k1', title: 'Handbook' }] },
    { id: 'd2', code: null, sources: [{ kind: 'knowledge', id: 'k1', title: 'Handbook' }] },
  ]
  const repositories = [
    { repositoryId: 'web', code: ['src/cart/a.ts', 'src/cart/b.ts', 'src/cart/forgotten.ts', 'src/pay/a.ts', 'src/mail/m.ts', 'bin/seed.ts'], unread: new Map([['tests' as const, ['test/a.test.ts', 'test/b.test.ts']]]) },
    { repositoryId: 'app', code: ['lib/cart.dart'], unread: new Map([['tests' as const, ['test/c_test.dart']]]) },
    { repositoryId: 'odd', code: ['x/y.ts'], unread: new Map() },
  ]
  const tree = placeFiles(answer, found, repositories, unreadRows(repositories))

  test('a document that only a difference names is a source of the feature, once', () => {
    const odd = { kind: 'differs' as const, short: 's', text: 't', a: 'd1', b: 'a1' }
    const { features } = placeFiles({ features: [feature('CART', ['a1'], { differs: [odd, { ...odd, a: null, b: 'd2' }] })], shared: [], leftOut: [] }, found, repositories, [])
    expect(features[0]!.sources).toEqual([{ kind: 'knowledge', id: 'k1', title: 'Handbook' }])
  })
  test('a difference rests on all that its sides stand in; one side that stands in nothing says so', () => {
    const things: FoundThing[] = [...found, { id: 'p1', code: null, sources: [] }]
    const differs = (a: string | null, b: string | null) => ({ kind: 'differs' as const, short: 's', text: 't', a, b })
    const { features } = placeFiles({ features: [feature('PAY', ['a2'], { differs: [differs('d1', 'a2'), differs('d1', null), differs('p1', 'a2'), differs(null, null)] })], shared: [], leftOut: [] }, things, repositories, [])
    const handbook = [{ kind: 'knowledge', id: 'k1', title: 'Handbook' }]
    // what the code only reads is a part of what it does
    expect(features[0]!.differs.map((d) => d.rests as unknown)).toEqual([{ sources: handbook, files: ['src/pay/a.ts', 'src/mail/m.ts', 'src/pay/a.ts'].map((path) => ({ repositoryId: 'web', path })) }, { sources: handbook, files: [] }, null, { sources: [], files: [] }])
  })
  test('one feature in two repositories, with what the document says', () => {
    expect(tree.features[0]).toEqual({
      code: 'CART',
      name: 'Name of CART',
      sentence: 'x',
      under: null,
      places: [{ repositoryId: 'web', path: 'src/cart/', files: 3 }, { repositoryId: 'app', path: '/', files: 1 }],
      files: 4,
      sources: [{ kind: 'knowledge', id: 'k1', title: 'Handbook' }],
      differs: [{ kind: 'differs', short: 's', text: 't', a: 'Handbook', b: 'src/cart/a.ts', rests: { sources: [{ kind: 'knowledge', id: 'k1', title: 'Handbook' }], files: [{ repositoryId: 'web', path: 'src/cart/a.ts' }, { repositoryId: 'web', path: 'src/cart/b.ts' }] } }],
      page: null,
    })
  })

  test('what a feature only reads counts nothing there', () => {
    expect(tree.features[1]!.files).toBe(1)
    expect(tree.features[1]!.places).toEqual([
      { repositoryId: 'web', path: 'src/pay/', files: 1 },
      { repositoryId: 'web', path: 'src/cart/a.ts', files: 0, alsoRead: true },
      { repositoryId: 'web', path: 'src/cart/b.ts', files: 0, alsoRead: true },
      { repositoryId: 'web', path: 'src/mail/m.ts', files: 0, alsoRead: true },
    ])
  })

  test('what is left out: an entry without files is there only when it is a plan', () => {
    expect(tree.leftOut.map((o) => [o.why, o.text, o.files])).toEqual([['tools', 'Scripts', 1], ['plan_only', 'Gift cards', 0], ['not_sorted', '', 1], ['tests', '', 3]])
  })

  test('the count is all files, and its parts are the sum', () => {
    expect(tree.count).toEqual({ files: 11, inFeatures: 5, shared: 1, leftOut: 5 })
    const inPlaces = [...tree.features, ...tree.shared, ...tree.leftOut].flatMap((e) => e.places).reduce((n, p) => n + p.files, 0)
    expect(inPlaces).toBe(11)
  })
})

test('the sum holds for three made-up repositories of thousands of files, however bad the answer is', () => {
  let seed = 7
  const random = (n: number) => (seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) % n
  for (let round = 0; round < 20; round++) {
    const repositories = ['a', 'b', 'c'].map((repositoryId) => ({
      repositoryId,
      code: [...new Set(Array.from({ length: random(3_000) }, () => `d${random(5)}/e${random(9)}/${random(3) === 0 ? `f${random(4)}/` : ''}x${random(9_000)}.ts`))],
      unread: new Map([['tests' as const, Array.from({ length: random(50) }, (_, i) => `t/${i}.test.ts`)]]),
    }))
    const found = repositories.flatMap((r) => Array.from({ length: 12 }, (_, i) => code(`${r.repositoryId}${i}`, r.repositoryId, r.code.filter((_, n) => n % 17 === i))))
    // findings named by several entries, by none, and that do not exist
    const ids = () => Array.from({ length: random(6) }, () => `${'abcz'[random(4)]}${random(14)}`)
    const answer: TreeAnswer = { features: Array.from({ length: 9 }, (_, i) => feature(`F${i}`, ids(), { alsoReads: ids() })), shared: [{ name: 's', does: '', from: ids() }], leftOut: [{ why: 'tools', text: 't', from: ids() }] }
    const { count, ...tree } = placeFiles(answer, found, repositories, unreadRows(repositories))
    expect(count.files).toBe(repositories.reduce((n, r) => n + r.code.length + r.unread.get('tests')!.length, 0))
    expect(count.inFeatures + count.shared + count.leftOut).toBe(count.files)
    expect([...tree.features, ...tree.shared, ...tree.leftOut].reduce((n, e) => n + e.files, 0)).toBe(count.files)
  }
})

test('a folder stands for what was left out only when all of it is that, and each file has its line', () => {
  const rows = unreadRows([{ repositoryId: 'web', code: ['src/cart/a.ts', 'src/pay/b.ts'], unread: new Map([['tests' as const, ['src/cart/a.test.ts', 'test/x.ts', 'test/deep/y.ts']], ['settings' as const, ['README.md']]]) }])
  expect(rows).toEqual([
    { why: 'tests', text: '', kind: 'tests', files: 3, places: [{ repositoryId: 'web', path: 'src/cart/a.test.ts', files: 1 }, { repositoryId: 'web', path: 'test/', files: 2 }] },
    { why: 'no_code', text: '', kind: 'settings', files: 1, places: [{ repositoryId: 'web', path: 'README.md', files: 1 }] },
  ])
})
