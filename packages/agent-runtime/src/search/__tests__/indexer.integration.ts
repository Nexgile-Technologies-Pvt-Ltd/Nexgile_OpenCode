/**
 * What keeps the index of the search up to date (#1994): a new release gets its vectors by itself, a stop at any place loses nothing and does no
 * work twice, several programs share the work, and a model that is away, that refuses something or that is another one now stops nobody.
 */
import { SQL } from 'bun'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { systemClock } from '../../clock/index.ts'
import type { Clock } from '../../contracts/index.ts'
import { addSearchDocument, addShelfModel, type AreaTx, listTroubles, takeSearchWork, takeShelf } from '../../store/index.ts'
import { createTestStore, type TestStore } from '../../store/testing/index.ts'
import { madeUpModels, madeUpVectorModel, type MadeUpVectorsOptions, ManualClock } from '../../testing/index.ts'
import { DocumentSearch, SearchIndexer, type SearchIndexerParts, type ShelvedDocument, VectorProblem } from '../index.ts'

let t: TestStore
let owner: SQL
beforeAll(async () => {
  t = await createTestStore()
  owner = new SQL(t.ownerUrl, { max: 2 })
  // counted while it has a few rows, as on a busy machine, PostgreSQL would read all of the table for each of the hundred thousand below
  await owner`alter table search_documents set (autovacuum_enabled = false)`
})
afterAll(async () => {
  await owner?.close()
  await t?.drop()
})

let releases: Map<string, ShelvedDocument[]>
let programs: Array<{ stop(): Promise<void> }>
let lines: Array<[event: string, details: Record<string, string | number>]>
beforeEach(async () => {
  await owner`delete from search_shelves`
  await owner`delete from troubles`
  releases = new Map()
  programs = []
  lines = []
})
afterEach(async () => {
  await Promise.all(programs.map((one) => one.stop()))
})

const text = (i: number, n: number) => `The refund number ${i}.${n} is paid after ${n + 1} days.`
const documents = (many: number, parts = 3, from = 0): ShelvedDocument[] =>
  Array.from({ length: many }, (_, i) => ({ name: `documents/d${from + i}`, title: `Text ${from + i}`, about: {}, parts: Array.from({ length: parts }, (_, n) => ({ place: `Part ${n}`, text: text(from + i, n) })) }))

const programOf = (models: SearchIndexerParts['models'], more: Partial<SearchIndexerParts> = {}): SearchIndexer =>
  new SearchIndexer({
    store: t.store, clock: systemClock, models, areas: () => ['finance'], forVendor: async (_area, one) => one, isStopped: async () => false, hasPgvector: async () => true,
    releases: async (area) => (area === 'finance' ? [...releases].map(([digest, all]) => ({ digest, name: digest, documents: async () => all })) : []),
    log: { info: (event, details) => lines.push([event, details]), warn: (event, details) => lines.push([event, details]) },
    ...more,
  })
/** Starts it as the program does, and ends it with the test. */
function start(indexer: SearchIndexer): { stop(): Promise<void> } {
  const over = new AbortController()
  const end = indexer.run(over.signal)
  const one = { stop: async () => (over.abort(), end) }
  programs.push(one)
  return one
}
const model = (options: MadeUpVectorsOptions = {}) => madeUpVectorModel(options)
const read = (one: ReturnType<typeof model>) => one.calls.flat().map(({ text }) => text)
const counts = async () => (await owner`select (select count(*)::int from search_shelves) as shelves, (select count(*)::int from search_parts) as parts, (select count(*)::int from search_vectors) as vectors, (select count(*)::int from search_work) as work`)[0] as { shelves: number; parts: number; vectors: number; work: number }
const troubles = async () => (await t.store.inArea('finance', (tx) => listTroubles(tx))).map(({ code, message }) => ({ code, message }))
const until = async (is: () => Promise<boolean> | boolean, what: string) => {
  for (let i = 0; i < 500; i++) {
    if (await is()) return
    await Bun.sleep(10)
  }
  throw new Error(`not within five seconds: ${what}`)
}
const once = (indexer: SearchIndexer) => indexer.round('finance', new AbortController().signal)

describe('a release', () => {
  test('gets its shelf and its vectors by itself, and loses both when it goes', async () => {
    const one = model()
    const indexer = programOf(madeUpModels(one))
    start(indexer)
    releases.set('first', documents(5))
    expect(await indexer.untilReady('finance', 'first', 5_000)).toBe(true)
    expect(await counts()).toEqual({ shelves: 1, parts: 15, vectors: 15, work: 0 })
    expect(read(one).toSorted()).toEqual(documents(5).flatMap(({ parts }) => parts.map(({ text }) => text)).toSorted())
    // the heading of a part goes with it
    expect(one.calls.flat()[0]).toMatchObject({ heading: expect.stringMatching(/^Text \d\nPart \d$/) })
    expect(await indexer.states('finance')).toMatchObject([{ kind: 'release', owner: 'first', documents: 5, parts: 15, waiting: 0, gaveUp: 0 }])
    releases.clear()
    indexer.ring()
    await until(async () => (await counts()).shelves === 0, 'the shelf is gone')
    expect(await counts()).toEqual({ shelves: 0, parts: 0, vectors: 0, work: 0 })
  })

  test('with the same documents as the one before asks the model for the new ones only', async () => {
    const one = model()
    const indexer = programOf(madeUpModels(one))
    releases.set('1.0.0', documents(5))
    await once(indexer)
    one.calls.length = 0
    releases.set('1.1.0', [...documents(4), ...documents(1, 3, 9)])
    await once(indexer)
    expect(read(one).toSorted()).toEqual([0, 1, 2].map((n) => text(9, n)))
    expect(await counts()).toMatchObject({ shelves: 2, parts: 30, vectors: 30, work: 0 })
  })

  test('without documents, or with an empty one, is ready at once', async () => {
    const indexer = programOf(madeUpModels(model()))
    releases.set('empty', [])
    releases.set('no text', [{ name: 'documents/x', title: 'Nothing', about: {}, parts: [] }])
    await once(indexer)
    expect((await indexer.states('finance')).map(({ readyAt, parts }) => [readyAt !== null, parts])).toEqual([[true, 0], [true, 0]])
  })

  test('whose files cannot be read now is looked at again', async () => {
    let isThere = false
    const indexer = programOf(madeUpModels(model()), { releases: async () => [{ digest: 'later', name: 'later', documents: async () => (isThere ? documents(1) : null) }] })
    await once(indexer)
    expect(await counts()).toMatchObject({ shelves: 0 })
    isThere = true
    await once(indexer)
    expect(await counts()).toMatchObject({ shelves: 1, vectors: 3, work: 0 })
  })
})

test('a document that comes at the same moment as the model gets its vectors, whichever of the two is first', async () => {
  const at = new Date()
  const uses = { connection: 'made-up', model: 'm' }
  const document = (id: string) => ({ id, name: id, title: 'Refund', digest: id, about: {}, parts: [{ place: '', text: 'The refund is 80 euros.', length: 5, words: ['refund'] }] })
  for (const first of ['document', 'model'] as const) {
    const [shelf, id] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
    await t.store.inArea('finance', (tx) => takeShelf(tx, 'base', first, { id: shelf, at }))
    const works = { document: (tx: AreaTx) => addSearchDocument(tx, shelf, document(id), at), model: async (tx: AreaTx) => void (await addShelfModel(tx, shelf, { model: 'm', uses }, at)) }
    const [begun, mayEnd] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
    const one = t.store.inArea('finance', async (tx) => {
      await works[first](tx)
      begun.resolve()
      await mayEnd.promise
    })
    await begun.promise
    let isOver = false
    const other = t.store.inArea('finance', works[first === 'document' ? 'model' : 'document']).then(() => void (isOver = true))
    await Bun.sleep(150)
    expect([first, isOver]).toEqual([first, false])
    mayEnd.resolve()
    await Promise.all([one, other])
    expect([first, await owner`select document_id::text as id, model from search_work where shelf_id = ${shelf}::uuid`]).toEqual([first, [{ id, model: 'm' }] as never])
  }
})

test('a model that a shelf has already waits for nobody', async () => {
  const [shelf, at] = [Bun.randomUUIDv7(), new Date()]
  await t.store.inArea('finance', async (tx) => {
    await takeShelf(tx, 'base', 'rules', { id: shelf, at })
    await addShelfModel(tx, shelf, { model: 'm', uses: {} }, at)
  })
  const [begun, mayEnd] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
  const long = t.store.inArea('finance', async (tx) => {
    await addSearchDocument(tx, shelf, { id: Bun.randomUUIDv7(), name: 'a', title: 'A', digest: 'a', about: {}, parts: [] }, at)
    begun.resolve()
    await mayEnd.promise
  })
  await begun.promise
  expect(await t.store.inArea('finance', (tx) => addShelfModel(tx, shelf, { model: 'm', uses: {} }, at))).toBe(false)
  mayEnd.resolve()
  await long
})

describe('several programs, and one that is stopped', () => {
  test('share the work: no part is read twice', async () => {
    releases.set('large', documents(40, 5))
    const all = [1, 2, 3].map(() => model({ before: async () => Bun.sleep(1) }))
    const indexers = all.map((one) => programOf(madeUpModels(one)))
    for (const one of indexers) start(one)
    await until(async () => (await counts()).vectors === 200 && (await counts()).work === 0, 'all vectors')
    expect(all.flatMap(read).toSorted()).toEqual(documents(40, 5).flatMap(({ parts }) => parts.map(({ text }) => text)).toSorted())
    expect(await counts()).toEqual({ shelves: 1, parts: 200, vectors: 200, work: 0 })
    expect(all.filter((one) => one.calls.length > 0).length).toBeGreaterThan(1)
  })

  test('go on behind the last batch when one is stopped at any place', async () => {
    releases.set('one', documents(3, 20))
    for (let stopAt = 1; stopAt <= 14; stopAt++) {
      await owner`delete from search_shelves`
      let calls = 0
      const over = new AbortController()
      const first = model({ sideBySide: 1, before: () => { if (++calls === stopAt) over.abort() } })
      await programOf(madeUpModels(first)).run(over.signal)
      const kept = (await counts()).vectors
      const second = model({ sideBySide: 1 })
      await once(programOf(madeUpModels(second)))
      expect(await counts()).toEqual({ shelves: 1, parts: 60, vectors: 60, work: 0 })
      // what was written down is not read again
      expect(read(second)).toHaveLength(60 - kept)
      expect(kept).toBeGreaterThanOrEqual(Math.max(0, Math.min(15, stopAt - 1) - 1) * 4)
    }
  }, 30_000)

  test('ask for nothing more while the database is away: only what was on its way is asked again', async () => {
    releases.set('one', documents(8, 8))
    let isAway = true
    const store = Object.assign(Object.create(t.store) as typeof t.store, {
      inArea: ((area, work, name) => (isAway && name === 'search.vectors' ? Promise.reject(new Error('the line is gone')) : t.store.inArea(area, work, name))) as typeof t.store.inArea,
    })
    // sixteen batches, and two of them at the same time
    const one = model({ sideBySide: 2, atOnce: 4, before: () => Bun.sleep(5) })
    const indexer = programOf(madeUpModels(one), { store })
    await expect(once(indexer)).rejects.toThrow('the line is gone')
    await until(async () => (await counts()).parts === 64 && one.calls.length > 0, 'it reads')
    await Bun.sleep(100)
    expect(one.calls.length).toBeLessThanOrEqual(2)
    isAway = false
    await once(indexer)
    expect(await counts()).toEqual({ shelves: 1, parts: 64, vectors: 64, work: 0 })
    expect(read(one).length).toBeLessThanOrEqual(64 + 2 * 4)
  })

  test('take over what a program that was killed has held, after its time', async () => {
    releases.set('one', documents(1, 4))
    let now = Date.now()
    const clock: Clock = { ...systemClock, now: () => new Date(now) }
    // a killed one says nothing any more, and gives nothing back
    const killed = programOf(madeUpModels(model({ before: () => new Promise(() => {}) })), { clock })
    void once(killed)
    await until(async () => (await owner`select 1 from search_work where held_by is not null`).length === 1, 'it is held')
    const other = model()
    const indexer = programOf(madeUpModels(other), { clock })
    await once(indexer)
    expect(other.calls).toEqual([])
    now += 61_000
    await once(indexer)
    expect(await counts()).toMatchObject({ vectors: 4, work: 0 })
  })

  test('leave a document to the one that still reads it, however long its model takes', async () => {
    releases.set('one', documents(1, 4))
    const clock = new ManualClock()
    const answers = Promise.withResolvers<void>()
    const slow = model({ before: () => answers.promise })
    const reading = once(programOf(madeUpModels(slow), { clock }))
    await until(() => slow.calls.length === 1, 'the model is asked')
    const other = model()
    const indexer = programOf(madeUpModels(other), { clock })
    // five times as long as a program that was killed holds it
    for (let i = 0; i < 20; i++) {
      await clock.advance(15_000)
      await until(async () => (await owner`select 1 from search_work where held_until > ${new Date(clock.now().getTime() + 50_000)}`).length === 1, 'it is held for another minute')
      await once(indexer)
    }
    expect(other.calls).toEqual([])
    answers.resolve()
    await reading
    expect(await counts()).toMatchObject({ vectors: 4, work: 0 })
    expect(slow.calls).toHaveLength(1)
  })

  test('nothing is written for a document that is gone meanwhile', async () => {
    releases.set('one', documents(1, 8))
    const gone = model({ sideBySide: 1, before: async () => void (await owner`delete from search_shelves`) })
    await once(programOf(madeUpModels(gone)))
    expect(await counts()).toEqual({ shelves: 0, parts: 0, vectors: 0, work: 0 })
    expect(gone.calls).toHaveLength(1)
  })
})

describe('a model', () => {
  test('that does not answer is asked again after a pause that grows, and the Console shows it until it works', async () => {
    releases.set('one', documents(2))
    let isAway = true
    let now = Date.parse('2026-12-28T10:00:00Z')
    const one = model({ before: () => { if (isAway) throw new VectorProblem('away', 'There is no connection to the model "m" of the connection "c".') } })
    const indexer = programOf(madeUpModels(one), { clock: { ...systemClock, now: () => new Date(now) } })
    const pauses: number[] = []
    for (let i = 0; i < 9; i++) {
      await once(indexer)
      const [, details] = lines.findLast(([event]) => event === 'search_model_away')!
      pauses.push(Number(details.again_in_ms) / 1000)
      const calls = one.calls.length
      now += Number(details.again_in_ms) - 1
      await once(indexer)
      expect(one.calls.length).toBe(calls)
      now += 1
    }
    expect(pauses).toEqual([5, 10, 20, 40, 80, 160, 320, 600, 600])
    expect(await troubles()).toEqual([{ code: 'search.model_away', message: expect.stringContaining('There is no connection to the model "m"') }])
    isAway = false
    await once(indexer)
    expect(await troubles()).toEqual([])
    expect(await counts()).toMatchObject({ vectors: 6, work: 0 })
  })

  test('that goes away while everything is read shows in the Console from the first question on, until it answers again', async () => {
    releases.set('one', documents(1))
    let isAway = false
    let now = Date.parse('2026-12-28T10:00:00Z')
    const one = model({ before: () => { if (isAway) throw new VectorProblem('away', 'There is no connection to the model "m" of the connection "c".') } })
    const clock = { ...systemClock, now: () => new Date(now) }
    const indexer = programOf(madeUpModels(one), { clock })
    await once(indexer)
    const calls = one.calls.length
    isAway = true
    const search = new DocumentSearch({ store: t.store, clock: systemClock, models: madeUpModels(one), forVendor: async (_a, text) => text, onWithout: (area, why, details) => why === 'away' && indexer.notAnswering(area, details) })
    const ask = async () => (await search.ask({ areaId: 'finance', shelf: { kind: 'release', owner: 'one' }, question: `refund ${now}`, by: 'both', limit: 1 }))!.without
    expect(await ask()).toBe('away')
    await once(indexer)
    expect(await troubles()).toEqual([{ code: 'search.model_away', message: expect.stringContaining('There is no connection to the model "m"') }])
    // it is not there yet when the first pause is over
    now += 5_000
    await once(indexer)
    expect(lines.findLast(([event]) => event === 'search_model_away')![1]).toMatchObject({ again_in_ms: 10_000 })
    isAway = false
    now += 9_999
    await once(indexer)
    expect(await troubles()).toHaveLength(1)
    now += 1
    await once(indexer)
    expect(await troubles()).toEqual([])
    expect(await ask()).toBeNull()
    // to see whether it is there, no text of a document was sent once more
    expect(one.calls.length).toBe(calls)
    expect(one.questions).toContainEqual(expect.stringMatching(/^Is anybody there at /))
  })
  test('that says when to come again is asked then', async () => {
    releases.set('one', documents(1))
    const one = model({ before: () => { throw new VectorProblem('too_many', 'It takes no more.', 42_000) } })
    await once(programOf(madeUpModels(one)))
    expect(lines.find(([event]) => event === 'search_model_away')![1]).toMatchObject({ again_in_ms: 42_000, code: 'too_many' })
  })

  test('that does not take one part gives vectors to all the others, and the Console says so', async () => {
    releases.set('one', documents(2, 10))
    const one = model({ atOnce: 8, before: (_kind, texts) => { if (texts.some((one) => one.includes('number 1.6 '))) throw new VectorProblem('bad_request', 'It answered 400.') } })
    const indexer = programOf(madeUpModels(one))
    await once(indexer)
    expect(await counts()).toMatchObject({ parts: 20, vectors: 19, work: 1 })
    expect((await indexer.states('finance'))[0]).toMatchObject({ waiting: 0, gaveUp: 1 })
    expect((await indexer.states('finance'))[0]!.readyAt).not.toBeNull()
    expect(await troubles()).toEqual([{ code: 'search.left_out', message: 'The model for the search by meaning did not take all parts of one document, so those parts are found by their words alone.' }])
    const calls = one.calls.length
    await once(indexer)
    expect(one.calls.length).toBe(calls)
    // and it is found by its words
    const found = await new DocumentSearch({ store: t.store, clock: systemClock, models: madeUpModels(one), forVendor: async () => null, neverPgvector: true }).ask({ areaId: 'finance', shelf: { kind: 'release', owner: 'one' }, question: 'refund 1.6', by: 'both', limit: 20 })
    expect(found!.parts.filter(({ by }) => by === 'words').map((one) => one.text)).toEqual([text(1, 6)])
    expect(found!.parts).toHaveLength(20)
  })

  test('that takes nothing at all has a problem of its own: no document is given up', async () => {
    releases.set('one', documents(2))
    const one = model({ before: () => { throw new VectorProblem('bad_request', 'It answered 400 (dimensions).') } })
    await once(programOf(madeUpModels(one)))
    expect(await counts()).toMatchObject({ vectors: 0, work: 2 })
    expect([...(await owner`select count(*)::int as n from search_work where gave_up or held_until > now()`)]).toEqual([{ n: 0 }])
    expect((await troubles()).map(({ code }) => code)).toEqual(['search.model_away'])
  })

  test('that is another one now: the questions go to the old one until the new one has read everything', async () => {
    releases.set('one', documents(3))
    const models = madeUpModels(model({ name: 'old:384' }))
    const indexer = programOf(models)
    await once(indexer)
    const ask = async () => (await new DocumentSearch({ store: t.store, clock: systemClock, models, forVendor: async (_a, one) => one, neverPgvector: true }).ask({ areaId: 'finance', shelf: { kind: 'release', owner: 'one' }, question: 'Erstattung', by: 'both', limit: 3 }))!
    let seen: string[] = []
    const next = model({ name: 'new:768', size: 768, sideBySide: 1, before: async (kind) => { if (kind === 'passage') seen.push((await ask()).model!) } })
    models.now = next
    await once(indexer)
    expect(seen).toEqual(['old:384', 'old:384', 'old:384'])
    expect(await ask()).toMatchObject({ model: 'new:768', without: null })
    expect((await ask()).parts).toHaveLength(3)
    // nobody asks for the old vectors any more
    expect([...(await owner`select model, count(*)::int as n from search_vectors group by 1`)]).toEqual([{ model: 'new:768', n: 9 }])
    expect([...(await owner`select model from search_models`)]).toEqual([{ model: 'new:768' }])
    // and back again
    seen = []
    models.now = model({ name: 'old:384' })
    await once(indexer)
    expect(await ask()).toMatchObject({ model: 'old:384' })
  })

  test('that nobody named: the words are there, and the Console says what is missing', async () => {
    releases.set('one', documents(1))
    const models = madeUpModels(null)
    const indexer = programOf(models)
    await once(indexer)
    expect(await counts()).toMatchObject({ parts: 3, vectors: 0, work: 0 })
    expect((await troubles()).map(({ code }) => code)).toEqual(['search.no_model'])
    models.now = model()
    await once(indexer)
    expect(await troubles()).toEqual([])
    expect(await counts()).toMatchObject({ vectors: 3, work: 0 })
  })

  test('of a vendor gets no text that the rules of the area keep', async () => {
    releases.set('one', documents(1))
    const one = model({ isHere: false })
    const tokens: number[] = []
    await once(programOf(madeUpModels(one), { forVendor: async (_area, one) => (one.includes('0.1') ? null : one.replaceAll('refund', '[own]')), onTokens: (_a, _m, n) => tokens.push(n) }))
    expect(read(one)).toEqual([0, 2].map((n) => text(0, n).replace('refund', '[own]')))
    expect(tokens).toEqual([200])
    expect(await counts()).toMatchObject({ vectors: 2 })
  })
})

test('a few documents of an old shelf do not wait behind a hundred thousand of a newer one, and the next one is found at once', async () => {
  const shelf = async (kind: string, name: string, day: string) => (await owner`insert into search_shelves (area_id, id, kind, owner, made_at) values ('finance', gen_random_uuid(), ${kind}, ${name}, ${day}) returning id::text as id`)[0].id as string
  const fill = async (id: string, name: string, many: number, day: string) => {
    await owner`insert into search_documents (area_id, id, shelf_id, name, title, digest, parts, words, editions, about)
      select 'finance', gen_random_uuid(), ${id}::uuid, ${name}::text || i, ${name}::text || i, ${name}::text || i, 1, 3, '{[1,)}', '{}' from generate_series(1, ${many}::int) i`
    await owner`insert into search_models (area_id, shelf_id, model, uses, made_at) values ('finance', ${id}::uuid, 'm', '{}', ${day})`
    await owner`insert into search_work (area_id, document_id, shelf_id, model, since) select area_id, id, shelf_id, 'm', ${day}::timestamptz from search_documents where shelf_id = ${id}::uuid`
  }
  await owner`alter table search_work set (autovacuum_enabled = false)`
  await fill(await shelf('base', 'archive', '2026-06-02'), 'archive-', 100_000, '2026-06-02')
  await fill(await shelf('base', 'refund-rules', '2026-06-01'), 'rule-', 3, '2026-06-03')
  const at = new Date('2026-06-04')
  const take = async () => (await t.store.inArea('finance', (tx) => takeSearchWork(tx, 'm', 'one', at, new Date('2026-06-05'))))?.title.replace(/\d+$/, '')
  expect([await take(), await take(), await take(), await take()]).toEqual(['rule-', 'rule-', 'rule-', 'archive-'])
  const begun = performance.now()
  for (let i = 0; i < 50; i++) expect(await take()).toBe('archive-')
  expect((performance.now() - begun) / 50).toBeLessThan(25)
  await owner`alter table search_work reset (autovacuum_enabled)`
}, 60_000)

test('an area that somebody has stopped gets its shelf and no vectors until it goes on', async () => {
  releases.set('one', documents(6))
  let isStopped = true
  const one = model()
  const indexer = programOf(madeUpModels(one), { isStopped: async () => isStopped })
  await once(indexer)
  expect(await counts()).toMatchObject({ parts: 18, vectors: 0, work: 6 })
  isStopped = false
  await once(indexer)
  expect(await counts()).toMatchObject({ vectors: 18, work: 0 })
})

test('Stop in the middle of a long document holds it there, and afterwards it goes on where it was', async () => {
  releases.set('one', documents(1, 80))
  let isStopped = false
  // 4 texts in a call, 2 calls side by side
  const one = model({ before: (kind) => { if (kind === 'passage' && one.calls.length >= 3) isStopped = true } })
  const indexer = programOf(madeUpModels(one), { isStopped: async () => isStopped })
  await once(indexer)
  // what was on its way is kept
  expect(one.calls.length).toBe(4)
  expect(await counts()).toMatchObject({ parts: 80, vectors: 16, work: 1 })
  await once(indexer)
  expect(one.calls.length).toBe(4)
  one.calls.length = 0
  isStopped = false
  const rest = model()
  // another program can take it at once
  await once(programOf(madeUpModels(rest)))
  expect(read(rest)).toHaveLength(64)
  expect(await counts()).toMatchObject({ vectors: 80, work: 0 })
})

test('without pgvector the Console says so, once', async () => {
  releases.set('one', documents(1))
  const indexer = programOf(madeUpModels(model()), { hasPgvector: async () => false })
  await once(indexer)
  await once(indexer)
  expect(await troubles()).toEqual([{ code: 'search.no_pgvector', message: expect.stringContaining('50,000 parts') }])
  expect((await owner`select times from troubles`)[0]).toEqual({ times: 1 })
})
