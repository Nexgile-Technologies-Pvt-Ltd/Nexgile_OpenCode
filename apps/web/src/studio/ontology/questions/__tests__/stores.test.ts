/** What the page of tables and numbers reads, finds and asks a Runtime for (DAT-4). */
import { describe, expect, test } from 'bun:test'
import type { StudioAsked, StudioTablesAsk } from '@nexgile/platform-client'
import { errorAnswer, fakeFetch, IDS, type Answer, type RecordedRequest } from '../../../../shell/__tests__/fake-fetch'
import { reasonOf } from '../../../../shell/errors'
import { createWebPlatformClient } from '../../../../shell/platform'
import { AskedStore, nextAsked, searchIn, waitingIn } from '../asked-store'
import { WorkStore } from '../work-store'
import { SALES, work, WORK_ID } from './made-up'

const ok = (body: unknown): Answer => ({ status: 200, body })
const PARAMS = { orgId: IDS.acme, projectId: IDS.created }
function setUp(answer: (request: RecordedRequest) => Answer | Promise<Answer>) {
  const { fetch, requests } = fakeFetch(answer)
  return { client: createWebPlatformClient({ onUnauthorized: () => {}, fetch }), requests }
}
function later<T>() {
  let give!: (value: T) => void
  const promise = new Promise<T>((resolve) => { give = resolve })
  return { promise, give }
}

describe('the list of tables and numbers', () => {
  test('what is shown stays while it is read again, also when that goes wrong, and only the last answer counts', async () => {
    const first = later<Answer>()
    let calls = 0
    const { client } = setUp(() => (++calls === 1 ? first.promise : calls === 2 ? ok(SALES) : errorAnswer(500, 'internal')))
    const store = new AskedStore(client, PARAMS)
    const slow = store.read()
    expect(store.getSnapshot()).toMatchObject({ asked: null, reading: true })
    await store.read()
    first.give(ok({ ...SALES, tables: [] }))
    await slow
    expect(store.getSnapshot().asked?.tables.length).toBe(SALES.tables.length)
    await store.read()
    expect(store.getSnapshot().asked?.tables.length).toBe(SALES.tables.length)
    expect(reasonOf(store.getSnapshot().error)).not.toBeNull()
  })

  test('is searched by title, table, other words and columns, whatever the capitals are', () => {
    const search = searchIn(SALES)
    const found = (words: string) => { const { tables, numbers } = search(words); return [tables.map(({ table, columns }) => [table.id, ...columns.map(({ name }) => name)].join(' ')), numbers.map(({ id }) => id)] }
    expect(search('  ').tables.length).toBe(SALES.tables.length)
    expect(found('SALES.ORDERS')[0]).toEqual(['order'])
    // another word for the table finds it whole, a column finds its table with the column
    expect(found('sales orders')[0]).toEqual(['order'])
    expect(found('ctry_cd')[0]).toEqual(['order region'])
    expect(found('Net amount')[0]).toEqual(['order net_amount'])
    // "revenue" is another word for the turnover
    expect(found('Revenue')[1]).toEqual(['turnover'])
    expect(found('nothing like this')).toEqual([[], []])
    expect(searchIn({ tables: [{ ...SALES.tables[0]!, title: 'Gro\u0308\u00dfe' }], numbers: [] })('GRÖßE').tables.length).toBe(1)
  })

  test('of 5,000 columns is searched in less than 100 ms, also for the first letter', () => {
    const tables = Array.from({ length: 200 }, (_, table) => ({ ...SALES.tables[0]!, id: `t-${table}`, title: `Table ${table}`, columns: Array.from({ length: 25 }, (_, column) => ({ name: `c_${column}`, title: `Column ${table}-${column}`, column: null })) }))
    const search = searchIn({ tables, numbers: [] })
    const start = performance.now()
    expect(search('Column 199-24').tables.map(({ table, columns }) => [table.id, columns.length])).toEqual([['t-199', 1]])
    expect(search('c').tables.length).toBe(200)
    expect(performance.now() - start).toBeLessThan(100)
  })

  test('after a decision the next one that waits opens, and the first one again after the last', () => {
    const states = (tables: string[], numbers: string[]): StudioAsked => ({
      ...SALES, tables: tables.map((state, at) => ({ ...SALES.tables[0]!, id: `t${at}`, state: state as 'draft' })), numbers: numbers.map((state, at) => ({ ...SALES.numbers[0]!, id: `n${at}`, state: state as 'draft' })),
    })
    const some = states(['draft', 'approved', 'tested'], ['outdated', 'approved'])
    expect(waitingIn(some).map(({ id }) => id)).toEqual(['t0', 't2', 'n0'])
    expect([nextAsked(some, { kind: 'object', id: 't0' }), nextAsked(some, { kind: 'object', id: 't2' }), nextAsked(some, { kind: 'number', id: 'n0' })].map((one) => one?.id)).toEqual(['t2', 'n0', 't0'])
    expect(nextAsked(states(['draft'], ['approved']), { kind: 'object', id: 't0' })).toBeNull()
  })
})

describe('the work of a Runtime', () => {
  const ASK: StudioTablesAsk = { do: 'draft', runtimeId: IDS.beta, area: 'sales-test', connection: 'warehouse', tables: [{ schema: 'sales', name: 'orders' }], model: null, examples: true }
  const pause = () => Promise.resolve()

  test('two presses ask once, and it is looked after until it is over', async () => {
    let looks = 0
    const { client, requests } = setUp(({ method }) => (method === 'POST' ? ok(work({ state: 'waiting' })) : ok(work({ state: ++looks < 3 ? 'running' : 'done', result: looks < 3 ? null : {} }))))
    const store = new WorkStore({ client, params: PARAMS, pause, isHidden: () => false })
    const over = new Promise<void>((resolve) => store.subscribe(() => { if (store.getSnapshot().work?.state === 'done') resolve() }))
    const [one, other] = await Promise.all([store.ask(ASK), store.ask(ASK)])
    expect([one?.id, other]).toEqual([WORK_ID, null])
    await over
    await pause()
    expect(requests.map(({ method }) => method)).toEqual(['POST', 'GET', 'GET', 'GET'])
  })

  test('that nobody looks at any more is gone from the page, and what was still on its way does not bring it back', async () => {
    const asked = Promise.withResolvers<void>()
    const { client } = setUp(async () => { await asked.promise; return ok(work({ state: 'running' })) })
    const store = new WorkStore({ client, params: PARAMS, pause, isHidden: () => false })
    store.follow(WORK_ID)
    store.forget()
    asked.resolve()
    for (let turn = 0; turn < 5; turn++) await new Promise((resolve) => setTimeout(resolve, 0))
    expect(store.getSnapshot().work).toBeNull()
  })

  test('an answer that got lost is asked for with the same key, and another wish with another one', async () => {
    let isAway = true
    const { client, requests } = setUp(() => (isAway ? errorAnswer(422, 'validation_failed') : ok(work({ state: 'done' }))))
    const store = new WorkStore({ client, params: PARAMS, pause, isHidden: () => false })
    expect(await store.ask(ASK)).toBeNull()
    expect(store.getSnapshot().error).not.toBeNull()
    await store.ask({ ...ASK, examples: false })
    isAway = false
    await store.ask(ASK)
    const keys = requests.filter(({ method }) => method === 'POST').map(({ headers }) => headers['idempotency-key'] ?? headers['Idempotency-Key'])
    expect(keys[0]).toBeString()
    expect(keys[2]).toBe(keys[0]!)
    expect(keys[1]).not.toBe(keys[0]!)
    expect(store.getSnapshot()).toMatchObject({ error: null, work: { state: 'done' } })
  })

  test('that cannot be read for a moment is asked for again, and one that is not there is not', async () => {
    let calls = 0
    const waits: number[] = []
    const broken = setUp(() => (++calls <= 2 ? errorAnswer(500, 'internal') : ok(work({ state: 'done' }))))
    const store = new WorkStore({ client: broken.client, params: PARAMS, pause: (ms) => { waits.push(ms); return Promise.resolve() }, isHidden: () => false })
    const over = new Promise<void>((resolve) => store.subscribe(() => { if (store.getSnapshot().work) resolve() }))
    store.follow(WORK_ID)
    await over
    expect(waits).toEqual([2_000, 4_000])
    expect(store.getSnapshot().error).toBeNull()

    const gone = setUp(() => errorAnswer(404, 'not_found'))
    const other = new WorkStore({ client: gone.client, params: PARAMS, pause, isHidden: () => false })
    const failed = new Promise<void>((resolve) => other.subscribe(() => { if (other.getSnapshot().error) resolve() }))
    other.follow(WORK_ID)
    await failed
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(gone.requests.length).toBe(1)
  })

  test('is stopped once, and what is said about it afterwards is the answer to that', async () => {
    const { client, requests } = setUp(({ path }) => ok(path.endsWith('/stop') ? work({ state: 'stopped' }) : work()))
    const store = new WorkStore({ client, params: PARAMS, pause: () => new Promise(() => {}), isHidden: () => false })
    const running = new Promise<void>((resolve) => store.subscribe(() => { if (store.getSnapshot().work) resolve() }))
    store.follow(WORK_ID)
    await running
    await Promise.all([store.stop(), store.stop()])
    await store.stop()
    expect(store.getSnapshot()).toMatchObject({ work: { state: 'stopped' }, stopping: false })
    expect(requests.filter(({ path }) => path.endsWith('/stop')).length).toBe(1)
  })
})
