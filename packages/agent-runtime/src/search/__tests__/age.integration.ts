/**
 * Newer documents count more (KNW-9) in the search in documents against PostgreSQL, with pgvector and without it: what the weight does to the order, that
 * "not at all" is the search of before, and that a new document is found where nine of ten are old.
 */
import { SQL } from 'bun'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { serverHasVector } from '@nexgile/db/src/testing.ts'
import { systemClock } from '../../clock/index.ts'
import { makeSearchIndexes } from '../../store/vector-indexes.ts'
import { addShelfModel, addVectors, endSearchWork, hiding, partsWithoutVector, takeSearchWork, takeShelf } from '../../store/index.ts'
import { createTestStore, type TestStore } from '../../store/testing/index.ts'
import { madeUpMeaning, madeUpModels, madeUpVectorModel, randomFrom } from '../../testing/index.ts'
import { DocumentSearch, type HowAge, type HowToOrder, putDocument, type SearchQuestion } from '../index.ts'

const hasVector = await serverHasVector()
const at = new Date('2026-12-31T10:00:00Z')
const AGE: HowAge = { days: 90, floor: 0.3, day: 'changed', field: null, today: '2026-12-31', timeZone: 'Europe/Berlin' }
const HOW: HowToOrder = { meaning: 0.5, least: 0, once: false, sort: false }

let t: TestStore
let owner: SQL
const model = madeUpVectorModel()

interface Written {
  name: string
  text: string | string[]
  changed?: string
  made?: string
  fields?: Record<string, string[]>
  class?: 'protected'
}
async function shelve(ownerName: string, documents: readonly Written[]): Promise<SearchQuestion['shelf']> {
  await t.store.inArea('finance', async (tx) => {
    const { id } = (await takeShelf(tx, 'release', ownerName, { id: Bun.randomUUIDv7(), at }))!
    for (const { name, text, changed, made, fields = {}, class: ofClass } of documents)
      await putDocument(tx, id, { name, title: `Page ${name}`, about: { ...(changed && { changedAt: changed }), ...(made && { madeAt: made }) }, parts: [text].flat().map((one) => ({ place: '', text: one })) }, at, { fields, class: ofClass ?? null })
    await addShelfModel(tx, id, { model: model.name, uses: {} }, at)
    for (;;) {
      const work = await takeSearchWork(tx, model.name, 'a test', at, new Date(at.getTime() + 1000))
      if (!work) break
      const parts = await partsWithoutVector(tx, work, 0, 100_000)
      await addVectors(tx, work, parts.map(({ number, place, text }) => ({ number, vector: madeUpMeaning([work.title, place, text].filter(Boolean).join('\n')) })))
      await endSearchWork(tx, work, 'a test', at)
    }
  })
  return { kind: 'release', owner: ownerName }
}
const search = () => new DocumentSearch({ store: t.store, clock: systemClock, models: madeUpModels(model), forVendor: async (_area, text) => text })
type Answer = NonNullable<Awaited<ReturnType<DocumentSearch['ask']>>>
const names = ({ parts }: Pick<Answer, 'parts'>) => parts.map(({ of }) => of.name)
const told = ({ parts }: Answer) => parts.map(({ of, aged }) => [of.name, aged!.day, Number(aged!.weight.toFixed(2))])

beforeAll(async () => {
  t = await createTestStore()
  owner = new SQL(t.ownerUrl, { max: 1 })
})
afterAll(async () => {
  await owner?.close()
  await t?.drop()
})

const PRICES: Written[] = [
  { name: 'old', text: 'The price of a lamp is 40 euros.', changed: '2024-01-10T08:00:00.000Z' },
  { name: 'new', text: 'The price of a lamp is 45 euros.', changed: '2026-12-12T08:00:00.000Z' },
  { name: 'none', text: 'The price of a lamp is 42 euros.' },
]

function tests(place: string): void {
  const ask = async (shelf: SearchQuestion['shelf'], question: string, how: Partial<HowToOrder> | null, more: Partial<SearchQuestion> = {}): Promise<Answer> =>
    (await search().ask({ areaId: 'finance', shelf, question, by: 'both', limit: 10, isTry: true, ...(how && { how: { ...HOW, ...how } }), ...more }))!

  test('of parts that fit alike, the newer one is the first, and the numbers say why', async () => {
    const shelf = await shelve(`prices ${place}`, PRICES)
    for (const by of ['both', 'words', 'meaning'] as const) {
      const got = await ask(shelf, 'What is the price of a lamp?', { age: AGE }, { by })
      expect({ by, told: told(got) }).toEqual({ by, told: [['new', '2026-12-12', 0.86], ['none', null, 0.65], ['old', '2024-01-10', 0.3]] })
      for (const { score, aged } of got.parts) expect(score).toBeCloseTo(aged!.fits * aged!.weight, 10)
      expect(got.parts.map(({ aged }) => aged!.place).sort()).toEqual([1, 2, 3])
    }
  })

  test('"not at all" is the search of before: each part, each score, each order, and no word of an age', async () => {
    const random = randomFrom(2163)
    const words = ['lamp', 'price', 'refund', 'invoice', 'customer', 'Erstattung', 'Kunden', 'P-20', '4711', 'days', 'euros']
    const some = (many: number) => Array.from({ length: many }, () => random.pick(words)).join(' ')
    const day = () => new Date(at.getTime() - random.below(3_000) * 86_400_000).toISOString()
    const shelf = await shelve(`random ${place}`, Array.from({ length: 40 }, (_, i) => ({ name: `d${i}`, text: [some(5), some(8)], ...(random.below(5) > 0 && { changed: day() }) })))
    let moved = 0
    for (let i = 0; i < 25; i++) {
      const question = some(1 + random.below(3))
      const { ms: _before, ...before } = await ask(shelf, question, {})
      const { ms: _none, ...none } = await ask(shelf, question, { age: null })
      expect(JSON.stringify(none.parts)).toBe(JSON.stringify(before.parts))
      expect(JSON.stringify(none)).not.toContain('aged')
      const aged = await ask(shelf, question, { age: AGE })
      if (names(aged).join() !== names(before).join()) moved++
      // whatever the age makes of the order, each part says its place of before, and nothing is there twice
      expect(new Set(aged.parts.map(({ document, number }) => `${document} ${number}`)).size).toBe(aged.parts.length)
      for (const { score, aged: its } of aged.parts) if (!its!.isFirst) expect(score).toBeCloseTo(its!.fits * its!.weight, 10)
    }
    expect(moved).toBeGreaterThan(15)
  })

  test('a very good old document still stands before a bad new one, because of the lowest weight', async () => {
    const shelf = await shelve(`floor ${place}`, [
      { name: 'good and old', text: 'The warranty of the coffee machine ends after five years.', changed: '2016-01-01T00:00:00.000Z' },
      { name: 'bad and new', text: 'The canteen has a new coffee.', changed: '2026-12-31T00:00:00.000Z' },
    ])
    const question = 'When does the warranty of the coffee machine end?'
    expect(names(await ask(shelf, question, { age: { ...AGE, floor: 0.7 } }))[0]).toBe('good and old')
    expect(names(await ask(shelf, question, { age: { ...AGE, floor: 0.05 } }))[0]).toBe('bad and new')
  })

  test('"valid from" counts as new only from that day on', async () => {
    const shelf = await shelve(`valid ${place}`, [
      { name: 'now', text: 'The price of a lamp is 40 euros.', fields: { 'Valid from': ['2026-11-01'] }, changed: '2020-01-01T00:00:00.000Z' },
      { name: 'soon', text: 'The price of a lamp is 45 euros.', fields: { 'valid from': ['2027-01-15'] }, changed: '2026-12-31T00:00:00.000Z' },
      { name: 'text', text: 'The price of a lamp is 50 euros.', fields: { 'valid from': ['next spring'] } },
    ])
    const on = async (today: string) => told(await ask(shelf, 'price of a lamp', { age: { ...AGE, day: 'field', field: 'valid from', today } }))
    expect(await on('2027-01-14')).toEqual([['text', null, 0.65], ['now', '2026-11-01', 0.57], ['soon', '2027-01-15', 0.3]])
    expect(await on('2027-01-15')).toEqual([['soon', '2027-01-15', 1], ['text', null, 0.65], ['now', '2026-11-01', 0.56]])
    // a field that no document has: nothing is new or old, and the order is that of before
    const none = await ask(shelf, 'price of a lamp', { age: { ...AGE, day: 'field', field: 'gone' } })
    expect(names(none)).toEqual(names(await ask(shelf, 'price of a lamp', {})))
    expect(none.parts.map(({ aged }) => aged!.weight)).toEqual([0.65, 0.65, 0.65])
  })

  test('the day on which it was made is another one than that of the last change', async () => {
    const shelf = await shelve(`made ${place}`, [
      { name: 'typing mistake', text: 'The price of a lamp is 40 euros.', made: '2019-01-01T00:00:00.000Z', changed: '2026-12-30T00:00:00.000Z' },
      { name: 'last month', text: 'The price of a lamp is 45 euros.', made: '2026-12-01T00:00:00.000Z', changed: '2026-12-01T00:00:00.000Z' },
    ])
    expect(names(await ask(shelf, 'price of a lamp', { age: AGE }))).toEqual(['typing mistake', 'last month'])
    expect(names(await ask(shelf, 'price of a lamp', { age: { ...AGE, day: 'made' } }))).toEqual(['last month', 'typing mistake'])
  })

  test('of two that are so old that they count the same, the newer one is the first all the same, and one that is still to come is not', async () => {
    const lamp = (name: string, changed?: string): Written => ({ name, text: `The price of a lamp is ${name} euros.`, ...(changed && { changed: `${changed}T00:00:00.000Z` }) })
    const shelf = await shelve(`both old ${place}`, [lamp('10', '2015-01-01'), lamp('20', '2027-05-01'), lamp('30', '2019-01-01'), lamp('40', '2017-01-01')])
    const got = await ask(shelf, 'price of a lamp', { age: AGE }, { by: 'words' })
    expect(told(got)).toEqual([['30', '2019-01-01', 0.3], ['40', '2017-01-01', 0.3], ['10', '2015-01-01', 0.3], ['20', '2027-05-01', 0.3]])
  })

  test('with the same day in each document, the order is that of before', async () => {
    const shelf = await shelve(`same ${place}`, Array.from({ length: 12 }, (_, i) => ({ name: `d${i}`, text: `The price of lamp ${i} is ${i} euros${' and more'.repeat(i % 4)}.`, changed: '2022-02-02T00:00:00.000Z' })))
    for (const question of ['price of a lamp', 'lamp 7', 'euros and more']) expect(names(await ask(shelf, question, { age: AGE }))).toEqual(names(await ask(shelf, question, {})))
  })

  test('the first place of a part with a code of the question is not taken by a newer one', async () => {
    const shelf = await shelve(`code ${place}`, [
      { name: 'it', text: 'The invoice INV-2041 was paid.', changed: '2016-01-01T00:00:00.000Z' }, { name: 'other', text: 'The invoice of today was paid in full by the customer.', changed: '2026-12-31T00:00:00.000Z' },
    ])
    const got = await ask(shelf, 'Was the invoice INV-2041 paid?', { age: { ...AGE, floor: 0.05 } })
    expect(got.parts.map(({ of, aged }) => [of.name, aged!.isFirst])).toEqual([['it', true], ['other', false]])
  })

  test('the day of midnight is that of the area', async () => {
    const shelf = await shelve(`midnight ${place}`, [{ name: 'late', text: 'The price of a lamp is 45 euros.', changed: '2026-12-30T23:30:00.000Z' }])
    const dayIn = async (timeZone: string) => (await ask(shelf, 'price of a lamp', { age: { ...AGE, timeZone } })).parts[0]!.aged!.day
    expect([await dayIn('Europe/Berlin'), await dayIn('America/New_York')]).toEqual(['2026-12-31', '2026-12-30'])
  })

  test('the same text in an old and in a new document is as new as the new one, which stands for both', async () => {
    const text = 'The price of a lamp is 45 euros.'
    const shelf = await shelve(`twice ${place}`, [{ name: 'a', text, changed: '2019-01-01T00:00:00.000Z' }, { name: 'b', text, changed: '2026-12-31T00:00:00.000Z' }, { name: 'c', text: 'The price of a lamp is 40 euros.', changed: '2026-08-01T00:00:00.000Z' }])
    const got = await ask(shelf, 'price of a lamp', { age: AGE })
    expect(got.parts.map(({ of, alsoIn, aged }) => [of.name, alsoIn.map(({ name }) => name), Number(aged!.weight.toFixed(2))])).toEqual([['b', ['a'], 1], ['c', [], 0.31]])
  })

  test('a newer one with a class that somebody may not see is not there for them, and its day is told by no other one with the same text', async () => {
    const shelf = await shelve(`classes ${place}`, [...PRICES.slice(0, 1), { ...PRICES[1]!, class: 'protected' }, { name: 'copy', text: PRICES[0]!.text, changed: '2026-12-30T08:00:00.000Z', class: 'protected' }])
    // a class is looked for in each document before anybody sees it who may not see everything
    await owner`update search_documents set class_looked = true where area_id = 'finance'`
    const asked = () => ask(shelf, 'What is the price of a lamp?', { age: AGE })
    expect(names(await asked())).toContain('new')
    expect(told(await hiding('finance', ['protected'], asked))).toEqual([['old', '2024-01-10', 0.3]])
  })
  test('where nine of ten are old and fit better, the new one is found all the same', async () => {
    const old = Array.from({ length: 700 }, (_, i): Written => ({ name: `old ${i}`, text: `The price of a lamp is ${i} euros.`, changed: '2018-01-01T00:00:00.000Z' }))
    const shelf = await shelve(`many ${place}`, [...old, { name: 'new', text: 'A lamp now has the price of 45 euros, in each shop of the company and also for whoever orders it by telephone.', changed: '2026-12-30T00:00:00.000Z' }])
    for (const by of ['both', 'words', 'meaning'] as const) {
      expect({ by, isThere: names(await ask(shelf, 'price of a lamp', {}, { by })).includes('new') }).toEqual({ by, isThere: false })
      const got = await ask(shelf, 'price of a lamp', { age: AGE }, { by })
      expect({ by, first: names(got)[0], more: got.more, parts: got.parts.length }).toEqual({ by, first: 'new', more: true, parts: 10 })
    }
  }, 60_000)

  test('it counts after the second model has put them in order, and before what says the same makes room', async () => {
    const shelf = await shelve(`sorted ${place}`, PRICES)
    const scores = async (_: string, texts: readonly string[]) => texts.map((one) => (one.includes('40') ? 1 : one.includes('42') ? 0.9 : 0.8))
    const models = Object.assign(madeUpModels(model), { sorter: { name: 'sorter-1', called: ['sorter-1'], isHere: true, labels: [], reads: 50, letters: null, withinMs: 500, scores } })
    const sorted = async (how: Partial<HowToOrder>) =>
      (await new DocumentSearch({ store: t.store, clock: systemClock, models, forVendor: async (_area, text) => text }).ask({ areaId: 'finance', shelf, question: 'price of a lamp', by: 'both', limit: 10, isTry: true, how: { ...HOW, sort: true, ...how } }))!
    const before = names(await sorted({}))
    expect(before).toEqual(['old', 'new', 'none'])
    const got = await sorted({ age: AGE })
    expect(names(got)).toEqual(['new', 'none', 'old'])
    expect(got.parts.map(({ of, aged }) => before[aged!.place - 1] === of.name)).toEqual([true, true, true])
    expect(got.sortedBy).toBe('sorter-1')
  })

  test('a lowest score is held against how well a part fits, not against its age', async () => {
    const shelf = await shelve(`least ${place}`, PRICES)
    const before = await ask(shelf, 'price of a lamp', {})
    const least = Math.min(...before.parts.map(({ score }) => score)) - 0.01
    const got = await ask(shelf, 'price of a lamp', { age: AGE, least })
    expect([names(got).sort(), got.underCount]).toEqual([['new', 'none', 'old'], 0])
    expect(Math.min(...got.parts.map(({ score }) => score))).toBeLessThan(least)
  })
}

describe('without pgvector', () => tests('in memory'))
describe.skipIf(!hasVector)('with pgvector', () => {
  beforeAll(async () => {
    await owner`create extension if not exists vector`
    expect((await makeSearchIndexes(t.ownerUrl)).problem).toBeNull()
  })
  tests('in the index')
})
