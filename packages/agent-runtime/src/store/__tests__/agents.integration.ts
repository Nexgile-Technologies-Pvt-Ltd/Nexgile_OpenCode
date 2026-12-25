/** What agents did and what it cost, as the record of the runs says it (CNS-4). */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { Actor, RunEvent } from '../../contracts/index.ts'
import { StoredRunRecord } from '../../record/index.ts'
import * as store from '../index.ts'
import { addTestRelease, addTestRun, createTestStore, type TestStore } from '../testing/index.ts'

const KEYS = { current: 'test', keys: new Map([['test', new Uint8Array(32).fill(7)]]) }
const BERLIN = 'Europe/Berlin'

let t: TestStore
beforeAll(async () => {
  t = await createTestStore()
}, 30_000)
afterAll(() => t?.drop())

let count = 0
interface Called {
  usd: string | null
  at: string
  agent?: string
  model?: string | null
  usage?: Partial<{ input: number; output: number; cacheRead: number; cacheWrite: number }> | null
}
/** Calls of models in the record of a run, each at its moment. */
async function called(areaId: string, runId: string, calls: readonly Called[]): Promise<void> {
  const { caseId, releaseDigest } = await t.store.inArea(areaId, async (tx) => {
    const run = (await store.getRun(tx, runId))!
    return { caseId: run.caseId, releaseDigest: (await store.getRelease(tx, run.releaseId))!.digest }
  })
  for (const { usd, at, agent = 'reader', model = 'model-a', usage = {} } of calls) {
    const record = new StoredRunRecord({ store: t.store, clock: { now: () => new Date(at) }, keys: KEYS })
    const actor: Actor = { kind: 'agent', id: agent }
    const event: RunEvent = {
      type: 'model.called', v: 1, step: 'read', role: 'main', model: model === null ? null : { connection: 'claude', model, version: null },
      usage: usage && { input: 100, output: 10, cacheRead: 0, cacheWrite: 0, estimated: false, ...usage }, costUsd: usd, failure: usage === null ? 'not_set_up' : null,
    }
    await record.append({ scope: { areaId, runId, caseId, releaseDigest }, eventKey: `call ${++count}`, actor, event })
  }
}
const costs = (question: Omit<store.CostQuestion, 'timeZone'> & { timeZone?: string }, area = 'finance') => t.store.inArea(area, (tx) => store.sumCosts(tx, { timeZone: BERLIN, ...question }))
const one = (more: Partial<store.Cost> = {}): store.Cost => ({ costUsd: '0', calls: 1, callsWithoutPrice: 0, runs: 1, tokensIn: 100, tokensOut: 10, ...more })

describe('the cost', () => {
  let releaseId: string
  beforeAll(async () => {
    releaseId = await addTestRelease(t.store, 'finance', 'costs')
  })
  const run = (workflow = 'refund') => addTestRun(t.store, 'finance', { releaseId, workflow })

  test('is the sum of the calls by day, agent, workflow and model, and each of these sums is the whole', async () => {
    const [first, second] = [await run(), await run('reminder')]
    await called('finance', first, [
      { usd: '0.10', at: '2027-03-02T09:00:00Z', usage: { cacheRead: 7, cacheWrite: 3 } },
      { usd: '0.20', at: '2027-03-02T10:00:00Z' },
      { usd: '0.03', at: '2027-03-03T10:00:00Z', agent: 'checker', model: 'model-b' },
    ])
    await called('finance', second, [{ usd: '0.000001', at: '2027-03-02T11:00:00Z' }])
    const result = await costs({ from: '2027-03-02', to: '2027-03-03' })
    expect(result).toEqual({
      total: one({ costUsd: '0.330001', calls: 4, runs: 2, tokensIn: 410, tokensOut: 40 }),
      days: [
        { day: '2027-03-02', ...one({ costUsd: '0.300001', calls: 3, runs: 2, tokensIn: 310, tokensOut: 30 }) },
        { day: '2027-03-03', ...one({ costUsd: '0.03' }) },
      ],
      agents: [
        { package: 'refunds', agent: 'reader', ...one({ costUsd: '0.300001', calls: 3, runs: 2, tokensIn: 310, tokensOut: 30 }) },
        { package: 'refunds', agent: 'checker', ...one({ costUsd: '0.03' }) },
      ],
      workflows: [
        { package: 'refunds', workflow: 'refund', ...one({ costUsd: '0.33', calls: 3, tokensIn: 310, tokensOut: 30 }) },
        { package: 'refunds', workflow: 'reminder', ...one({ costUsd: '0.000001' }) },
      ],
      models: [
        { connection: 'claude', model: 'model-a', ...one({ costUsd: '0.300001', calls: 3, runs: 2, tokensIn: 310, tokensOut: 30 }) },
        { connection: 'claude', model: 'model-b', ...one({ costUsd: '0.03' }) },
      ],
    })
    expect((await costs({ from: '2027-03-02', to: '2027-03-03', agent: { package: 'refunds', id: 'checker' } })).total).toEqual(one({ costUsd: '0.03' }))
    expect((await costs({ from: '2027-03-02', to: '2027-03-03', agent: { package: 'letters', id: 'checker' } })).total.calls).toBe(0)
  })

  test('a day is one of the area: also the ones with 23 and with 25 hours, and on the other side of the world', async () => {
    const id = await run()
    // 28 March 2027 has 23 hours in Berlin, from 23:00 to 22:00 UTC; 31 October has 25, from 22:00 to 23:00
    await called('finance', id, ['2027-03-27T22:59:59.999Z', '2027-03-27T23:00:00Z', '2027-03-28T21:59:59.999Z', '2027-03-28T22:00:00Z', '2027-10-30T21:59:59Z', '2027-10-30T22:00:00Z', '2027-10-31T22:59:59Z', '2027-10-31T23:00:00Z'].map((at, index) => ({ at, usd: String(2 ** index) })))
    expect((await costs({ from: '2027-03-28', to: '2027-03-28' })).total.costUsd).toBe(String(2 + 4))
    expect((await costs({ from: '2027-10-31', to: '2027-10-31' })).total.costUsd).toBe(String(32 + 64))
    expect((await costs({ from: '2027-03-27', to: '2027-11-01' })).days.map(({ day, costUsd }) => [day, costUsd])).toEqual([['2027-03-27', '1'], ['2027-03-28', '6'], ['2027-03-29', '8'], ['2027-10-30', '16'], ['2027-10-31', '96'], ['2027-11-01', '128']])
    expect((await costs({ from: '2027-03-29', to: '2027-03-29', timeZone: 'Pacific/Auckland' })).total.costUsd).toBe(String(4 + 8))
  })

  test('a price that changed at noon counts from noon on, and a call without a price is said and not taken for free', async () => {
    const id = await run()
    await called('finance', id, [
      { at: '2027-04-01T09:59:59Z', usd: '0.10' }, { at: '2027-04-01T10:00:00Z', usd: '0.25' },
      { at: '2027-04-01T11:00:00Z', usd: null }, { at: '2027-04-01T11:30:00Z', usd: '0', model: null, usage: null }, { at: '2027-04-01T11:40:00Z', usd: null, usage: null },
    ])
    const { total, models } = await costs({ from: '2027-04-01', to: '2027-04-01' })
    expect(total).toEqual(one({ costUsd: '0.35', calls: 5, callsWithoutPrice: 1, tokensIn: 300, tokensOut: 30 }))
    expect(models.map(({ model, costUsd, calls }) => [model, costUsd, calls])).toEqual([['model-a', '0.35', 4], [null, '0', 1]])
  })

  test('of a day without a call is nothing, and of another area is not seen', async () => {
    expect(await costs({ from: '2027-05-01', to: '2027-05-02' })).toEqual({ total: one({ calls: 0, runs: 0, tokensIn: 0, tokensOut: 0 }), days: [], agents: [], workflows: [], models: [] })
    expect((await costs({ from: '2027-03-02', to: '2027-03-03' }, 'sales')).total.calls).toBe(0)
  })
})

describe('the actions', () => {
  const NOON = new Date('2027-06-01T12:00:00Z')
  const minutes = (count: number) => new Date(NOON.getTime() + count * 60_000)
  let releaseId: string
  let parent: string
  let runId: string
  beforeAll(async () => {
    releaseId = await addTestRelease(t.store, 'finance', 'actions')
    parent = await addTestRun(t.store, 'finance', { releaseId, workflow: 'month-end' })
    runId = await addTestRun(t.store, 'finance', { releaseId })
  })

  interface Made { claimed: number; sent?: number; ended?: { at: number; state: 'done' | 'failed' | 'unknown' }; by?: Actor; action?: string; accounts?: Record<string, string>; run?: string }
  async function attempt({ claimed, sent, ended, by = { kind: 'agent', id: 'booker' }, action = 'book-refund', accounts = { bank: 'bank-of-finance' }, run = runId }: Made): Promise<string> {
    const id = Bun.randomUUIDv7()
    await t.store.inArea('finance', async (tx) => {
      const row = await store.addAttempt(tx, { id, runId: run, caseId: 'c', releaseDigest: 'x', requestKey: id, action, key: id, keyFields: [], input: { inline: {} }, inputDigest: 'x', keyIsSent: true, note: { by, forPerson: null, accounts } as never, at: minutes(claimed) })
      if (!row) throw new Error('not added')
      if (sent === undefined) return
      await store.markAttemptSent(tx, id, { at: minutes(sent), answerBy: minutes(sent + 1), lateMs: 0 })
      if (ended) await store.endAttempt(tx, { id, runId: run }, { state: ended.state, settledBy: ended.state === 'unknown' ? null : 'answer', at: minutes(ended.at), lookAt: null, ...(ended.state === 'done' ? {} : { problem: { code: 'timeout', message: 'It did not answer.' } }) })
    })
    return id
  }
  const at = (covers: store.StopRow['covers'], target = '', setAt = NOON) => t.store.inArea('finance', (tx) => store.countActionsAtStop(tx, { covers, target, setAt }))

  test('that were at a system when a stop came are counted with how they ended, and no others', async () => {
    await attempt({ claimed: -3, sent: -3 })
    await attempt({ claimed: -2, sent: -2, ended: { at: 1, state: 'done' } })
    await attempt({ claimed: -2, sent: -2, ended: { at: 1, state: 'failed' } })
    await attempt({ claimed: -2, sent: -2, ended: { at: 2, state: 'unknown' } })
    // over before, not sent before, begun after it, and older than any action can be
    await attempt({ claimed: -5, sent: -5, ended: { at: -1, state: 'done' } })
    await attempt({ claimed: -5, sent: -5, ended: { at: -1, state: 'unknown' } })
    await attempt({ claimed: -1, sent: 1 })
    await attempt({ claimed: -1 })
    await attempt({ claimed: 1, sent: 1 })
    await attempt({ claimed: -1441, sent: -1441 })
    const all = { running: 1, done: 1, failed: 1, unknown: 1 }
    for (const [covers, target] of [['area'], ['runtime'], ['agent', 'booker'], ['tool', 'book-refund'], ['connection', 'bank'], ['connection', 'bank-of-finance'], ['workflow', 'refund'], ['release', releaseId], ['run', runId]] as const) expect([covers, target, await at(covers, target)]).toEqual([covers, target, all])
    const none = { running: 0, done: 0, failed: 0, unknown: 0 }
    for (const [covers, target] of [['agent', 'reader'], ['tool', 'send-letter'], ['connection', 'erp'], ['workflow', 'letters'], ['release', 'other'], ['run', parent]] as const) expect([covers, target, await at(covers, target)]).toEqual([covers, target, none])
    expect(await at('model', 'model-a')).toBeNull()
  })

  test('of a helper count for the agent that asked it, and those of a started workflow for the runs around it', async () => {
    const later = minutes(3 * 24 * 60)
    const begins = 3 * 24 * 60 - 1
    await t.store.inArea('finance', async (tx) => {
      const { caseId } = await store.takeCase(tx, { package: 'refunds', workflow: 'letters', key: 'inner', caseId: Bun.randomUUIDv7(), runId: 'inner', until: later, at: NOON })
      await store.addRun(tx, { id: 'inner', caseId, releaseId, package: 'refunds', workflow: 'letters', state: 'running', startedBy: { kind: 'person', id: 'p' }, input: { inline: {} }, at: NOON, parentRunId: parent })
    })
    await attempt({ claimed: begins, sent: begins, run: 'inner', by: { kind: 'agent', id: 'writer', calledBy: 'lead' } })
    await attempt({ claimed: begins, sent: begins, run: 'inner', by: { kind: 'workflow', id: 'lead' } })
    const running = async (covers: store.StopRow['covers'], target: string) => (await at(covers, target, later))!.running
    expect([await running('agent', 'writer'), await running('agent', 'lead'), await running('run', parent), await running('workflow', 'month-end'), await running('workflow', 'letters'), await running('workflow', 'refund')]).toEqual([1, 1, 2, 2, 2, 0])
  })

  test('of an agent are listed with the newest first, and those without a known end are counted', async () => {
    const [older, newer] = [await attempt({ claimed: 100, sent: 100, ended: { at: 101, state: 'unknown' }, by: { kind: 'agent', id: 'lister' } }), await attempt({ claimed: 200, by: { kind: 'agent', id: 'lister' }, action: 'send-letter' })]
    await attempt({ claimed: 150, by: { kind: 'workflow', id: 'lister' } })
    const list = (since: Date, limit?: number, name = 'refunds') => t.store.inArea('finance', (tx) => store.listAgentActions(tx, { package: name, id: 'lister' }, { since, limit }))
    expect(await list(NOON)).toEqual([
      { attemptId: newer, runId, workflow: 'refund', action: 'send-letter', state: 'claimed', at: minutes(200), endedAt: null, problem: null },
      { attemptId: older, runId, workflow: 'refund', action: 'book-refund', state: 'unknown', at: minutes(100), endedAt: null, problem: 'timeout' },
    ])
    expect((await list(NOON, 1)).map(({ attemptId }) => attemptId)).toEqual([newer])
    expect((await list(minutes(150))).map(({ attemptId }) => attemptId)).toEqual([newer])
    expect(await list(NOON, 50, 'letters')).toEqual([])
    expect((await t.store.inArea('finance', store.countUnknownOfAgents)).find(({ agent }) => agent === 'lister')).toEqual({ package: 'refunds', agent: 'lister', unknown: 1 })
  })
})

test('what is used of the limits is read for the windows of now alone, reserved and spent together', async () => {
  const runId = await addTestRun(t.store, 'finance', { releaseId: await addTestRelease(t.store, 'finance', 'limits') })
  const at = new Date('2027-07-01T10:00:00Z')
  await t.store.inArea('finance', async (tx) => {
    for (const [window, amount] of [['day:2027-07-01', '40.50'], ['day:2027-06-30', '7'], ['week:2027-06-28', '3']] as const) {
      const attemptId = Bun.randomUUIDv7()
      await store.addAttempt(tx, { id: attemptId, runId, caseId: 'c', releaseDigest: 'x', requestKey: attemptId, action: 'a', key: attemptId, keyFields: [], input: { inline: {} }, inputDigest: 'x', keyIsSent: true, at })
      await store.reserveAmount(tx, { attemptId, counterId: window, limit: `refunds/a/sum-EUR/${window.split(':')[0]}/agent:x`, window, windowEndsAt: null, currency: 'EUR', amount, max: '100', at })
    }
  })
  const used = (windows: string[], area = 'finance') => t.store.inArea(area, (tx) => store.listUsedLimits(tx, windows))
  expect(await used(['day:2027-07-01', 'week:2027-06-28', 'hour:2027'])).toEqual([{ limit: 'refunds/a/sum-EUR/day/agent:x', currency: 'EUR', used: '40.5' }, { limit: 'refunds/a/sum-EUR/week/agent:x', currency: 'EUR', used: '3' }])
  expect(await used([])).toEqual([])
  expect(await used(['day:2027-07-01'], 'sales')).toEqual([])
})
