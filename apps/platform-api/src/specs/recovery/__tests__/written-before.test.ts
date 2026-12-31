/** WLK-3: what of a second run's tree the pages of the project tell already. */
import { describe, expect, test } from 'bun:test'
import type { TreeAnswer, TreeFeature, TreeFinding } from '@nexgile/spec-model/product-reading'
import type { FoundThing, PlacedDifference, PlacedFeature, PlacedPath } from '../tree-places.ts'
import { changedFiles, droppedBefore, foundFeatures, knownDifferences, leftOutAgain, toldFindings, toldPages, treeAfterBefore, withNewFeatures, writtenBefore, type CodeNow, type ToldCode } from '../written-before.ts'

const CODE = ['README.ts', 'src/basket/basket.ts', 'src/basket/merge.ts', 'src/basket/deep/limits.ts', 'src/orders/number.ts', 'src/orders/place.ts', 'src/stock/told.ts', 'src/routes.ts']
const at = (path: string, over: Partial<PlacedPath> = {}): PlacedPath => ({ repositoryId: 'shop', path, files: 1, ...over })
const feature = (code: string, places: PlacedPath[], over: Partial<PlacedFeature> = {}): PlacedFeature => ({ code, name: code, sentence: '', under: null, places, files: places.length, sources: [], differs: [], page: null, ...over })
const now = (over: Partial<CodeNow> = {}): CodeNow => ({ repositories: [{ repositoryId: 'shop', code: CODE }], compared: new Set(['shop']), changed: new Set(), ...over })
const TITLES = new Map([['b', 'Shopping basket'], ['o', 'Placing an order'], ['v', 'Vouchers'], ['p', 'Paying'], ['s', 'Shipping']])
/** Pages by the file, each with how often it names it. */
const told = (pages: Record<string, Record<string, number>>, over: Partial<ToldCode> = {}): ToldCode => ({ pages: new Map(Object.entries(pages).map(([path, of]) => [`shop:${path}`, new Map(Object.entries(of))])), titles: TITLES, unwritten: [], documents: new Map([['handbook', new Map([['o', 2], ['b', 1]])], ['letter', new Map()]]), shared: [], leftOut: [], dropped: [], passed: [], isWhole: true, ...over })
const BASKET = { 'src/basket/basket.ts': { b: 3, v: 1 }, 'src/basket/merge.ts': { b: 8 }, 'src/basket/deep/limits.ts': { b: 1 } }
const out = (features: PlacedFeature[], t: ToldCode, n = now()) => Object.fromEntries(writtenBefore(features, n, t))

describe('what a person left out of the last tree', () => {
  const no = (reason: string | null, ...places: PlacedPath[]) => ({ reason, places })
  const dropped = (features: PlacedFeature[], t: ToldCode, n = now()) => Object.fromEntries(droppedBefore(features, n, t))
  const t = told({}, { dropped: [no('We sell no vouchers any more.', at('src/basket/merge.ts'), at('src/basket/deep/')), no(null, at('src/stock/'))] })

  test('stays out with its reason under another name and in another cut, and one without a reason too', () => {
    expect(dropped([feature('VCH', [at('src/basket/merge.ts')]), feature('LIM', [at('src/basket/deep/limits.ts'), at('src/routes.ts', { alsoRead: true })]), feature('STK', [at('src/stock/told.ts')])], t)).toEqual({ VCH: 'We sell no vouchers any more.', LIM: 'We sell no vouchers any more.', STK: null })
    // of two that are one now the reason that was given counts
    expect(dropped([feature('ONE', [at('src/stock/told.ts'), at('src/basket/merge.ts')])], t)).toEqual({ ONE: 'We sell no vouchers any more.' })
  })

  test('comes back when a file of it is new, says something else or was in no feature that was left out, and when a document came that speaks of it', () => {
    const voucher = (over: Partial<PlacedFeature> = {}) => [feature('VCH', [at('src/basket/merge.ts')], over)]
    expect(dropped(voucher(), t, now({ changed: new Set(['shop:src/basket/merge.ts']) }))).toEqual({})
    expect(dropped([feature('VCH', [at('src/basket/')])], t)).toEqual({})
    expect(dropped(voucher(), t, now({ compared: new Set() }))).toEqual({})
    expect(dropped(voucher({ sources: [{ kind: 'knowledge', id: 'handbook', title: 'handbook.md' }] }), t)).toEqual({ VCH: 'We sell no vouchers any more.' })
    expect(dropped(voucher({ sources: [{ kind: 'knowledge', id: 'minutes', title: 'minutes.md' }] }), t)).toEqual({})
    // a page is there, or nothing of its own: nobody said no to that
    expect(dropped(voucher({ page: 'P1' }), t)).toEqual({})
    expect(dropped([feature('VCH', [at('src/basket/merge.ts', { alsoRead: true })])], t)).toEqual({})
    expect(dropped(voucher(), told({}))).toEqual({})
  })

  test('a feature stays with a part that stays; one that holds nothing but what is out is not left empty in the tree', () => {
    const tree = (part: string) => [feature('SHP', []), feature('VCH', [at('src/basket/merge.ts')], { under: 'SHP' }), feature('LIM', [at(part)], { under: 'VCH' })]
    expect(dropped(tree('src/routes.ts'), t)).toEqual({})
    const all = tree('src/basket/deep/limits.ts')
    const no = droppedBefore(all, now(), t)
    expect([...no.keys()].toSorted()).toEqual(['LIM', 'VCH'])
    // nobody wrote a page of it, so none is named
    expect(Object.fromEntries(writtenBefore(all, now(), t, no))).toEqual({ SHP: [] })
    // beside a part that pages tell of
    const beside = [...all, feature('BSK', [at('src/basket/basket.ts')], { under: 'SHP' })]
    const both = told({ 'src/basket/basket.ts': { b: 3 } }, { dropped: t.dropped })
    expect(Object.fromEntries(writtenBefore(beside, now(), both, droppedBefore(beside, now(), both)))).toEqual({ SHP: ['Shopping basket'], BSK: ['Shopping basket'] })
  })
})

describe('what differed already when the pages were written', () => {
  const HANDBOOK = { kind: 'knowledge' as const, id: 'handbook', title: 'handbook.md' }
  const differs = (paths: string[], over: Partial<PlacedDifference> = {}, sources: PlacedFeature['sources'] = [HANDBOOK]): PlacedDifference => ({ kind: 'differs', short: '', text: '7 days or 30', a: 'handbook.md', b: 'code', rests: { sources, files: paths.map((path) => ({ repositoryId: 'shop', path })) }, ...over })
  const basket = (of: PlacedDifference[], over: Partial<PlacedFeature> = {}) => feature('BSK', [at('src/basket/')], { page: 'P1', sources: [HANDBOOK], differs: of, ...over })
  const known = (f: PlacedFeature, n = now(), t = told(BASKET), leftOut: Parameters<typeof knownDifferences>[4] = []) => Object.fromEntries([...knownDifferences([f], n, t, new Map([['P1', 'b'], ['P2', 'o']]), leftOut)].map(([code, list]) => [code, [...list]]))
  const changed = (...paths: string[]) => now({ changed: new Set(paths.map((path) => `shop:${path}`)) })
  const MERGE = differs(['src/basket/merge.ts'])
  const BOTH = [MERGE, differs(['src/basket/basket.ts'])]

  test('is known while both sides are as they were: a change beside it makes only that one new', () => {
    expect(known(basket(BOTH))).toEqual({ BSK: [0, 1] })
    expect(known(basket(BOTH), changed('src/basket/merge.ts'))).toEqual({ BSK: [1] })
    expect(known(basket(BOTH), changed('src/basket/merge.ts', 'src/basket/basket.ts'))).toEqual({})
    expect(known(basket(BOTH), changed('src/routes.ts'))).toEqual({ BSK: [0, 1] })
  })

  test('is new when a document came or changed since, also one of two that disagree with each other', () => {
    const minutes = { kind: 'knowledge' as const, id: 'minutes', title: 'minutes.md' }
    expect(known(basket([differs([], {}, [HANDBOOK, minutes]), differs([], {}, [HANDBOOK, { ...HANDBOOK, id: 'letter' }])], { sources: [HANDBOOK, minutes] }))).toEqual({ BSK: [1] })
    // a guide in the repository
    const readme = { kind: 'repository' as const, id: 'shop', title: 'README.ts' }
    expect(known(basket([differs(['src/basket/merge.ts'], {}, [readme])]))).toEqual({ BSK: [0] })
    expect(known(basket([differs(['src/basket/merge.ts'], {}, [readme])]), changed('README.ts'))).toEqual({})
  })

  test('with one side only, "nothing in the code does it", all of the feature and of what its page names has to be as it was', () => {
    const missing = basket([differs([], { b: null, notBuilt: true })])
    expect(known(missing)).toEqual({ BSK: [0] })
    expect(known(missing, changed('src/routes.ts'))).toEqual({ BSK: [0] })
    // built since, in a file of the feature
    expect(known(missing, changed('src/basket/deep/limits.ts'))).toEqual({})
    // in one that only its page names
    expect(known(missing, changed('src/orders/place.ts'), told({ ...BASKET, 'src/orders/place.ts': { b: 1 } }))).toEqual({})
    expect(known(missing, changed('src/orders/place.ts'), told({ ...BASKET, 'src/orders/place.ts': { o: 1 } }))).toEqual({ BSK: [0] })
    // and one that the page names and that is gone
    expect(known(missing, now(), told({ ...BASKET, 'src/basket/gone.ts': { b: 1 } }))).toEqual({})
    // a test that it names was never read, and is there
    const tests = told({ ...BASKET, 'src/basket/test/basket.test.ts': { b: 1 } })
    expect(known(missing, now(), tests, [{ places: [at('src/basket/test/')] }])).toEqual({ BSK: [0] })
    expect(known(missing, now(), tests, [{ places: [at('src/orders/test/'), at('src/basket/test/', { repositoryId: 'app' })] }])).toEqual({})
    // left out by a person or an agent, and changed: that is code
    expect(known(missing, changed('src/basket/merge.ts'), told(BASKET), [{ places: [at('src/basket/')] }])).toEqual({})
    expect(known(basket([differs([], { b: null })], { sources: [HANDBOOK, { ...HANDBOOK, id: 'minutes' }] }))).toEqual({})
    // the agent named neither side
    expect(known(basket([differs([], { a: null, b: null }, [])]))).toEqual({ BSK: [0] })
    expect(known(basket([differs([], { a: null, b: null }, [])]), changed('src/basket/merge.ts'))).toEqual({})
  })

  test('in doubt it is new: no page yet, a side that nobody can look up, a file that was not there, code that nobody compared', () => {
    expect(known(basket(BOTH, { page: null }))).toEqual({})
    expect(known(basket([{ ...MERGE, rests: null }]))).toEqual({})
    expect(known(basket([differs(['src/basket/not-there.ts'])]))).toEqual({})
    expect(known(basket(BOTH), now({ compared: new Set() }))).toEqual({})
    expect(known(basket([]))).toEqual({})
  })

  test('90,000 files that pages name, and 1,000 features with ten differences each, take no time that anybody notices', () => {
    const code = Array.from({ length: 90_000 }, (_, i) => `src/a${i % 1_000}/b${i % 7}/file${i}.ts`)
    const features = Array.from({ length: 1_000 }, (_, i) => feature(`F${i}`, [at(`src/a${i}/`)], { page: `P${i}`, sources: [HANDBOOK], differs: Array.from({ length: 10 }, (_, k) => (k % 2 ? differs([], { b: null }) : differs([`src/a${i}/b${i % 7}/file${i}.ts`]))) }))
    const t = { ...told({}), pages: new Map(code.map((path, i) => [`shop:${path}`, new Map([[`d${i % 1_000}`, 1]])])) }
    const from = performance.now()
    const all = knownDifferences(features, now({ repositories: [{ repositoryId: 'shop', code }], changed: new Set(['shop:src/a0/b0/file0.ts']) }), t, new Map(features.map((_, i) => [`P${i}`, `d${i}`])), [])
    expect([all.size, all.get('F1')?.size, all.has('F0')]).toEqual([999, 10, false])
    expect(performance.now() - from).toBeLessThan(2_000)
  })
})

describe('what pages tell already', () => {
  test('all of its files are as they were and pages tell of them: it is left out, with the pages that tell most of it', () => {
    expect(out([feature('BSK', [at('src/basket/')])], told(BASKET))).toEqual({ BSK: ['Shopping basket'] })
    // the page that says most stands first, and at most three
    const many = { 'src/orders/number.ts': { o: 2, p: 6, s: 5, v: 4, b: 5 } }
    expect(out([feature('ORD', [at('src/orders/number.ts')])], told(many))).toEqual({ ORD: ['Paying', 'Shipping', 'Shopping basket'] })
  })

  test('every way in which a place names its files', () => {
    const all = told(Object.fromEntries(CODE.map((path) => [path, { b: 1 }])))
    const some = told({ ...BASKET, 'README.ts': { b: 1 } })
    for (const [place, isOut] of [['/', false], ['*', true], ['src/basket/', true], ['src/basket/*', true], ['src/*', false], ['src/', false], ['src/basket/merge.ts', true], ['src/orders/', false]] as const) {
      expect([place, Object.keys(out([feature('A', [at(place)])], some)).length]).toEqual([place, Number(isOut)])
      expect([place, Object.keys(out([feature('A', [at(place)])], all)).length]).toEqual([place, 1])
    }
    // the files at the top are not those of a folder, nor the files of a folder those below it
    expect(out([feature('A', [at('src/basket/*')])], told({ 'src/basket/basket.ts': { b: 1 }, 'src/basket/merge.ts': { b: 1 } }))).toEqual({ A: ['Shopping basket'] })
    expect(out([feature('A', [at('src/basket/')])], told({ 'src/basket/basket.ts': { b: 1 }, 'src/basket/merge.ts': { b: 1 } }))).toEqual({})
  })

  test('it stays in when a file of its own is new or changed, when it reads a new one, and when no page tells of one', () => {
    const basket = feature('BSK', [at('src/basket/'), at('src/routes.ts', { alsoRead: true, files: 0 })])
    const routes = { ...BASKET, 'src/routes.ts': { o: 9 } }
    expect(out([basket], told(BASKET))).toEqual({ BSK: ['Shopping basket'] })
    expect(out([basket], told(routes), now({ changed: new Set(['shop:src/basket/merge.ts']) }))).toEqual({})
    // the lines that came to a file that all features go through are told where that file is; a new file is told nowhere
    expect(out([basket], told(routes), now({ changed: new Set(['shop:src/routes.ts']) }))).toEqual({ BSK: ['Shopping basket'] })
    expect(out([basket], told(BASKET), now({ changed: new Set(['shop:src/routes.ts']) }))).toEqual({})
    // a file of the same name elsewhere
    expect(out([basket], told(BASKET), now({ changed: new Set(['app:src/routes.ts', 'shop:src/stock/told.ts']) }))).toEqual({ BSK: ['Shopping basket'] })
    expect(out([feature('ORD', [at('src/orders/')])], told({ 'src/orders/number.ts': { o: 4 } }))).toEqual({})
  })

  test('a feature that only stands in files of others: told while they are as they were, and new as soon as one of them says something else', () => {
    const guest = [feature('GST', [at('src/orders/place.ts', { alsoRead: true }), at('src/routes.ts', { alsoRead: true })])]
    const t = told({ 'src/orders/place.ts': { o: 5, p: 1 } })
    expect(out(guest, t)).toEqual({ GST: ['Placing an order'] })
    expect(out(guest, t, now({ changed: new Set(['shop:src/orders/place.ts']) }))).toEqual({})
    // the other file is as it was, and told; this one is not
    expect(out(guest, t, now({ changed: new Set(['shop:src/routes.ts']) }))).toEqual({})
    expect(out(guest, told({}))).toEqual({})
    expect(out(guest, { ...t, unwritten: [at('src/routes.ts')] })).toEqual({})
  })

  test('it stays in when its files are of a feature that the last run did not get to, or whose page is gone', () => {
    const t = told({ ...BASKET, 'src/orders/number.ts': { o: 2 }, 'src/orders/place.ts': { o: 2 } }, { unwritten: [at('src/orders/*')] })
    expect(out([feature('BSK', [at('src/basket/')]), feature('ORD', [at('src/orders/')])], t)).toEqual({ BSK: ['Shopping basket'] })
  })

  test('it stays in when a document came after the last run, or one that changed since asks for what is not built', () => {
    const basket = (over: Partial<PlacedFeature>) => [feature('BSK', [at('src/basket/')], over)]
    const source = (id: string) => ({ sources: [{ kind: 'knowledge' as const, id, title: `${id}.md` }] })
    expect(out(basket(source('handbook')), told(BASKET))).toEqual({ BSK: ['Shopping basket'] })
    expect(out(basket(source('minutes')), told(BASKET))).toEqual({})
    // what is not built was not built then either, unless the document that asks for it says something else now
    const guide = { sources: [{ kind: 'repository' as const, id: 'shop', title: 'README.md' }] }
    const differs = [{ kind: 'code_and_document' as never, short: '', text: '', a: null, b: null, notBuilt: true as const, rests: null }]
    const readme = now({ changed: new Set(['shop:README.md']) })
    expect(out(basket({ ...guide, differs }), told(BASKET))).toEqual({ BSK: ['Shopping basket'] })
    expect(out(basket({ ...guide, differs }), told(BASKET), readme)).toEqual({})
    expect(out(basket(guide), told(BASKET), readme)).toEqual({ BSK: ['Shopping basket'] })
    expect(out(basket({ differs }), told(BASKET), readme)).toEqual({ BSK: ['Shopping basket'] })
  })

  test('a repository that is new or cannot be compared: its features stay, and those that stand in both', () => {
    const both = now({ repositories: [{ repositoryId: 'shop', code: CODE }, { repositoryId: 'app', code: ['src/basket/basket.ts'] }] })
    const features = [feature('BSK', [at('src/basket/')]), feature('APP', [at('/', { repositoryId: 'app' })]), feature('TWO', [at('src/basket/'), at('/', { repositoryId: 'app' })])]
    expect(out(features, told(BASKET), both)).toEqual({ BSK: ['Shopping basket'] })
    expect(out(features, told(BASKET), { ...both, compared: new Set() })).toEqual({})
  })

  test('features with a page are never left out; one above a part that stays stays with it, and a heading goes with its parts', () => {
    const t = told({ ...BASKET, 'src/orders/number.ts': { o: 2 } })
    const part = (code: string, place: string, under: string, over: Partial<PlacedFeature> = {}) => feature(code, [at(place)], { under, ...over })
    expect(out([feature('BSK', [at('src/basket/')], { page: 'P1' })], t)).toEqual({})
    // the part that stays is new
    expect(out([feature('BSK', [at('src/basket/')]), part('BSK-A', 'src/orders/number.ts', 'BSK'), part('BSK-B', 'src/stock/told.ts', 'BSK')], t)).toEqual({ 'BSK-A': ['Placing an order'] })
    expect(out([feature('ALL', []), part('ALL-A', 'src/orders/number.ts', 'ALL'), part('ALL-B', 'src/basket/', 'ALL')], t)).toEqual({ ALL: ['Shopping basket'], 'ALL-A': ['Placing an order'], 'ALL-B': ['Shopping basket'] })
    // new parts of a page that is there
    expect(out([feature('BSK', [at('src/basket/')], { page: 'P1' }), part('BSK-A', 'src/orders/number.ts', 'BSK')], t)).toEqual({ 'BSK-A': ['Placing an order'] })
  })

  test('a feature of which only documents speak: the pages that rest on them tell it, once the last run got through all of them', () => {
    const paper = (...ids: string[]) => [feature('GIF', [], { sources: ids.map((id) => ({ kind: 'knowledge' as const, id, title: `${id}.md` })) })]
    const readme = { kind: 'repository' as const, id: 'shop', title: 'README.md' }
    expect(out(paper('handbook'), told(BASKET))).toEqual({ GIF: ['Placing an order', 'Shopping basket'] })
    expect(out(paper('handbook'), told(BASKET, { isWhole: false }))).toEqual({})
    expect(out(paper('handbook', 'minutes'), told(BASKET))).toEqual({})
    // no page rests on it: the last run knew it, and made none
    expect(out(paper('letter'), told(BASKET))).toEqual({ GIF: [] })
    expect(out(paper('letter'), told(BASKET, { isWhole: false }))).toEqual({})
    // of one that rests on nothing nobody can say it
    expect(out(paper(), told(BASKET))).toEqual({})
    const both = [feature('GIF', [], { sources: [...paper('handbook')[0]!.sources, readme] })]
    expect(out(both, told(BASKET))).toEqual({ GIF: ['Placing an order', 'Shopping basket'] })
    expect(out(both, told(BASKET), now({ changed: new Set(['shop:README.md']) }))).toEqual({})
    // a heading above one that is told goes with it
    expect(out([feature('TOP', []), feature('GIF', [], { ...paper('handbook')[0]!, under: 'TOP' })], told(BASKET))).toMatchObject({ TOP: ['Placing an order', 'Shopping basket'] })
  })

  test('code that was a shared part counts as told, beside code that a page tells of and alone', () => {
    const shared = [{ name: 'Routes', places: [at('src/*')] }]
    const both = [feature('SHO', [at('src/routes.ts'), at('src/basket/')])]
    expect(out(both, told(BASKET))).toEqual({})
    expect(out(both, told(BASKET, { shared }))).toEqual({ SHO: ['Shopping basket'] })
    expect(out(both, told(BASKET, { shared }), now({ changed: new Set(['shop:src/routes.ts']) }))).toEqual({})
    expect(out([feature('SHO', [at('src/routes.ts')])], told(BASKET, { shared }))).toEqual({ SHO: [] })
  })

  test('what the last run left out since an earlier one had it stays known, until its code changes', () => {
    const loyalty = [feature('LOY', [at('src/routes.ts')])]
    const t = told(BASKET, { passed: [at('src/routes.ts')] })
    expect(out(loyalty, told(BASKET))).toEqual({})
    expect(out(loyalty, t)).toEqual({ LOY: [] })
    expect(out(loyalty, t, now({ changed: new Set(['shop:src/routes.ts']) }))).toEqual({})
    // what the last run was to write and did not is missing, also when another feature of it was passed over
    expect(out(loyalty, { ...t, unwritten: [at('src/routes.ts')] })).toEqual({})
  })

  test('90,000 files and 1,000 features take no time that anybody notices', () => {
    const code = Array.from({ length: 90_000 }, (_, i) => `src/a${i % 1_000}/b${i % 7}/c/file${i}.ts`)
    const features = Array.from({ length: 1_000 }, (_, i) => feature(`F${i}`, [at(`src/a${i}/`), ...Array.from({ length: 40 }, (_, k) => at(code[(i * 97 + k) % code.length]!, { alsoRead: true }))]))
    const t: ToldCode = { ...told({}), pages: new Map(code.map((path) => [`shop:${path}`, new Map([['b', 1]])])) }
    const from = performance.now()
    expect(writtenBefore(features, now({ repositories: [{ repositoryId: 'shop', code }] }), t).size).toBe(1_000)
    expect(performance.now() - from).toBeLessThan(5_000)
  })
})

describe('what the agent of the tree is told of each finding', () => {
  const KEYS = [{ id: 'b', key: 'P1' }, { id: 'o', key: 'P2' }, { id: 'v', key: 'P3' }]
  const see = (thing: Partial<FoundThing>, t = told(BASKET), n = now()) => {
    const [one] = toldFindings([{ id: 'a1', kind: 'feature' } as TreeFinding], [{ id: 'a1', code: null, sources: [], ...thing }], n, t, KEYS)
    return one!.told
  }
  const code = (files: string[], alsoReads: string[] = []) => ({ code: { repositoryId: 'shop', files, alsoReads } })

  test('the pages that say most of its code, and its files that changed since', () => {
    expect(see(code(['src/basket/basket.ts', 'src/basket/merge.ts']))).toEqual({ on: ['P1'], changed: [] })
    expect(see(code(['src/basket/basket.ts']))).toEqual({ on: ['P1', 'P3'], changed: [] })
    expect(see(code(['src/basket/basket.ts', 'src/routes.ts']), told(BASKET), now({ changed: new Set(['shop:src/routes.ts', 'shop:src/basket/merge.ts']) }))).toEqual({ on: ['P1', 'P3'], changed: ['src/routes.ts'] })
    // of a page that came after the tree was asked for there is no key
    expect(see(code(['src/orders/place.ts']), told({ 'src/orders/place.ts': { p: 4, o: 2 } }))).toEqual({ on: ['P2'], changed: [] })
  })

  test('new code is on no page, and what the last run made no page of is known', () => {
    expect(see(code(['src/stock/told.ts']), told(BASKET), now({ changed: new Set(['shop:src/stock/told.ts']) }))).toEqual({ on: [], changed: ['src/stock/told.ts'] })
    expect(see(code(['src/stock/told.ts']))).toEqual({ on: [], changed: [] })
  })

  test('of a finding without files of its own the files that it reads count, and else they do not', () => {
    expect(see(code([], ['src/basket/merge.ts']))).toEqual({ on: ['P1'], changed: [] })
    expect(see(code(['src/stock/told.ts'], ['src/basket/merge.ts']))).toEqual({ on: [], changed: [] })
  })

  test('nothing is said of code that the last run did not get to, or that nobody compared', () => {
    expect(see(code(['src/basket/merge.ts']), told(BASKET, { unwritten: [at('src/basket/')] }))).toBeUndefined()
    expect(see(code(['src/basket/merge.ts']), told(BASKET), now({ compared: new Set(['app']) }))).toBeUndefined()
  })

  test('what all of its code was in the last tree, when it was no feature', () => {
    const parts = { shared: [{ name: 'Routes', places: [at('src/*')] }], leftOut: [{ name: 'Nobody calls it', why: 'unused' as const, places: [at('src/stock/')] }, { name: '', why: 'tools' as const, places: [at('src/orders/')] }] }
    expect(see(code(['src/routes.ts']), told(BASKET, parts), now({ changed: new Set(['shop:src/routes.ts']) }))).toEqual({ on: [], changed: ['src/routes.ts'], shared: 'Routes' })
    expect(see(code(['src/stock/told.ts']), told(BASKET, parts))).toEqual({ on: [], changed: [], leftOut: 'Nobody calls it' })
    expect(see(code(['src/routes.ts', 'src/stock/told.ts']), told(BASKET, parts))).toEqual({ on: [], changed: [] })
    // left out without a word
    expect(see(code(['src/orders/place.ts']), told(BASKET, parts))).toEqual({ on: [], changed: [] })
  })

  test('a document that the last run read is known; not a new or changed one, one that is no file, and none at all while that run left a page out', () => {
    const file = (id: string) => ({ kind: 'knowledge' as const, id, title: `${id}.md` })
    const readme = { kind: 'repository' as const, id: 'shop', title: 'README.md' }
    const known = { on: [], changed: [] }
    expect(see({ sources: [file('letter'), readme] })).toEqual(known)
    // with the pages that rest on it
    expect(see({ sources: [file('handbook'), readme] })).toEqual({ on: ['P2', 'P1'], changed: [] })
    expect(see({ sources: [file('handbook'), file('minutes')] })).toBeUndefined()
    expect(see({ sources: [readme] }, told(BASKET), now({ changed: new Set(['shop:README.md']) }))).toBeUndefined()
    expect(see({ sources: [{ ...readme, id: 'app' }] })).toBeUndefined()
    expect(see({ sources: [{ kind: 'page', id: 'shop', title: 'Wiki' }] })).toBeUndefined()
    expect(see({ sources: [] })).toBeUndefined()
    expect(see({ sources: [file('handbook')] }, told(BASKET, { isWhole: false }))).toBeUndefined()
  })
})

const leaf = (code: string, over: Partial<TreeFeature> = {}): TreeFeature => ({ code, name: `Name of ${code}`, does: 'x', under: null, from: [], alsoReads: [], page: null, differs: [], ...over })

test('features of which nobody found anything are taken out, with the headings that held only such ones', () => {
  const all = [
    leaf('PAG', { page: 'P1' }), leaf('COD', { from: ['a1'] }),
    leaf('TOP'), leaf('TOP-A', { under: 'TOP' }), leaf('TOP-A-X', { under: 'TOP-A', from: ['a2'] }), leaf('TOP-B', { under: 'TOP' }),
    // a collection of what stands in other features
    leaf('NIL', { alsoReads: ['a1', 'a2'] }), leaf('NIL-A', { under: 'NIL' }),
  ]
  expect(foundFeatures(all).map((f) => f.code)).toEqual(['PAG', 'COD', 'TOP', 'TOP-A', 'TOP-A-X'])
})

describe('new code that the agent put into a page', () => {
  const NEW = { on: [], changed: ['src/new.ts'] }
  const finding = (id: string, told?: TreeFinding['told'], kind: TreeFinding['kind'] = 'feature') => ({ id, kind, name: `Thing ${id}`, does: `Does ${id}.`, told }) as TreeFinding
  const seen = (features: TreeFeature[], ...findings: TreeFinding[]) => withNewFeatures(features, findings).map((f) => [f.code, f.name, f.under, f.page, f.from])

  test('is a feature of its own below the page, with the words of its reader', () => {
    const tree = [leaf('CAT', { page: 'P1', from: ['a1', 'b1', 'b2'] }), leaf('ORD', { page: 'P2', from: ['c1'] })]
    expect(seen(tree, finding('a1', { on: ['P1'], changed: [] }), finding('b1', NEW), finding('b2', NEW), finding('c1', NEW))).toEqual([
      ['CAT', 'Name of CAT', null, 'P1', ['a1']],
      ['CAT-TB', 'Thing b1', 'CAT', null, ['b1']],
      ['CAT-TB2', 'Thing b2', 'CAT', null, ['b2']],
      ['ORD', 'Name of ORD', null, 'P2', []],
      ['ORD-TC', 'Thing c1', 'ORD', null, ['c1']],
    ])
  })

  test('nothing else is taken out of a page, and nothing out of a feature without one', () => {
    const page = (id: string) => leaf('CAT', { page: 'P1', from: [id] })
    const stays = (f: TreeFinding) => expect(seen([page(f.id)], f)).toEqual([['CAT', 'Name of CAT', null, 'P1', [f.id]]])
    stays(finding('a1'))
    stays(finding('a1', { on: ['P1'], changed: ['src/old.ts'] }))
    stays(finding('a1', { on: [], changed: [] }))
    stays(finding('a1', { ...NEW, shared: 'Routes' }))
    stays(finding('a1', { ...NEW, leftOut: 'Nobody calls it' }))
    stays(finding('a1', NEW, 'shared'))
    stays(finding('a1', NEW, 'unsorted'))
    expect(seen([leaf('CAT', { from: ['a1'] })], finding('a1', NEW))).toHaveLength(1)
  })

  test('at the deepest level it stands beside the page', () => {
    const codes = ['A', 'A-B', 'A-B-C', 'A-B-C-D', 'A-B-C-DE']
    const deep = codes.map((code, i) => leaf(code, { under: codes[i - 1] ?? null, ...(i === 4 ? { page: 'P1', from: ['a1'] } : {}) }))
    expect(seen(deep, finding('a1', NEW)).at(-1)!.slice(1)).toEqual(['Thing a1', 'A-B-C-D', null, ['a1']])
  })
})

test('what was left out before and is as it was is left out again for the same reason; everything else stays', () => {
  const before = [{ name: 'Nobody calls it', why: 'unused' as const, places: [] }]
  const finding = (id: string, leftOut: string | undefined, changed: string[] = []) => ({ id, kind: 'feature', name: id, does: 'x', told: { on: [], changed, ...(leftOut ? { leftOut } : {}) } }) as unknown as TreeFinding
  const findings = [finding('a1', 'Nobody calls it'), finding('a2', undefined), finding('a3', 'Nobody calls it', ['src/points.ts'])]
  const tree = (...features: TreeFeature[]): TreeAnswer => ({ features, shared: [], leftOut: [{ why: 'tools', text: 'Scripts', from: ['b1'] }] })
  const again = leftOutAgain(tree(leaf('PTS', { from: ['a1'] }), leaf('ORD', { from: ['a2'] })), findings, before)
  expect([again.features.map((f) => f.code), again.leftOut]).toEqual([['ORD'], [{ why: 'tools', text: 'Scripts', from: ['b1'] }, { why: 'unused', text: 'Nobody calls it', from: ['a1'] }]])
  // together with something else, changed since, a page, or a heading above something
  for (const all of [[leaf('PTS', { from: ['a1', 'a2'] })], [leaf('PTS', { from: ['a3'] })], [leaf('PTS', { from: ['a1'], page: 'P1' })], [leaf('PTS', { from: ['a1'] }), leaf('PTS-A', { under: 'PTS', from: ['a2'] })], [leaf('PTS')]])
    expect(leftOutAgain(tree(...all), findings, before)).toEqual(tree(...all))
  // all steps together: the heading that held only this one goes as well, and new code in a page is a feature of its own
  const all = treeAfterBefore(tree(leaf('TOP'), leaf('PTS', { under: 'TOP', from: ['a1'] }), leaf('ORD', { from: ['a2'] }), leaf('CAT', { page: 'P1', from: ['new'] })), [...findings, finding('new', undefined, ['src/new.ts'])], { leftOut: before })
  expect([all.features.map((f) => [f.code, f.from]), all.leftOut.length]).toEqual([[['ORD', ['a2']], ['CAT', []], ['CAT-NEW', ['new']]], 2])
})

test('the page that speaks most of a finding, only where all of its code is as it was', () => {
  const finding = (id: string, told?: TreeFinding['told']) => ({ id, kind: 'feature', name: id, does: 'x', ...(told ? { told } : {}) }) as unknown as TreeFinding
  expect([...toldPages([finding('a1', { on: ['P3', 'P7'], changed: [] }), finding('a2', { on: ['P3'], changed: ['src/pay.ts'] }), finding('a3', { on: [], changed: [] }), finding('a4')])]).toEqual([['a1', 'P3']])
})

test('what the plan wrote down of the changes: only repositories that were compared, each with its own files, and their documents', () => {
  const part = (repositoryId: string | null, changed?: string[]) => ({ kind: repositoryId ? ('code' as const) : ('documents' as const), repositoryId, part: { files: ['a.ts'], ...(changed ? { changed } : {}) } })
  const { compared, changed } = changedFiles([part('shop', ['a.ts']), part('shop', ['b.ts']), part('app', []), part('new'), part(null), part(null, ['shop:README.md'])])
  expect([[...compared], [...changed]]).toEqual([['shop', 'app'], ['shop:a.ts', 'shop:b.ts', 'shop:README.md']])
})
