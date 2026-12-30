/** What a run adds up for the numbers above the runs (SEE-3): its wait for people, its calls of tools and what a cache saved, as it works and for runs from before. */
import { SQL } from 'bun'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { RunEvent } from '../../contracts/index.ts'
import { StoredRunRecord } from '../../record/index.ts'
import * as store from '../index.ts'
import type { AreaTx, RunState } from '../index.ts'
import { addTestRelease, createTestStore, type TestStore } from '../testing/index.ts'

const KEYS = { current: 'test', keys: new Map([['test', new Uint8Array(32).fill(7)]]) }
let t: TestStore
let owner: SQL
let releaseId: string
beforeAll(async () => {
  t = await createTestStore()
  owner = new SQL(t.ownerUrl, { max: 1 })
  releaseId = await addTestRelease(t.store, 'finance', '1.0.0')
}, 30_000)
afterAll(async () => {
  await owner?.close()
  await t?.drop()
})

const inFinance = <T>(work: (tx: AreaTx) => Promise<T>): Promise<T> => t.store.inArea('finance', work)
const at = (minute: number): Date => new Date(Date.UTC(2026, 10, 2, 9, minute))
const MINUTE = 60_000

async function addRun(id: string, minute = 0): Promise<string> {
  await inFinance(async (tx) => {
    const { caseId } = await store.takeCase(tx, { package: 'refunds', workflow: 'refund', key: id, caseId: `case-${id}`, runId: id, until: at(600), at: at(minute) })
    await store.addRun(tx, { id, caseId, releaseId, package: 'refunds', workflow: 'refund', state: 'queued', startedBy: { kind: 'event', id: 'letters' }, input: { inline: {} }, at: at(minute) })
  })
  return id
}
const move = (id: string, to: RunState, minute: number) => inFinance((tx) => store.moveRun(tx, id, { from: ['queued', 'running', 'waiting', 'paused'], to, at: at(minute) }))
const asks = (run: string, id: string, minute: number) => owner`insert into questions (area_id, id, run_id, request_key, request, role, created_at, ends_at, next_at) values ('finance', ${id}, ${run}, ${id}, '{}', 'lead', ${at(minute)}, ${at(900)}, ${at(900)})`
const answers = (id: string, minute: number) => owner`update questions set state = 'answered', next_at = null, ended_at = ${at(minute)} where id = ${id}`
const asksFor = (run: string, id: string, minute: number) => owner`insert into approvals (area_id, id, run_id, request_key, digest, request, role, created_at, ends_at, next_at) values ('finance', ${id}, ${run}, ${id}, ${id}, '{}', 'lead', ${at(minute)}, ${at(900)}, ${at(900)})`
const says = (id: string, minute: number) => owner`update approvals set state = 'refused', next_at = null, ended_at = ${at(minute)} where id = ${id}`

async function tell(runId: string, events: ReadonlyArray<readonly [key: string, event: RunEvent]>): Promise<void> {
  const { caseId } = (await inFinance((tx) => store.getRun(tx, runId)))!
  const releaseDigest = (await inFinance((tx) => store.getRelease(tx, releaseId)))!.digest
  for (const [eventKey, event] of events) await new StoredRunRecord({ store: t.store, clock: { now: () => at(1) }, keys: KEYS }).append({ scope: { areaId: 'finance', runId, caseId, releaseDigest }, eventKey, actor: { kind: 'agent', id: 'clerk' }, event })
}
const asked = (requestKey: string, id: string, kind: 'read' | 'action' = 'read'): RunEvent => ({ type: 'action.asked', v: 1, requestKey, step: 'look', tool: { kind, id }, agentId: 'clerk', forPerson: null, input: {}, undoes: null })
const done = (requestKey: string): RunEvent => ({ type: 'action.done', v: 5, requestKey, receipt: `receipt of ${requestKey}`, output: null, allowedBy: [], saw: null, notes: [], documents: [], used: null, before: false })
const problem = { code: 'limit', by: null, message: 'No.' }
const called = (cacheRead: number, savedUsd: string | null): RunEvent => ({
  type: 'model.called', v: 5, step: 'look', role: 'main', model: { connection: 'house', model: 'large', version: null }, usage: { input: 10, output: 5, cacheRead, cacheWrite: 0, estimated: false }, costUsd: '0.01', failure: null,
  measured: { beganAt: at(0).toISOString(), ms: 100, sentMs: 1, firstPieceMs: 10, firstWordMs: 20, writingMs: 50, words: 3, thinking: null, thinkingUsd: null, cached: cacheRead, savedUsd, stopped: 'end_turn', tries: [] },
})

const sums = async (id: string) => (await owner`select person_ms::float8 as waited, tool_calls::int as calls, saved_usd::float8 as saved, tokens_in::int as input, tokens_out::int as output, tokens_cached::int as cached from run_facts where run_id = ${id}`)[0]
const NOTHING = { waited: 0, calls: 0, saved: null, input: 0, output: 0, cached: null }

test('a run waits for people for as long as one of its questions is open, two at the same time once', async () => {
  const id = await addRun('waits')
  expect(await sums(id)).toEqual(NOTHING)
  await move(id, 'running', 0)
  await asks(id, 'q1', 5)
  await asksFor(id, 'a1', 10)
  await move(id, 'waiting', 10)
  await answers('q1', 15)
  // it waits still, and how long nobody knows yet
  expect(await sums(id)).toEqual(NOTHING)
  await says('a1', 20)
  await move(id, 'running', 21)
  expect(await sums(id)).toEqual({ ...NOTHING, waited: 15 * MINUTE })
  // a second time, and one that is asked for while another branch works. Nobody answers it: it is over with the run
  await asks(id, 'q2', 40)
  await move(id, 'waiting', 40)
  await answers('q2', 41)
  await move(id, 'running', 42)
  await asks(id, 'q3', 50)
  expect(await sums(id)).toEqual({ ...NOTHING, waited: 16 * MINUTE })
  await move(id, 'canceled', 54)
  expect(await sums(id)).toEqual({ ...NOTHING, waited: 20 * MINUTE })
})

test('a wait for something else than a person is none', async () => {
  const id = await addRun('timer')
  await move(id, 'running', 0)
  await owner`insert into run_steps (area_id, run_id, key, step, kind, state, started_at, ended_at) values ('finance', ${id}, 'w', 'w', 'wait', 'done', ${at(1)}, ${at(30)})`
  await move(id, 'waiting', 1)
  await move(id, 'running', 30)
  await move(id, 'done', 31)
  expect(await sums(id)).toEqual(NOTHING)
})

test('each call of a tool counts once, and what the caches saved is added up, also below 0', async () => {
  const id = await addRun('works')
  await tell(id, [
    ['1/asked', asked('1', 'list-invoices')], ['1/done/r', done('1')], ['2/asked', asked('2', 'list-invoices')], ['2/done/r', done('2')],
    ['3/asked', asked('3', 'pay', 'action')], ['3/unknown/t', { type: 'action.unknown', v: 2, requestKey: '3', attemptId: 't', problem, allowedBy: [] }],
    ['4/asked', asked('4', 'pay', 'action')], ['4/refused/limit', { type: 'action.refused', v: 2, requestKey: '4', problem, allowedBy: [] }],
  ])
  expect(await sums(id)).toEqual({ ...NOTHING, calls: 4 })
  // now somebody knows what became of the third one: it is the same call
  await tell(id, [['3/done/t', done('3')]])
  expect(await sums(id)).toEqual({ ...NOTHING, calls: 4 })
  await tell(id, [['m1', called(0, '-0.002')]])
  expect(await sums(id)).toEqual({ waited: 0, calls: 4, saved: -0.002, input: 10, output: 5, cached: 0 })
  await tell(id, [['m2', called(1000, '0.0045')], ['m3', called(500, null)]])
  expect(await sums(id)).toEqual({ waited: 0, calls: 4, saved: 0.0025, input: 1530, output: 15, cached: 1500 })
})

test('runs from before get the same numbers, the newest first, and of one whose record is gone nobody knows them', async () => {
  for (const [index, id] of ['old-1', 'old-2', 'old-3', 'gone'].entries()) {
    await addRun(id, index + 1)
    await move(id, 'running', 4)
    await asks(id, `q of ${id}`, 5)
    await answers(`q of ${id}`, 6 + index)
    await tell(id, [['1/asked', asked('1', 'pay', 'action')], ['1/done/r', done('1')], ['m1', called(100, '0.001')]])
    await move(id, 'done', 20)
  }
  const goesOn = await addRun('goes on', 6)
  await move(goesOn, 'running', 4)
  await owner`update runs set record_deleted_by = 1 where id = 'gone'`
  const before = await owner`select run_id, person_ms, tool_calls, saved_usd, tokens_in, tokens_out, tokens_cached from run_facts order by run_id`
  // as the migration finds them: `old-3` from before the tokens, too
  await owner`update run_facts set person_ms = null, tool_calls = null`
  await owner`update run_facts set saved_usd = null, tokens_in = null, tokens_out = null, tokens_cached = null where run_id = 'old-3'`
  await owner`insert into run_sums_left (area_id, before_at, before_id) values ('finance', 'infinity', '')`
  expect(await inFinance(store.summedSince)).toEqual({ at: null })

  // a run from before that goes on in the meantime loses nothing
  await tell(goesOn, [['1/asked', asked('1', 'pay', 'action')], ['1/done/r', done('1')]])
  expect(await sums(goesOn)).toMatchObject({ waited: null, calls: null })
  const seen: string[] = []
  for (;;) {
    const next = await inFinance((tx) => store.listRunsToSum(tx, 3))
    if (next.length === 0) break
    seen.push(...next)
    // two programs at the same time
    const held = await Promise.all([inFinance((tx) => store.sumOldRuns(tx, next)), inFinance((tx) => store.sumOldRuns(tx, next))])
    for (const id of new Set(held.flat())) await inFinance((tx) => store.sumOldRuns(tx, [id], { wait: true }))
    await inFinance((tx) => store.noteSummed(tx, next.at(-1)!))
    expect((await inFinance(store.summedSince))!.at).toBeInstanceOf(Date)
  }
  await inFinance((tx) => store.noteSummed(tx, null))
  expect(await inFinance(store.summedSince)).toBeNull()
  expect(seen.slice(0, 5)).toEqual(['goes on', 'gone', 'old-3', 'old-2', 'old-1'])
  expect(seen).toHaveLength(before.length)
  expect(await sums(goesOn)).toMatchObject({ waited: 0, calls: 1 })
  expect(await sums('gone')).toMatchObject({ waited: null, calls: 1 })
  const others = (rows: Array<{ run_id: string }>) => rows.filter(({ run_id }) => run_id !== goesOn && run_id !== 'gone')
  expect(others(await owner`select run_id, person_ms, tool_calls, saved_usd, tokens_in, tokens_out, tokens_cached from run_facts order by run_id`)).toEqual(others(before))
  expect(await sums('old-3')).toEqual({ waited: 3 * MINUTE, calls: 1, saved: 0.001, input: 110, output: 5, cached: 100 })

  // and a run that is older than all facts gets them with the others
  await owner`delete from run_uses where run_id in ('old-2', 'gone')`
  await owner`delete from model_calls where run_id in ('old-2', 'gone')`
  await owner`delete from run_facts where run_id in ('old-2', 'gone')`
  await inFinance((tx) => store.countOldRuns(tx, ['old-2', 'gone']))
  expect(await sums('old-2')).toEqual({ waited: 2 * MINUTE, calls: 1, saved: 0.001, input: 110, output: 5, cached: 100 })
  expect(await sums('gone')).toEqual({ waited: null, calls: null, saved: null, input: null, output: null, cached: null })
})
