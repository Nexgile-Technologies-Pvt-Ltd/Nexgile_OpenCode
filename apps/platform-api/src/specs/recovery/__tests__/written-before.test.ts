/** WLK-3: what of a second run's tree the pages of the project tell already. */
import { describe, expect, test } from 'bun:test'
import type { PlacedFeature, PlacedPath } from '../tree-places.ts'
import { changedFiles, writtenBefore, type CodeNow, type ToldCode } from '../written-before.ts'

const CODE = ['README.ts', 'src/basket/basket.ts', 'src/basket/merge.ts', 'src/basket/deep/limits.ts', 'src/orders/number.ts', 'src/orders/place.ts', 'src/stock/told.ts', 'src/routes.ts']
const at = (path: string, over: Partial<PlacedPath> = {}): PlacedPath => ({ repositoryId: 'shop', path, files: 1, ...over })
const feature = (code: string, places: PlacedPath[], over: Partial<PlacedFeature> = {}): PlacedFeature => ({ code, name: code, sentence: '', under: null, places, files: places.length, sources: [], differs: [], page: null, ...over })
const now = (over: Partial<CodeNow> = {}): CodeNow => ({ repositories: [{ repositoryId: 'shop', code: CODE }], compared: new Set(['shop']), changed: new Set(), ...over })
const TITLES = new Map([['b', 'Shopping basket'], ['o', 'Placing an order'], ['v', 'Vouchers'], ['p', 'Paying'], ['s', 'Shipping']])
/** Pages by the file, each with how often it names it. */
const told = (pages: Record<string, Record<string, number>>, over: Partial<ToldCode> = {}): ToldCode => ({ pages: new Map(Object.entries(pages).map(([path, of]) => [`shop:${path}`, new Map(Object.entries(of))])), titles: TITLES, unwritten: [], documents: new Set(['handbook']), ...over })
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

  test('it stays in when a file is new or changed, also one that it only reads, and when no page tells of one', () => {
    const basket = feature('BSK', [at('src/basket/'), at('src/routes.ts', { alsoRead: true, files: 0 })])
    expect(out([basket], told(BASKET))).toEqual({ BSK: ['Shopping basket'] })
    expect(out([basket], told(BASKET), now({ changed: new Set(['shop:src/basket/merge.ts']) }))).toEqual({})
    expect(out([basket], told(BASKET), now({ changed: new Set(['shop:src/routes.ts']) }))).toEqual({})
    // a file of the same name elsewhere
    expect(out([basket], told(BASKET), now({ changed: new Set(['app:src/routes.ts', 'shop:src/stock/told.ts']) }))).toEqual({ BSK: ['Shopping basket'] })
    expect(out([feature('ORD', [at('src/orders/')])], told({ 'src/orders/number.ts': { o: 4 } }))).toEqual({})
  })

  test('it stays in when its files are of a feature that the last run did not get to, or whose page is gone', () => {
    const t = told({ ...BASKET, 'src/orders/number.ts': { o: 2 }, 'src/orders/place.ts': { o: 2 } }, { unwritten: [at('src/orders/*')] })
    expect(out([feature('BSK', [at('src/basket/')]), feature('ORD', [at('src/orders/')])], t)).toEqual({ BSK: ['Shopping basket'] })
  })

  test('it stays in when a document came after the last run, or asks for what is not built', () => {
    const basket = (over: Partial<PlacedFeature>) => [feature('BSK', [at('src/basket/')], over)]
    const source = (id: string) => ({ sources: [{ kind: 'knowledge' as const, id, title: `${id}.md` }] })
    expect(out(basket(source('handbook')), told(BASKET))).toEqual({ BSK: ['Shopping basket'] })
    expect(out(basket(source('minutes')), told(BASKET))).toEqual({})
    const differs = { kind: 'code_and_document' as never, short: '', text: '', a: null, b: null }
    expect(out(basket({ differs: [differs] }), told(BASKET))).toEqual({ BSK: ['Shopping basket'] })
    expect(out(basket({ differs: [{ ...differs, notBuilt: true }] }), told(BASKET))).toEqual({})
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

test('what the plan wrote down of the changes: only repositories that were compared, each with its own files', () => {
  const part = (repositoryId: string | null, changed?: string[]) => ({ kind: repositoryId ? ('code' as const) : ('documents' as const), repositoryId, part: { files: ['a.ts'], ...(changed ? { changed } : {}) } })
  const { compared, changed } = changedFiles([part('shop', ['a.ts']), part('shop', ['b.ts']), part('app', []), part('new'), part(null)])
  expect([[...compared], [...changed]]).toEqual([['shop', 'app'], ['shop:a.ts', 'shop:b.ts']])
})
