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
    // WLK-3: a feature with the name of a page that the answer forgot is that page, and so is only one of them
    const forgot = finishedTree(tree({ features: [feature({ code: 'OPN', name: 'Opening  Hours', from: ['a1'] }), feature({ code: 'SEA', name: 'Search', page: 'P1' }), feature({ code: 'SE2', name: 'search' })] }), pages, folders).features
    expect(forgot.map((f) => [f.code, f.page, f.from.length])).toEqual([['OPN', 'P2', 1], ['SEA', 'P1', forgot[1]!.from.length], ['SE2', null, forgot[2]!.from.length]])
    // a page that somebody deleted meanwhile gives no name
    expect(finishedTree(tree({ features: [feature({ name: 'Finding things', page: 'P9' })] }), [], folders).features.map((f) => f.name)).toEqual(['Finding things'])
  })
  test('a page with another name since is not written a second time under the old one when something new stands below it, and its code is there', () => {
    const pages = [{ key: 'P1', name: 'Paying an order', places: [] }, { key: 'P2', name: 'Ordering', places: [] }]
    const paying = (over: Partial<TreeFeature> = {}) => feature({ code: 'CHG', name: 'Charging a card', from: ['a1', 'a2'], ...over })
    const review = feature({ code: 'CHG-REV', name: 'Reviews', under: 'CHG', from: ['a3'] })
    const made = (features: TreeFeature[], on: Record<string, string>) => finishedTree(tree({ features }), pages, folders, new Map(Object.entries(on))).features.map((f) => [f.name, f.page, f.under, f.from, f.alsoReads])
    const told = { a1: 'P1', a2: 'P1' }
    expect(made([paying(), review], told)).toEqual([['Paying an order', 'P1', null, ['a1', 'a2'], []], ['Reviews', null, 'CHG', ['a3'], []], ['Ordering', 'P2', null, [], []]])
    // with nothing new below it, it is said to be written already, and the page has its code all the same
    const row = ['Charging a card', null, null, ['a1', 'a2'], []]
    const page = ['Paying an order', 'P1', null, [], ['a1', 'a2']]
    expect(made([paying()], told)).toEqual([row, page, ['Ordering', 'P2', null, [], []]])
    expect(made([paying(), { ...review }], { ...told, a3: 'P2' })).toEqual([row, ['Reviews', null, 'CHG', ['a3'], []], page, ['Ordering', 'P2', null, [], ['a3']]])
    // in doubt it stays: two pages speak of it, one of its parts is on none, the tree has the page, or nothing was compared
    for (const [features, on] of [[[paying(), review], { a1: 'P1', a2: 'P2' }], [[paying(), review], { a1: 'P1' }], [[feature({ code: 'PAY', name: 'Paying', page: 'P1', from: ['a9'] }), paying(), review], told], [[paying(), review], {}]] as const)
      expect(made([...features], on).find(([name]) => name === 'Charging a card')?.[1]).toBeNull()
    // only one of them is the page
    expect(made([paying({ from: ['a1'] }), review, feature({ code: 'CAR', name: 'Cards', from: ['a2'] }), feature({ code: 'CAR-NEW', name: 'New cards', under: 'CAR', from: ['a4'] })], told).map(([name, on]) => [name, on])).toEqual([['Paying an order', 'P1'], ['Reviews', null], ['Cards', null], ['New cards', null], ['Ordering', 'P2']])
  })
  describe('WHL-7: the pages stand as they stand in the project', () => {
    const page = (key: string, name: string, under: string | null, code: string | null = null, about = '') => ({ key, name, places: [], under, code, about })
    const rows = (made: ReturnType<typeof finishedTree>) => made.features.map((f) => [f.code, f.name, f.under])
    test('with their letters, their order and what is above them; what the agent found besides goes below them, and its code follows', () => {
      const pages = [page('P1', 'Invoices', null, 'INV', 'Suppliers send them.'), page('P2', 'Approving', 'P1', 'APP'), page('P3', 'Paying', null), page('P4', 'Reminders', 'P3', 'REM')]
      const made = finishedTree(
        tree({
          features: [
            feature({ code: 'NEW', name: 'What was found only in the code', from: ['a1'] }),
            feature({ code: 'BKG', name: 'Bookkeeping of a company', from: [] }),
            feature({ code: 'BKG-PAY', name: 'Paying something', under: 'BKG', page: 'P3', from: ['a2'] }),
            feature({ code: 'BKG-APP', name: 'Two people approve', under: 'BKG', page: 'P2', from: ['a3'] }),
            feature({ code: 'BKG-APP-DEP', name: 'Somebody stands in', under: 'BKG-APP', from: ['a4'] }),
            feature({ code: 'APP', name: 'A phone application', from: ['a5'] }),
          ],
        }),
        pages,
        folders,
      )
      expect(rows(made)).toEqual([
        ['INV', 'Invoices', null],
        ['APP', 'Approving', 'INV'],
        ['APP-DEP', 'Somebody stands in', 'APP'],
        // the agent's letters while the page has no numbers
        ['PAY', 'Paying', null],
        ['REM', 'Reminders', 'PAY'],
        ['NEW', 'What was found only in the code', null],
        // the letters of a page are its own, so another feature gets others; the heading that only held pages is gone
        ['APP2', 'A phone application', null],
      ])
      expect(made.features[0]!.does).toBe('Suppliers send them.')
      expect(made.features.find((f) => f.page === 'P3')!.from).toEqual(['a2'])
    })
    test('a heading stays as long as something new is below it, and a feature without anything of its own that was none', () => {
      const made = finishedTree(
        tree({ features: [feature({ code: 'SHO', name: 'Shopping for a gift', from: [] }), feature({ code: 'SHO-A', name: 'Wrapping it', under: 'SHO', from: ['a1'] }), feature({ code: 'SHO-B', name: 'Sending it', under: 'SHO', page: 'P1' }), feature({ code: 'ONE', name: 'By itself', from: [] })] }),
        [page('P1', 'Sending it', null, 'SEN')],
        folders,
      )
      expect(rows(made)).toEqual([['SEN', 'Sending it', null], ['SHO', 'Shopping for a gift', null], ['SHO-A', 'Wrapping it', 'SHO'], ['ONE', 'By itself', null]])
    })
    test('two pages with the same letters, letters that are none, and pages five levels deep', () => {
      const chain = ['P1', 'P2', 'P3', 'P4', 'P5'].map((key, i) => page(key, `Level ${i + 1} of it`, i === 0 ? null : `P${i}`, i === 1 ? 'AB' : i === 2 ? 'AB' : i === 3 ? 'not one' : null))
      const made = finishedTree(tree({ features: [feature({ code: 'X', name: 'Something new', under: null, from: ['a1'] }), ...chain.map((p) => feature({ code: p.key, name: p.name, page: p.key })), feature({ code: 'P5-N', name: 'Below the last level', under: 'P5', from: ['a2'] })] }), chain, folders)
      const codes = made.features.map((f) => f.code)
      expect(new Set(codes).size).toBe(codes.length)
      expect(codes.filter((c) => c === 'AB')).toHaveLength(1)
      // no sixth level: it stands beside the last page
      const last = made.features.find((f) => f.name === 'Below the last level')!
      expect(last.under).toBe(made.features.find((f) => f.page === 'P4')!.code)
      expect(made.features.map((f) => f.name)).toHaveLength(7)
    })
    test('a thousand pages are in place at once', () => {
      const pages = Array.from({ length: 1000 }, (_, i) => page(`P${i + 1}`, `Page number ${i + 1}`, i % 10 === 0 ? null : `P${i - (i % 10) + 1}`, `C${i + 1}`))
      const at = performance.now()
      const made = finishedTree(tree({ features: [] }), pages, folders)
      expect(performance.now() - at).toBeLessThan(1_500)
      expect(made.features).toHaveLength(1000)
      expect(made.features[11]).toMatchObject({ code: 'C12', under: 'C11' })
    })
  })
})
