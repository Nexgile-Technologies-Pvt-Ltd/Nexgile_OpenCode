/** WLK-3: what of a second run's tree the pages of the project tell already. */
import { describe, expect, test } from 'bun:test'
import type { TreeFinding } from '@nexgile/spec-model/product-reading'
import type { FoundThing, PlacedFeature, PlacedPath } from '../tree-places.ts'
import { changedFiles, foundFeatures, toldFindings, writtenBefore, type CodeNow, type ToldCode } from '../written-before.ts'

const CODE = ['README.ts', 'src/basket/basket.ts', 'src/basket/merge.ts', 'src/basket/deep/limits.ts', 'src/orders/number.ts', 'src/orders/place.ts', 'src/stock/told.ts', 'src/routes.ts']
const at = (path: string, over: Partial<PlacedPath> = {}): PlacedPath => ({ repositoryId: 'shop', path, files: 1, ...over })
const feature = (code: string, places: PlacedPath[], over: Partial<PlacedFeature> = {}): PlacedFeature => ({ code, name: code, sentence: '', under: null, places, files: places.length, sources: [], differs: [], page: null, ...over })
const now = (over: Partial<CodeNow> = {}): CodeNow => ({ repositories: [{ repositoryId: 'shop', code: CODE }], compared: new Set(['shop']), changed: new Set(), ...over })
const TITLES = new Map([['b', 'Shopping basket'], ['o', 'Placing an order'], ['v', 'Vouchers'], ['p', 'Paying'], ['s', 'Shipping']])
/** Pages by the file, each with how often it names it. */
const told = (pages: Record<string, Record<string, number>>, over: Partial<ToldCode> = {}): ToldCode => ({ pages: new Map(Object.entries(pages).map(([path, of]) => [`shop:${path}`, new Map(Object.entries(of))])), titles: TITLES, unwritten: [], documents: new Set(['handbook']), isWhole: true, ...over })
const BASKET = { 'src/basket/basket.ts': { b: 3, v: 1 }, 'src/basket/merge.ts': { b: 8 }, 'src/basket/deep/limits.ts': { b: 1 } }
const out = (features: PlacedFeature[], t: ToldCode, n = now()) => Object.fromEntries(writtenBefore(features, n, t))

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
    const differs = [{ kind: 'code_and_document' as never, short: '', text: '', a: null, b: null, notBuilt: true as const }]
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

  test('a feature of which only documents speak stays: no file says that it was written', () => {
    expect(out([feature('GIF', [], { sources: [{ kind: 'knowledge', id: 'handbook', title: 'Handbook.md' }] })], told(BASKET))).toEqual({})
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

  test('a document that the last run read is known; not a new or changed one, one that is no file, and none at all while that run left a page out', () => {
    const file = (id: string) => ({ kind: 'knowledge' as const, id, title: `${id}.md` })
    const readme = { kind: 'repository' as const, id: 'shop', title: 'README.md' }
    const known = { on: [], changed: [] }
    expect(see({ sources: [file('handbook'), readme] })).toEqual(known)
    expect(see({ sources: [file('handbook'), file('minutes')] })).toBeUndefined()
    expect(see({ sources: [readme] }, told(BASKET), now({ changed: new Set(['shop:README.md']) }))).toBeUndefined()
    expect(see({ sources: [{ ...readme, id: 'app' }] })).toBeUndefined()
    expect(see({ sources: [{ kind: 'page', id: 'shop', title: 'Wiki' }] })).toBeUndefined()
    expect(see({ sources: [] })).toBeUndefined()
    expect(see({ sources: [file('handbook')] }, told(BASKET, { isWhole: false }))).toBeUndefined()
  })
})

test('features that nobody found are taken out, with the headings that held only such ones', () => {
  const source = { kind: 'knowledge' as const, id: 'handbook', title: 'Handbook.md' }
  const all = [
    feature('PAG', [], { page: 'P1' }), feature('COD', [at('src/')]), feature('DOC', [], { sources: [source] }),
    feature('TOP', []), feature('TOP-A', [], { under: 'TOP' }), feature('TOP-A-X', [at('src/')], { under: 'TOP-A' }), feature('TOP-B', [], { under: 'TOP' }),
    feature('NIL', []), feature('NIL-A', [], { under: 'NIL' }),
  ]
  expect(foundFeatures(all).map((f) => f.code)).toEqual(['PAG', 'COD', 'DOC', 'TOP', 'TOP-A', 'TOP-A-X'])
})

test('what the plan wrote down of the changes: only repositories that were compared, each with its own files, and their documents', () => {
  const part = (repositoryId: string | null, changed?: string[]) => ({ kind: repositoryId ? ('code' as const) : ('documents' as const), repositoryId, part: { files: ['a.ts'], ...(changed ? { changed } : {}) } })
  const { compared, changed } = changedFiles([part('shop', ['a.ts']), part('shop', ['b.ts']), part('app', []), part('new'), part(null), part(null, ['shop:README.md'])])
  expect([[...compared], [...changed]]).toEqual([['shop', 'app'], ['shop:a.ts', 'shop:b.ts', 'shop:README.md']])
})
