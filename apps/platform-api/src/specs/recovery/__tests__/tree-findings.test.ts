import { describe, expect, test } from 'bun:test'
import { plainName, type PartAnswer, type TreeAnswer, type TreeFeature } from '@nexgile/spec-model/product-reading'
import { byFolder, findingsOf, finishedTree, folderNames, keptAnswer, lettersOfPart, withoutPlace, type KeptFinding, type KeyMeaning } from '../tree-findings.ts'

const handbook = { kind: 'knowledge' as const, id: 'k1', title: 'Handbook.pdf' }
const answer = (over: Partial<PartAnswer>): PartAnswer => ({ features: [], shared: [], leftOut: [], ...over })
const feature = (over: Partial<TreeFeature>): TreeFeature => ({ code: 'A', name: 'Returning an order', does: 'A customer sends an order back.', under: null, from: [], alsoReads: [], page: null, differs: [], ...over })
const tree = (over: Partial<TreeAnswer>): TreeAnswer => ({ features: [], shared: [], leftOut: [], ...over })
const kept = (over: Partial<KeptFinding>): KeptFinding => ({ kind: 'feature', name: 'Paying', does: 'A customer pays.', under: null, says: [], isPlan: false, why: null, files: [], alsoReads: [], sources: [], ...over })

describe('what is kept of an answer', () => {
  test('files and documents stand where the keys of the prompt stood', () => {
    const meaning = new Map<string, KeyMeaning>([['F1', 'src/a.ts'], ['F2', 'src/b.ts'], ['F3', 'src/mail.ts']])
    const found = keptAnswer(
      answer({
        features: [{ name: 'Paying', does: 'A customer pays.', under: 'Orders', from: ['F1'], alsoReads: ['F3'], says: ['Free above 80.'], isPlan: false }],
        shared: [{ name: 'Letters', does: 'Sends them.', from: ['F3'] }],
        leftOut: [{ why: 'tools', text: 'Fills a test database', from: ['F2'] }],
      }),
      meaning,
    )
    expect(found.map((f) => [f.kind, f.name, f.files, f.alsoReads, f.why])).toEqual([
      ['feature', 'Paying', ['src/a.ts'], ['src/mail.ts'], null],
      ['shared', 'Letters', ['src/mail.ts'], [], null],
      ['left_out', 'Fills a test database', ['src/b.ts'], [], 'tools'],
    ])
  })
  test('two pieces of one document are one document; two files of a repository are two', () => {
    const readme = { kind: 'repository' as const, id: 'r1', title: 'README.md' }
    const meaning = new Map<string, KeyMeaning>([['D1', handbook], ['D2', { ...handbook }], ['D3', readme], ['D4', { ...readme, title: 'docs/shop.md' }]])
    const [f] = keptAnswer(answer({ features: [{ name: 'Paying', does: '', under: null, from: ['D1', 'D2', 'D3', 'D4'], alsoReads: [], says: [], isPlan: true }] }), meaning)
    expect(f!.sources.map((s) => s.title)).toEqual(['Handbook.pdf', 'README.md', 'docs/shop.md'])
    expect(f!.isPlan).toBe(true)
  })
})

describe('the findings of all parts', () => {
  test('the letters of a part', () => {
    expect([1, 2, 26, 27, 52, 53, 702, 703].map(lettersOfPart)).toEqual(['a', 'b', 'z', 'aa', 'az', 'ba', 'zz', 'aaa'])
  })
  test('each has the id of its part, and files that nobody sorted are findings too', () => {
    const parts = [
      { position: 2, repositoryId: 'app', files: ['lib/pay.dart'], findings: null },
      { position: 1, repositoryId: 'web', files: ['src/a.ts', 'src/b.ts', 'bin/x.ts'], findings: [kept({ files: ['src/a.ts'] })] },
      { position: 3, repositoryId: null, files: [], findings: [kept({ name: 'Gift cards', isPlan: true, sources: [handbook] })] },
    ]
    const { findings, found } = findingsOf(parts, new Map([['web', 'acme/web'], ['app', 'acme/app']]))
    expect(findings.map((f) => [f.id, f.kind, f.code?.files ?? null, f.code?.repository ?? f.document])).toEqual([
      ['a1', 'feature', 1, 'acme/web'],
      ['a2', 'unsorted', 1, 'acme/web'],
      ['a3', 'unsorted', 1, 'acme/web'],
      ['b1', 'unsorted', 1, 'acme/app'],
      ['c1', 'feature', null, 'Handbook.pdf'],
    ])
    expect(findings.map((f) => f.name)).toEqual(['Paying', 'b.ts', 'x.ts', 'pay.dart', 'Gift cards'])
    expect(found.find((f) => f.id === 'b1')!.code!.files).toEqual(['lib/pay.dart'])
    expect(found.find((f) => f.id === 'c1')!.code).toBeNull()
    // one repository needs no name
    expect(findingsOf(parts.slice(1, 2), new Map([['web', 'acme/web']])).findings[0]!.code!.repository).toBeNull()
  })
  test('what only uses files of others names these, and has no files', () => {
    const { findings } = findingsOf([{ position: 1, repositoryId: 'web', files: ['src/a.ts'], findings: [kept({ files: ['src/a.ts'] }), kept({ name: 'Buying again', alsoReads: ['src/a.ts'] })] }], new Map())
    expect(findings.map((f) => f.code)).toEqual([{ files: 1, places: ['/'], repository: null }, { files: 0, places: ['src/a.ts'], repository: null }])
    expect(findings[1]!.document).toBeNull()
  })
  test('files stay with the ones of their folder, and go one folder up only when there are too many', () => {
    const files = ['x.ts', 'a/b/c.ts', 'a/b/d.ts', 'a/e/f.ts']
    expect(byFolder(files, 3)).toEqual([['x.ts'], ['a/b/c.ts', 'a/b/d.ts'], ['a/e/f.ts']])
    expect(byFolder(files, 2)).toEqual([['x.ts'], ['a/b/c.ts', 'a/b/d.ts', 'a/e/f.ts']])
    expect(byFolder(files, 1)).toEqual([files])
  })
  test('many files that nobody sorted are a few rows, and none is missing', () => {
    const files = Array.from({ length: 300 }, (_, i) => `src/${i % 40}/${i % 3}/f${i}.ts`)
    const groups = byFolder(files, 12)
    expect(groups.length).toBeLessThanOrEqual(12)
    expect(groups.flat().sort()).toEqual([...files].sort())
    expect(byFolder(['a.ts', 'b.ts'], 1)).toEqual([['a.ts', 'b.ts']])
    expect(byFolder([], 5)).toEqual([])
  })
  test('the names of the folders, those in many places first', () => {
    expect(folderNames(['a/api/x.ts', 'b/api/y.ts', 'b/ui/deep/z.ts', 'root.ts'])).toEqual(['api', 'a', 'b', 'deep', 'ui'])
  })
})

describe('the end of a tree', () => {
  const folders = new Set(['search', 'orders'].map(plainName))
  test('what has no place: code only', () => {
    const { findings } = findingsOf([{ position: 1, repositoryId: 'web', files: ['a.ts'], findings: [kept({ files: ['a.ts'] }), kept({ alsoReads: ['a.ts'] })] }, { position: 2, repositoryId: null, files: [], findings: [kept({ sources: [handbook] })] }], new Map())
    expect(withoutPlace(tree({}), findings).map((f) => f.id)).toEqual(['a1'])
    expect(withoutPlace(tree({ features: [feature({ from: ['a1'] })] }), findings)).toEqual([])
  })
  test('of a product without code what a document asks for has a place too', () => {
    const { findings } = findingsOf([{ position: 1, repositoryId: null, files: [], findings: [kept({ sources: [handbook] }), kept({ kind: 'left_out', why: 'not_wanted', sources: [handbook] })] }], new Map())
    expect(withoutPlace(tree({}), findings, true).map((f) => f.kind)).toEqual(['feature'])
    expect(withoutPlace(tree({ leftOut: [{ why: 'not_wanted', text: 'Paying', from: [findings[0]!.id] }] }), findings, true)).toEqual([])
  })
  test('a name that is still a folder is taken from the sentence; one that may be right stays', () => {
    const { features } = finishedTree(
      tree({
        features: [
          feature({ code: 'S', name: 'Search', does: 'A customer finds a product by its name, colour or price.' }),
          feature({ code: 'O', name: 'orders', does: 'Orders.' }),
          feature({ code: 'C', name: 'Customer service', does: 'Somebody answers.' }),
          feature({ code: 'R', name: 'Returning an order' }),
          feature({ code: 'R2', name: 'Returning an order', does: 'Staff books a return.' }),
        ],
      }),
      [],
      folders,
    )
    expect(features.map((f) => f.name)).toEqual(['A customer finds a product by its name', 'orders (O)', 'Customer service', 'Returning an order', 'Staff books a return'])
  })
  test('each page of the project is there once, with its own name', () => {
    const pages = [{ key: 'P1', name: 'Search', places: [] }, { key: 'P2', name: 'Opening hours', places: [] }]
    const { features } = finishedTree(tree({ features: [feature({ code: 'SEA', name: 'Finding things', page: 'P1' })] }), pages, folders)
    expect(features.map((f) => [f.code, f.name, f.page])).toEqual([['SEA', 'Search', 'P1'], ['OH', 'Opening hours', 'P2']])
    // a page that somebody deleted meanwhile gives no name
    expect(finishedTree(tree({ features: [feature({ name: 'Finding things', page: 'P9' })] }), [], folders).features.map((f) => f.name)).toEqual(['Finding things'])
  })
})
