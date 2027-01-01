/**
 * Newer documents count more (KNW-9) in a shelf with more parts than a search reads: the best new ones come along from the same look at the database, by
 * their words and by their meaning, and the search asks the database no more often than one that does not look at any age.
 */
import { SQL } from 'bun'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { serverHasVector } from '@nexgile/db/src/testing.ts'
import { systemClock } from '../../clock/index.ts'
import { makeSearchIndexes } from '../../store/vector-indexes.ts'
import { addShelfModel, addVectors, endSearchWork, type FieldsWhere, nearestParts, type NearPart, partsWithoutVector, type Reader, sizeOfEdition, takeSearchWork, takeShelf } from '../../store/index.ts'
import { createTestStore, type TestStore } from '../../store/testing/index.ts'
import { madeUpMeaning, madeUpModels, madeUpVectorModel, randomFrom } from '../../testing/index.ts'
import { DocumentSearch, findByWords, type HowAge, type HowToOrder, putDocument } from '../index.ts'
import { OneByOne } from '../one-by-one.ts'

const hasVector = await serverHasVector()
const at = new Date('2026-12-31T10:00:00Z')
const model = madeUpVectorModel()
const [DOCUMENTS, PARTS] = [120, 20]
const random = randomFrom(2163)
const vocabulary = Array.from({ length: 1200 }, () => Array.from({ length: 4 + random.below(7) }, () => 'abcdefghijklmnopqrstuvwxyz'[random.below(26)]).join(''))
/** As in a language: a few words are nearly everywhere, and most are rare. */
const word = (): string => vocabulary[Math.floor(vocabulary.length ** (random.below(1_000_000) / 1_000_000)) - 1]!
const documents = Array.from({ length: DOCUMENTS }, (_, i) => ({
  name: `d${String(i).padStart(3, '0')}`,
  // one of ten is new, and one of forty has no day at all
  changed: i === 113 ? '2026-12-20T00:00:00.000Z' : i % 10 === 3 ? '2026-12-01T00:00:00.000Z' : i % 40 === 1 ? null : `20${10 + (i % 9)}-05-05T00:00:00.000Z`,
  parts: Array.from({ length: PARTS }, () => Array.from({ length: 20 + random.below(30) }, word).join(' ')),
}))
const isNewName = (name: string): boolean => Number(name.slice(1, 4)) % 10 === 3
const NEW: FieldsWhere = [{ field: 'changed', is: 'day_from', values: ['2026-01-01'], orEmpty: false }]

let t: TestStore
let owner: SQL
let shelf: string
const nameOf = new Map<string, string>()

beforeAll(async () => {
  t = await createTestStore({ countsTrips: true })
  owner = new SQL(t.ownerUrl, { max: 1 })
  if (hasVector) await owner`create extension if not exists vector`
  await t.store.inArea('finance', async (tx) => {
    shelf = (await takeShelf(tx, 'release', 'large', { id: Bun.randomUUIDv7(), at }))!.id
    for (const { name, changed, parts } of documents)
      await putDocument(tx, shelf, { name, title: 'Text', about: changed ? { changedAt: changed } : {}, parts: parts.map((text) => ({ place: '', text })) }, at, { fields: { odd: [String(Number(name.slice(1)) % 2 === 1)] } })
    await addShelfModel(tx, shelf, { model: model.name, uses: {} }, at)
    for (;;) {
      const work = await takeSearchWork(tx, model.name, 'a test', at, new Date(at.getTime() + 1000))
      if (!work) break
      const parts = await partsWithoutVector(tx, work, 0, 100_000)
      await addVectors(tx, work, parts.map(({ number, text }) => ({ number, vector: madeUpMeaning(text) })))
      await endSearchWork(tx, work, 'a test', at)
    }
  })
  if (hasVector) expect((await makeSearchIndexes(t.ownerUrl)).problem).toBeNull()
  await owner`update search_documents set readers = array['role:hr'] where name in ('d003', 'd013', 'd004')`
  await owner`analyze`
  for (const { id, name } of await owner`select id::text as id, name from search_documents`) nameOf.set(id, name)
}, 60_000)
afterAll(async () => {
  await owner?.close()
  await t?.drop()
})

const questions = (many: number): string[] =>
  Array.from({ length: many }, () => {
    const text = random.pick(random.pick(documents).parts).split(' ')
    return [...Array.from({ length: 1 + random.below(4) }, () => random.pick(text)), ...Array.from({ length: random.below(3) }, word)].join(' ')
  })

describe('by words', () => {
  /** As if 100 parts were very many. */
  const limits = { ofAWord: 100, counted: 200, look: 120, read: 60 }
  const newer = { where: NEW, isNew: ({ name }: { name: string }) => isNewName(name), most: 5 }
  type Asked = Partial<Parameters<typeof findByWords>[1]>
  const ask = async (question: string, more: Asked = {}): Promise<string[]> =>
    (await t.store.inArea('finance', async (tx) => findByWords(tx, { shelf, edition: 1, question, most: 10, size: await sizeOfEdition(tx, shelf, 1), limits, ...more }))).parts.map(({ of, number }) => `${of.name}#${number}`)

  test('the best of the new ones come along, and the best of all are still there', async () => {
    let [asked, best, bestWithout, all, foundAll, most] = [0, 0, 0, 0, 0, 0]
    for (const question of questions(60)) {
      const [found, without, onlyNew] = [await ask(question, { newer }), await ask(question), await ask(question, { where: NEW, most: 5 })]
      if (onlyNew.length === 0) continue
      asked++
      // of so many parts with a frequent word nobody reads all: whoever asks for the new ones alone sees others of them, too
      if (onlyNew.slice(0, 2).some((one) => found.includes(one))) best++
      if (onlyNew.slice(0, 2).some((one) => without.includes(one))) bestWithout++
      all += without.length
      foundAll += without.filter((one) => found.includes(one)).length
      most = Math.max(most, found.length)
      expect(new Set(found).size).toBe(found.length)
    }
    expect(best / asked).toBeGreaterThan(0.8)
    expect(bestWithout / asked).toBeLessThan(0.65)
    expect(foundAll / all).toBeGreaterThan(0.85)
    expect(most).toBeGreaterThan(10)
    expect(most).toBeLessThanOrEqual(15)
  }, 60_000)

  test('nobody finds what they may not read or what does not fit', async () => {
    const odd: FieldsWhere = [{ field: 'odd', is: 'equals', values: ['false'], orEmpty: false }]
    for (const question of questions(20)) {
      expect({ question, hidden: (await ask(question, { newer, reader: ['role:it'] })).filter((one) => /^d0(03|13|04)/.test(one)) }).toEqual({ question, hidden: [] })
      expect({ question, odd: (await ask(question, { newer, where: odd })).filter((one) => Number(one.slice(1, 4)) % 2 === 1) }).toEqual({ question, odd: [] })
    }
  }, 30_000)

  test('a new one is found behind any number of old ones, also when every word of the question is everywhere', async () => {
    const other = await t.store.inArea('finance', async (tx) => {
      const { id } = (await takeShelf(tx, 'release', 'offices', { id: Bun.randomUUIDv7(), at }))!
      const put = (name: string, changedAt: string, texts: string[]) => putDocument(tx, id, { name, title: 'Text', about: { changedAt }, parts: texts.map((text) => ({ place: '', text })) }, at)
      for (let d = 0; d < 40; d++) await put(`d${d}`, '2018-05-05T00:00:00.000Z', Array.from({ length: 20 }, (_, i) => `The office printer has the number ${1000 + d * 20 + i}.`))
      await put('new', '2026-12-01T00:00:00.000Z', ['The office printer has another number.'])
      return id
    })
    await owner`analyze search_parts`
    const found = async (question: string, more: Asked = {}) => (await ask(question, { shelf: other, size: { documents: 41, parts: 801, words: 4806 } as never, ...more })).includes('new#1')
    const withNew: Asked = { newer: { ...newer, isNew: ({ name }) => name === 'new' } }
    for (const question of ['office printer', 'office']) expect({ question, found: [await found(question), await found(question, withNew)] }).toEqual({ question, found: [false, true] })
    // right after they came, PostgreSQL does not know yet how many parts have a word, and looks only at the first ones of them
    await owner`delete from pg_statistic where starelid = 'search_parts'::regclass`
    try {
      for (const question of ['office printer', 'office']) expect({ question, found: [await found(question), await found(question, withNew)] }).toEqual({ question, found: [false, true] })
    } finally {
      await owner`analyze search_parts`
    }
  })
})

describe('by meaning', () => {
  /** The nearest ten, and the nearest five of those for which `newer` is true. `index`: as if the shelf was so large that nobody compares each of them. */
  const nearest = async (vector: Float32Array, how: 'index' | 'each' | 'memory', newer: FieldsWhere | null, { reader = null, where = [] }: { reader?: Reader; where?: FieldsWhere } = {}): Promise<NearPart[]> =>
    t.store.inArea('finance', (tx) => {
      const asked = { shelf, edition: 1, model: model.name, vector, most: 10, reader, where, newer: newer && { where: newer, most: 5 } }
      return how === 'memory' ? new OneByOne().nearest(tx, asked) : nearestParts(tx, { ...asked, parts: how === 'index' ? 100_000 : 1 })
    })
  const named = (parts: readonly NearPart[]): string[] => parts.map(({ document, number }) => `${nameOf.get(document)}#${number}`)

  test('the nearest new ones come along in one look, whoever compares them', async () => {
    for (const question of questions(12)) {
      const vector = madeUpMeaning(question)
      const all = await nearest(vector, 'memory', null)
      const ofNew = (await nearest(vector, 'memory', null, { where: NEW })).slice(0, 5)
      const both = [...new Map([...all, ...ofNew].map((one) => [`${one.document}#${one.number}`, one])).values()].map(({ likeness }) => likeness).toSorted((a, b) => b - a)
      for (const how of hasVector ? (['memory', 'each', 'index'] as const) : (['memory'] as const)) {
        const got = await nearest(vector, how, NEW)
        const near = got.map(({ likeness }) => likeness)
        expect(near).toEqual(near.toSorted((a, b) => b - a))
        expect(got.every((one) => Object.keys(one).toSorted().join() === 'document,likeness,number')).toBe(true)
        expect(near.length).toBe(both.length)
        // the index is quick because it does not look at everything. Two can be equally near, and then either of them is right
        expect({ how, far: near.filter((one, i) => one < both[i]! - 1e-3).length <= (how === 'index' ? 1 : 0) }).toEqual({ how, far: true })
        expect({ how, new: named(got).filter(isNewName).length >= 5 }).toEqual({ how, new: true })
      }
    }
  }, 30_000)

  test.skipIf(!hasVector)('the index is asked once for both, nearly always', async () => {
    const trips = async (newer: FieldsWhere | null, vector: Float32Array) => {
      const before = t.trips()
      await nearest(vector, 'index', newer)
      return t.trips() - before
    }
    let more = 0
    for (const question of questions(12)) if ((await trips(NEW, madeUpMeaning(question))) > (await trips(null, madeUpMeaning(question)))) more++
    expect(more).toBeLessThanOrEqual(3)
  })

  test.skipIf(!hasVector)('new ones that are few, or far from the question, are looked for by themselves, and nobody looks where there is none', async () => {
    const vector = madeUpMeaning(questions(1)[0]!)
    const since = (day: string): FieldsWhere => [{ field: 'changed', is: 'day_from', values: [day], orEmpty: false }]
    expect((await nearest(vector, 'index', since('2026-12-31'))).length).toBe(10)
    // 20 of the 2,400 parts
    const few = named(await nearest(vector, 'index', since('2026-12-15')))
    expect(few.filter((one) => one.startsWith('d113')).length).toBeGreaterThanOrEqual(5)
    expect(few.length).toBeLessThanOrEqual(15)
    // nobody finds what they may not read
    expect(named(await nearest(vector, 'index', NEW, { reader: ['role:it'] })).filter((one) => /^d0(03|13|04)/.test(one))).toEqual([])
  })
})

describe('the whole search', () => {
  const AGE: HowAge = { days: 90, floor: 0.3, day: 'changed', field: null, today: '2026-12-31', timeZone: 'Europe/Berlin' }
  const HOW: HowToOrder = { meaning: 0.5, least: 0, once: true, sort: false }

  test('asks the database no more often than one that does not look at the age, and has the new ones first', async () => {
    const search = new DocumentSearch({ store: t.store, clock: systemClock, models: madeUpModels(model), forVendor: async (_area, text) => text })
    const ask = async (question: string, age: HowAge | null) => {
      let [trips, news] = [Infinity, 0]
      // each connection learns the statements first, which is a trip more for each of them: what one search needs is the least of a few
      for (let time = 0; time < 4; time++) {
        const before = t.trips()
        const { parts } = (await search.ask({ areaId: 'finance', shelf: { kind: 'release', owner: 'large' }, question, by: 'both', limit: 10, how: { ...HOW, age } }))!
        // the end of a transaction that only read is on its way after the answer
        await Bun.sleep(20)
        trips = Math.min(trips, t.trips() - before)
        news = parts.filter(({ of }) => isNewName(of.name)).length
      }
      return { trips, news }
    }
    const [first = '', ...others] = questions(13)
    // what is kept from the first search on: how large the shelf is, and whether there is pgvector
    await ask(first, null)
    let [without, withIt] = [0, 0]
    for (const question of others) {
      const [none, some] = [await ask(question, null), await ask(question, AGE)]
      without += none.trips
      withIt += some.trips
      expect(some.news).toBeGreaterThan(none.news)
    }
    // now and then the nearest parts have too few new ones, and these are asked for by themselves
    expect(withIt).toBeLessThanOrEqual(without)
  }, 30_000)
})
