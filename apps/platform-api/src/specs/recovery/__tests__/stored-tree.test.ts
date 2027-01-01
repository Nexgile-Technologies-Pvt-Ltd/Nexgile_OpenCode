/** WHL-1: the tree that the agents made, as the run keeps it for the page on which a person changes it. */
import { describe, expect, test } from 'bun:test'
import { RECOVERY_TREE_LIMITS as L } from '@nexgile/platform-client'
import { treeCount } from '@nexgile/spec-model/product-tree'
import { placedLeftOut, storedLeftOut, storedTree, type StoredTreeContext } from '../stored-tree.ts'
import type { PlacedFeature } from '../tree-places.ts'

const feature = (code: string, over: Partial<PlacedFeature> = {}): PlacedFeature => ({ code, name: `Doing ${code}`, sentence: `People do ${code}.`, under: null, places: [{ repositoryId: 'shop', path: `src/${code.toLowerCase()}/`, files: 4 }], files: 4, sources: [], differs: [], page: null, ...over })
const context = (over: Partial<StoredTreeContext> = {}): StoredTreeContext => {
  let n = 0
  return { names: new Map([['shop', 'acme/shop'], ['app', 'acme/app']]), sources: new Map([['k1', { kind: 'document', title: 'Handbook.md' }], ['k2', { kind: 'recording', title: 'Interview.m4a' }]]), newId: () => `id${++n}`, ...over }
}
const tree = (features: PlacedFeature[], over: Partial<Parameters<typeof storedTree>[0]> = {}): Parameters<typeof storedTree>[0] => ({ features, shared: [], leftOut: [], count: { files: 0, inFeatures: 0, shared: 0, leftOut: 0 }, read: [], pageOf: new Map(), ...over })

describe('the tree that a run keeps', () => {
  test('the features stand one below the other in their order, with their codes, places and pages', () => {
    const { features } = storedTree(tree([feature('CAT'), feature('ORD', { page: 'P1' }), feature('ORD-RET', { under: 'ORD', places: [{ repositoryId: 'app', path: 'app/returns/', files: 4 }, { repositoryId: 'shop', path: 'src/mail.ts', files: 0, alsoRead: true }] }), feature('CAT-A', { under: 'CAT' })], { pageOf: new Map([['P1', 'doc-1']]) }), context())
    expect(features.map((f) => [f.code, features.find((p) => p.id === f.parentId)?.code ?? null, f.position, f.documentId])).toEqual([
      ['CAT', null, 1, null],
      ['CAT-A', 'CAT', 1, null],
      ['ORD', null, 2, 'doc-1'],
      ['ORD-RET', 'ORD', 1, null],
    ])
    expect(features[3]!.places).toEqual([
      { repositoryId: 'app', repository: 'acme/app', path: 'app/returns/', files: 4 },
      { repositoryId: 'shop', repository: 'acme/shop', path: 'src/mail.ts', files: 0, alsoRead: true },
    ])
  })

  test('what pages tell already is left out by nobody, with the titles of these pages', () => {
    const { features } = storedTree(tree([feature('CAT'), feature('ORD'), feature('ORD-RET', { under: 'ORD' })]), context({ already: new Map([['CAT', ['Catalogue', 'x'.repeat(600)]], ['ORD-RET', ['Orders', 'Returns']]]) }))
    expect(features.map((f) => [f.code, f.state, f.changed, f.changedBy, f.leftWith])).toEqual([['CAT', 'left_out', [], null, null], ['ORD', 'in', [], null, null], ['ORD-RET', 'left_out', [], null, null]])
    expect(features[2]!.reason).toBe('Orders, Returns')
    expect(features[0]!.reason).toHaveLength(L.reasonChars)
    expect(features[0]!.reason).toStartWith('Catalogue, xxx')
    expect(treeCount(features, { leftOut: [], shared: [] })).toMatchObject({ files: 12, inFeatures: 4, leftOut: 8 })
    // known since the last run, and no page can be named
    expect(storedTree(tree([feature('CAT')]), context({ already: new Map([['CAT', []]]) })).features[0]).toMatchObject({ state: 'left_out', reason: null, changed: [] })
  })

  test('a source is what it is today, and one that not everybody may open any more is not named', () => {
    const sources: PlacedFeature['sources'] = [{ kind: 'knowledge', id: 'k2', title: 'as it was called' }, { kind: 'knowledge', id: 'gone', title: 'Board minutes.md' }, { kind: 'repository', id: 'shop', title: 'docs/guide.md' }]
    const { features } = storedTree(tree([feature('ORD', { sources })]), context())
    expect(features[0]!.sources).toEqual([
      { kind: 'recording', fileId: 'k2', title: 'Interview.m4a', at: null },
      { kind: 'repository', fileId: null, title: 'docs/guide.md', at: null },
    ])
  })

  test('#2421: an answer names the features that it asks for by their ids; one that is not in the tree is nobody', () => {
    const questions = [{ ask: 'Shall people see who did what?', why: 'x', answers: [{ say: 'Yes', pro: '', con: '', wants: ['LOG', 'NO'] }, { say: 'No', pro: '', con: '', wants: ['NO'] }, { say: 'Later', pro: '', con: '' }], recommended: 0 }]
    const { features, questions: stored } = storedTree(tree([feature('CAT'), feature('LOG', { idea: 'why' })], { questions }), context())
    expect(stored![0]!.options).toEqual([{ label: 'Yes', pro: '', con: '', wants: [features[1]!.id] }, { label: 'No', pro: '', con: '' }, { label: 'Later', pro: '', con: '' }])
  })

  test('a difference says both sides, and in short who says what', () => {
    const differs: PlacedFeature['differs'] = [
      { kind: 'differs', short: 'the handbook says 14 days', text: 'The handbook says 14 days and the code 30.', a: 'Handbook.md', b: 'src/returns.ts', rests: null },
      { kind: 'missing', short: '', text: 'x'.repeat(400), a: null, b: null, rests: null },
    ]
    const [first, second] = storedTree(tree([feature('ORD', { differs })]), context()).features[0]!.differences
    expect(first).toEqual({ kind: 'differs', short: 'the handbook says 14 days', text: 'The handbook says 14 days and the code 30. (Handbook.md; src/returns.ts)' })
    expect([second!.short.length, second!.short.endsWith('…'), second!.text]).toEqual([120, true, 'x'.repeat(400)])
    // one that was there when the page was written says so
    const known = (code: string) => storedTree(tree([feature('ORD', { differs })]), context({ known: new Map([[code, new Set([1])]]) })).features[0]!.differences.map((d) => d.known)
    expect(known('ORD')).toEqual([undefined, true])
    expect(known('PAY')).toEqual([undefined, undefined])
  })

  test('of too many places the largest stay, and the number of files stays whole', () => {
    const places = Array.from({ length: L.places + 50 }, (_, i) => ({ repositoryId: 'shop', path: `src/p${i}/`, files: i < 50 ? 1 : 3 }))
    const files = places.reduce((sum, p) => sum + p.files, 0)
    const [kept] = storedTree(tree([feature('BIG', { places, files })]), context()).features
    expect([kept!.places.length, kept!.files, kept!.places.some((p) => p.files === 1)]).toEqual([L.places, files, false])
  })

  test('every file is there once: in a feature, a shared part or left out', () => {
    const stored = storedTree(
      tree([feature('A'), feature('B', { under: 'A', files: 7 })], {
        shared: [{ name: 'Mail', sentence: 'Sends letters.', files: 2, places: [{ repositoryId: 'shop', path: 'src/mail/', files: 2 }] }],
        leftOut: [{ why: 'tests', text: '', kind: 'tests', files: 5, places: [{ repositoryId: 'shop', path: 'test/', files: 5 }] }, { why: 'no_code', text: 'Texts of the pages', files: 1, places: [] }],
      }),
      context(),
    )
    expect(treeCount(stored.features, stored)).toEqual({ files: 19, inFeatures: 11, shared: 2, leftOut: 6 })
    expect(stored.leftOut).toEqual([
      { why: 'tests', text: '', kind: 'tests', files: 5, places: [{ repositoryId: 'shop', repository: 'acme/shop', path: 'test/', files: 5 }] },
      { why: 'no_code', text: 'Texts of the pages', files: 1, places: [] },
    ])
  })

  test('what the plan left out comes back as it was, but for a repository that is gone', () => {
    const rows = [{ why: 'tests' as const, text: '', kind: 'tests' as const, files: 5, places: [{ repositoryId: 'shop', path: 'test/', files: 5 }] }]
    const names = context().names
    expect(placedLeftOut(storedLeftOut(rows, names))).toMatchObject(rows)
    expect(placedLeftOut([{ why: 'tests', text: '', files: 5, places: [{ repositoryId: null, repository: 'acme/gone', path: 'test/', files: 5 }] }])[0]!.places).toEqual([])
  })
})
