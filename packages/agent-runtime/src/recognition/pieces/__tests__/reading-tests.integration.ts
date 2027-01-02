/**
 * The measurement of how well pages are read (BLD-4): each made-up page is read once and paid once, one program at a time is at it, and it ends when nobody
 * can go on. Whoever reads and draws the pages is made up here; `made-up-pages.test.ts` of the package for recognising text looks at the real pages.
 */
import { SQL } from 'bun'
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { systemClock } from '../../../clock/index.ts'
import { verifyArea } from '../../../record/index.ts'
import { listAreaEvents, pageMoneyOf, putReadingTest } from '../../../store/index.ts'
import { createTestStore, type TestStore } from '../../../store/testing/index.ts'
import { newOwner, pageOf } from '../../__tests__/support.ts'
import { type PageReader, ReadingTests, type ReadingTestsParts } from '../../index.ts'
import { type DrawnPage, drawTestPages } from '../drawn-page.ts'
import { pageOfTest } from '../reading-tests.ts'
import type { PiecesAnswer, PiecesReader } from '../reader.ts'
import { answered, at, hand } from './support.ts'

let t: TestStore
let sql: SQL
beforeAll(async () => {
  t = await createTestStore({ connections: 12 })
  sql = new SQL(t.ownerUrl, { max: 2 })
  await newOwner(t.store)
}, 30_000)
afterAll(async () => {
  await sql?.close()
  await t?.drop()
})
beforeEach(async () => {
  await sql`delete from page_reading_tests`
  await sql`delete from page_reading_costs`
})

/** On each page stands a note of two words with the number of the page. Its picture is that number. */
const drawn = (number: number): DrawnPage => ({ png: new Uint8Array([number]), kind: 'note', pieces: [hand(3, `Note ${number}`)] })
const words: Pick<PageReader, 'read'> = { read: async () => ({ ok: true, read: { ...pageOf('Delivery note'), isBlank: false } }) }

/** Reads the notes as they are, unless somebody wants something else. */
function reader(answer?: (page: number, signal: AbortSignal) => Promise<PiecesAnswer> | PiecesAnswer, costUsd: string | null = null): PiecesReader & { pages: number[] } {
  const pages: number[] = []
  return {
    pages,
    async read({ bytes }, signal) {
      const page = (bytes as Uint8Array)[0]!
      pages.push(page)
      return answer ? answer(page, signal!) : answered([hand(3, `Note ${page}`)], costUsd)
    },
  }
}

type Plan = NonNullable<Awaited<ReturnType<ReadingTestsParts['planOf']>>>
const plan = (more: Partial<Plan> & Pick<Plan, 'reader'>): Plan => ({ name: 'main', model: 'eu-model sees-2', atOnce: 3, money: null, ...more })
function testsWith(parts: Partial<ReadingTestsParts> & Pick<ReadingTestsParts, 'planOf'>): ReadingTests {
  return new ReadingTests({
    store: t.store, clock: systemClock, words, languagesOf: () => ({ codes: ['eng'], folder: null }), isStopped: async () => false, draw: async (number) => drawn(Number(number)), againAfterMs: [1, 1], ...parts,
  })
}
const never = new AbortController().signal
const begin = async (tests: ReadingTests, pages = 20) => {
  const test = await tests.begin('finance', { pages, by: 'person-max' })
  if (typeof test === 'string') throw new Error(test)
  return test
}
const newest = async (tests: ReadingTests) => (await tests.list('finance'))[0]!
const today = async () => {
  const [row] = (await sql`select coalesce(sum(usd), 0)::float8 as usd, coalesce(sum(pages), 0)::int as pages from page_reading_costs`) as Array<{ usd: number; pages: number }>
  return row!
}
/** The oldest first. */
const told = async () => (await t.store.inArea('finance', (tx) => listAreaEvents(tx, { limit: 100 }), 'test.told')).toReversed().filter(({ type }) => type.startsWith('page_reading.'))

test('each page comes once, however many somebody wants, and every kind of page is among the first ten', () => {
  const all = Array.from({ length: 200 }, (_, at) => pageOfTest(at))
  expect(new Set(all).size).toBe(200)
  expect([Math.min(...all), Math.max(...all)]).toEqual([1, 200])
  const first = all.slice(0, 10)
  for (const [from, to] of [[1, 100], [101, 140], [141, 180], [181, 200]] as const) expect(first.some((page) => page >= from && page <= to)).toBe(true)
})

test('a made-up page is drawn in a process of its own, with what stands on it', async () => {
  const draw = drawTestPages()
  const [note, empty] = [await draw(1), await draw(200)]
  expect([...note!.png.subarray(1, 4)]).toEqual([...Buffer.from('PNG')])
  expect(note!.kind).toBe('note')
  expect(note!.pieces.some(({ kind }) => kind === 'handwriting')).toBe(true)
  expect([empty!.kind, empty!.pieces]).toEqual(['empty', []])
})

test('all pages are read as those of files are, some at the same time, and the test says what was right, how long it took and what it cost', async () => {
  // every fifth note is read wrong, and one page has too much on it
  const model = reader((page) => (page === pageOfTest(0) ? { kind: 'failed', why: 'too_much', message: '', costUsd: '0.004' } : answered([hand(3, page % 5 === 0 ? `Vote ${page}` : `Note ${page}`)], '0.01')))
  const tests = testsWith({ planOf: async () => plan({ reader: model, money: { ofPage: '0.03', aDay: '5', aFile: '1' } }) })
  const begun = await begin(tests, 20)
  expect(begun).toMatchObject({ state: 'running', reader: 'main', model: 'eu-model sees-2', pages: 20, done: 0, costUsd: '0', mostUsd: '0.6', begunBy: 'person-max', score: { madeUp: 0 } })
  expect(await tests.goOn('finance', never)).toBe(true)

  const pages = Array.from({ length: 20 }, (_, at) => pageOfTest(at))
  expect(model.pages.toSorted((a, b) => a - b)).toEqual(pages.toSorted((a, b) => a - b))
  const wrong = pages.slice(1).filter((page) => page % 5 === 0).length
  const over = await newest(tests)
  expect(over).toMatchObject({ state: 'done', done: 20, why: null, costUsd: '0.194' })
  // two words on each page: of the page with too much on it none is right, and of a wrong one its number
  expect([over.score.right.handwriting, over.score.all.handwriting]).toEqual([40 - 2 - wrong, 40])
  expect(over.endedAt).not.toBeNull()
  expect(await today()).toEqual({ usd: 0.194, pages: 20 })
  // there is nothing to go on with
  expect(await tests.goOn('finance', never)).toBe(false)

  const events = (await told()).slice(-2)
  expect(events.map(({ type }) => type)).toEqual(['page_reading.test_begun', 'page_reading.tested'])
  expect(events[0]).toMatchObject({ actor: { kind: 'person', id: 'person-max' }, details: { test: begun.id, pages: 20, reader: 'main', model: 'eu-model sees-2', mostUsd: '0.6' } })
  expect(events[1]).toMatchObject({ actor: { kind: 'system' }, details: { test: begun.id, state: 'done', done: 20, costUsd: '0.194' } })
  expect((await verifyArea({ store: t.store }, 'finance')).problems).toEqual([])
})

test('on an empty page nothing is asked, and what a reader makes up on a dirty one is counted', async () => {
  const pages: Record<number, DrawnPage> = { [pageOfTest(0)]: { png: new Uint8Array([1]), kind: 'empty', pieces: [] }, [pageOfTest(1)]: { png: new Uint8Array([2]), kind: 'empty', pieces: [] } }
  const here = reader(() => answered([hand(3, 'two words')]))
  const tests = testsWith({
    planOf: async () => plan({ reader: here, name: 'here', model: null, atOnce: 1 }), draw: async (number) => pages[Number(number)] ?? drawn(Number(number)),
    words: { read: async (bytes) => ({ ok: true, read: { ...pageOf('Delivery note'), isBlank: (bytes as Uint8Array)[0] === 1 } }) },
  })
  await begin(tests, 10)
  await tests.goOn('finance', never)
  expect(here.pages).not.toContain(1)
  expect(await newest(tests)).toMatchObject({ state: 'done', reader: 'here', model: null, mostUsd: null, costUsd: '0', score: { madeUp: 2 } })
  expect(await today()).toEqual({ usd: 0, pages: 0 })
})

test('an area has one test at a time, also when two people press at once, and one without a reader has none', async () => {
  const tests = testsWith({ planOf: async () => plan({ reader: reader() }) })
  const both = await Promise.all([1, 2].map(() => tests.begin('finance', { pages: 10, by: 'person-max' })))
  expect(both.filter((one) => one === 'running')).toHaveLength(1)
  expect(await tests.begin('finance', { pages: 10, by: 'person-max' })).toBe('running')
  expect(await testsWith({ planOf: async () => null }).begin('finance', { pages: 10, by: 'person-max' })).toBe('no_reader')
})

test('of two programs one is at a test, and when it says nothing any more the other one goes on behind what it has read', async () => {
  const gate = Promise.withResolvers<void>()
  let read = 0
  const slow = reader(async (page, signal) => {
    if (++read > 6) await Promise.race([gate.promise, new Promise((_, no) => signal.addEventListener('abort', () => no(signal.reason)))])
    return answered([hand(3, `Note ${page}`)])
  })
  const other = reader()
  const planFor = (one: ReturnType<typeof reader>) => async () => plan({ reader: one })
  const [first, second] = [testsWith({ planOf: planFor(slow), leaseMs: 600 }), testsWith({ planOf: planFor(other), leaseMs: 600 })]
  await begin(first, 12)
  const stops = new AbortController()
  const going = first.goOn('finance', stops.signal)
  while (read < 7) await Bun.sleep(5)
  // the first one is at its third part, and holds it for longer than its time
  await Bun.sleep(900)
  expect(await second.goOn('finance', never)).toBe(false)
  stops.abort(new Error('stops'))
  await expect(going).rejects.toThrow('stops')
  await going.catch(() => {})
  expect(await second.goOn('finance', never)).toBe(true)
  expect(other.pages.toSorted((a, b) => a - b)).toEqual(Array.from({ length: 6 }, (_, i) => pageOfTest(i + 6)).toSorted((a, b) => a - b))
  expect(await newest(first)).toMatchObject({ state: 'done', done: 12, score: { right: { handwriting: 24 }, all: { handwriting: 24 } } })
})

test('a program that comes back too late, and has read the same pages as another one, counts nothing twice', async () => {
  const tests = testsWith({ planOf: async () => plan({ reader: reader() }) })
  await begin(tests, 12)
  const { id } = await newest(tests)
  const put = (from: number, done: number) => t.store.inArea('finance', (tx) => putReadingTest(tx, { id, from }, { done, score: {}, ms: 5, costUsd: '0.01' }), 'test')
  expect([await put(0, 4), await put(0, 4), await put(4, 8), await put(0, 4)]).toEqual([true, false, true, false])
  expect(await newest(tests)).toMatchObject({ done: 8, ms: 10, costUsd: '0.02' })
})

test('a person ends it in the middle: no page is asked for any more, what is measured stays, and it can begin again at once', async () => {
  let asked = 0
  const model = reader(async (page, signal) => {
    if (++asked > 3) await new Promise((_, no) => signal.addEventListener('abort', () => no(signal.reason)))
    return answered([hand(3, `Note ${page}`)], '0.01')
  })
  const tests = testsWith({ planOf: async () => plan({ reader: model, money: { ofPage: '0.03', aDay: '5', aFile: '1' } }) })
  const { id } = await begin(tests)
  const going = tests.goOn('finance', never)
  while (asked < 6) await Bun.sleep(5)
  expect(await tests.stop('finance', id, 'person-eve')).toMatchObject({ state: 'stopped', done: 3, costUsd: '0.03' })
  expect(await going).toBe(true)
  expect(asked).toBe(6)
  // nobody knows what the three cost that were on their way
  expect(await today()).toEqual({ usd: 0.12, pages: 6 })
  // once more is no mistake, and changes nothing
  expect(await tests.stop('finance', id, 'person-max')).toMatchObject({ state: 'stopped', done: 3 })
  expect(await tests.stop('finance', 'nobody-knows-it', 'person-max')).toBeNull()
  expect((await told()).at(-1)).toMatchObject({ type: 'page_reading.test_stopped', actor: { kind: 'person', id: 'person-eve' }, details: { test: id, state: 'stopped', done: 3 } })
  expect(await begin(tests)).toMatchObject({ state: 'running', done: 0 })
})

test('it ends when the money of the day is spent, when nobody answers, and when the area has another reader, and says why', async () => {
  const money = { ofPage: '0.03', aDay: '0.1', aFile: '1' }
  const paid = testsWith({ planOf: async () => plan({ reader: reader(undefined, '0.03'), money, atOnce: 1 }) })
  await begin(paid)
  await paid.goOn('finance', never)
  expect(await newest(paid)).toMatchObject({ state: 'failed', why: 'no_money', done: 3, costUsd: '0.09', score: { all: { handwriting: 6 } } })
  expect(await today()).toEqual({ usd: 0.09, pages: 3 })

  let tries = 0
  const away = testsWith({ planOf: async () => plan({ reader: reader((page) => (page === pageOfTest(1) ? (tries++, { kind: 'failed', why: 'later', message: '' }) : answered([hand(3, `Note ${page}`)]))), atOnce: 1 }) })
  await begin(away)
  await away.goOn('finance', never)
  expect([tries, await newest(away)]).toMatchObject([3, { state: 'failed', why: 'away', done: 1 }])

  for (const now of [plan({ reader: reader(), model: 'eu-model sees-3' }), plan({ reader: reader(), name: 'here', model: null }), null]) {
    let asked = 0
    const other = testsWith({ planOf: async () => (asked++ < 2 ? plan({ reader: reader(), atOnce: 1 }) : now) })
    await begin(other)
    await other.goOn('finance', never)
    expect(await newest(other)).toMatchObject({ state: 'failed', why: 'reader', done: 1 })
  }
})

test('a reader that was away once is asked again, and what each try cost counts', async () => {
  let tries = 0
  const model = reader((page) => (page === pageOfTest(0) && ++tries < 3 ? { kind: 'failed', why: 'later', message: '', costUsd: '0.002' } : answered([hand(3, `Note ${page}`)], '0.01')))
  const tests = testsWith({ planOf: async () => plan({ reader: model, money: { ofPage: '0.03', aDay: '5', aFile: '1' } }) })
  await begin(tests, 10)
  await tests.goOn('finance', never)
  expect(await newest(tests)).toMatchObject({ state: 'done', done: 10, costUsd: '0.104', score: { right: { handwriting: 20 } } })
  expect(await today()).toEqual({ usd: 0.104, pages: 10 })
})

test('while somebody has stopped the area nothing is read, and afterwards it goes on where it was', async () => {
  let isStopped = false
  const model = reader((page) => {
    isStopped = model.pages.length === 6
    return answered([hand(3, `Note ${page}`)])
  })
  const tests = testsWith({ planOf: async () => plan({ reader: model }), isStopped: async () => isStopped })
  await begin(tests, 12)
  expect(await tests.goOn('finance', never)).toBe(false)
  expect(await tests.goOn('finance', never)).toBe(false)
  expect([model.pages.length, await newest(tests)]).toMatchObject([6, { state: 'running', done: 6 }])
  isStopped = false
  expect(await tests.goOn('finance', never)).toBe(true)
  expect(new Set(model.pages).size).toBe(12)
  expect(await newest(tests)).toMatchObject({ state: 'done', done: 12 })
})

test('a machine without memory for a page waits, and does not count the page as wrong', async () => {
  let isFull = true
  const tests = testsWith({ planOf: async () => plan({ reader: reader() }), draw: async (number) => (isFull ? null : drawn(Number(number))) })
  await begin(tests, 10)
  expect(await tests.goOn('finance', never)).toBe(false)
  expect(await newest(tests)).toMatchObject({ state: 'running', done: 0 })
  isFull = false
  expect(await tests.goOn('finance', never)).toBe(true)
  expect(await newest(tests)).toMatchObject({ state: 'done', score: { right: { handwriting: 20 } } })
})

test('the last twenty of an area stay, and the money of a day is one for pages of files and of tests', async () => {
  const tests = testsWith({ planOf: async () => plan({ reader: reader(undefined, '0.01'), money: { ofPage: '0.03', aDay: '500', aFile: '1' } }) })
  for (let i = 0; i < 22; i++) await tests.stop('finance', (await begin(tests, 10)).id, 'person-max')
  expect(await tests.list('finance', 100)).toHaveLength(20)
  await begin(tests, 10)
  await tests.goOn('finance', never)
  const day = new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Berlin' })
  expect(await t.store.inArea('finance', (tx) => pageMoneyOf(tx, day), 'test.money')).toEqual({ usd: '0.1', pages: 10 })
})

test('what a table, a chart, a stamp, a formula, a signature and a box are held against', async () => {
  const pieces = [
    at(2, { kind: 'table', rows: [['Part', 'Pieces'], ['Bolt', '12']] }), at(5, { kind: 'formula', latex: 'a+b' }), at(7, { kind: 'signature', isThere: true }), at(8, { kind: 'tick', isOn: true, text: 'Complete' }),
    at(9, { kind: 'stamp', text: 'PAID 3 March 2026', day: '2026-03-03' }),
  ]
  const page: DrawnPage = { png: new Uint8Array([1]), kind: 'note', pieces }
  const tests = testsWith({ planOf: async () => plan({ reader: reader(() => answered([...pieces.slice(0, 2), at(7, { kind: 'signature', isThere: false }), pieces[3]!])) }), draw: async () => page })
  await begin(tests, 10)
  await tests.goOn('finance', never)
  const { right, all } = (await newest(tests)).score
  expect(all).toMatchObject({ tables: 40, formulas: 10, signatures: 10, ticks: 10, stamps: 10 })
  expect(right).toMatchObject({ tables: 40, formulas: 10, signatures: 0, ticks: 10, stamps: 0 })
})
