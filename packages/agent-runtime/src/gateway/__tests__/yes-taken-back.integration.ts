/** What the gateway does with a yes that whoever gave it takes back (#2215), with the real ledger and approvals on PostgreSQL: nothing is done with it, and people are asked anew. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { ActionRequest, ActionResult, RunScope } from '../../contracts/index.ts'
import { DEFAULT_CONTENT_POLICY } from '../../content-checks/index.ts'
import { InboxClockwork } from '../../people/index.ts'
import { refundsPackage } from './package.ts'
import { book, codeOf, type GatewayWorld, gatewayWorld, STOP } from './world.ts'

const SECONDS = 5_000
let w: GatewayWorld
let scope: RunScope
beforeAll(async () => {
  w = await gatewayWorld()
  await w.people.give('ada', 'finance-lead')
  w.people.deps.takeBackMs = () => SECONDS
})
afterAll(() => w.drop())
beforeEach(async () => {
  Object.assign(w, { stop: () => null, policy: () => ({ allowed: true, decidedBy: [{ id: 'refunds-may', file: 'refund.cedar' }], errors: [] }), package: refundsPackage(), content: DEFAULT_CONTENT_POLICY })
  Object.assign(w.finance, { next: [], readsFail: null, onWrite: () => {} })
  w.people.clock.forward(24 * 3_600_000)
  w.restart()
  scope = await w.newRun()
  w.finance.writes.length = 0
})

const act = (request: ActionRequest): Promise<ActionResult> => w.gateway.act(request)
const waiting = async (request: ActionRequest): Promise<string> => {
  const result = await act(request)
  if (result.kind !== 'waiting') throw new Error(`It should wait: ${JSON.stringify(result)}`)
  return result.approvalId
}
const decide = async (approvalId: string, answer: 'yes' | 'no' = 'yes', person = 'ada'): Promise<void> => {
  expect((await w.people.approvals.decide({ areaId: 'finance', approvalId, person, answer, reason: answer === 'no' ? 'No.' : null, mayTakeBack: true })).kind).toBe('taken')
}
/** The seconds go by, and the program that took the decision does what is due. */
const counts = async (): Promise<void> => {
  w.people.clock.forward(SECONDS)
  const { clock } = w.people
  await new InboxClockwork({ ...w.people.deps, clock: { now: clock.now, waitUntil: () => Promise.reject(new Error('no test waits')) } }, { mail: null }).lookAt('finance')
}
const takeBack = async (approvalId: string, person = 'ada'): Promise<string> => (await w.people.approvals.takeBack({ areaId: 'finance', approvalId, person })).kind
const asked = async (): Promise<ActionRequest & { approvalId: string }> => {
  const request = book(scope, { amount: '600.00' })
  return { ...request, approvalId: await waiting(request) }
}
/** What came of the actions of this run, without what only was asked. */
const attempts = async (request: ActionRequest): Promise<string[]> =>
  ((await w.people.sql`select state from action_attempts where run_id = ${request.scope.runId} order by claimed_at, id`) as Array<{ state: string }>).map(({ state }) => state)

test('a step that comes too early waits on, and after these seconds it is done once', async () => {
  const request = await asked()
  await decide(request.approvalId)
  expect(await act(request)).toEqual({ kind: 'waiting', approvalId: request.approvalId })
  w.people.clock.forward(SECONDS - 1)
  expect(await act(request)).toEqual({ kind: 'waiting', approvalId: request.approvalId })
  expect(w.finance.writes).toHaveLength(0)
  await counts()
  expect([codeOf(await act(request)), codeOf(await act(request)), w.finance.writes.length]).toEqual(['done', 'done', 1])
})

test('taken back in these seconds, the same approval waits for the next one', async () => {
  const request = await asked()
  await decide(request.approvalId)
  expect(await takeBack(request.approvalId)).toBe('taken')
  await counts()
  expect(await act(request)).toEqual({ kind: 'waiting', approvalId: request.approvalId })
  await decide(request.approvalId, 'no', 'ben')
  await counts()
  expect([codeOf(await act(request)), w.finance.writes.length]).toEqual(['refused approval_refused', 0])
})

describe('a yes that was given, and the action has not gone out', () => {
  test('because the work is paused: after it somebody is asked anew, and the yes of then counts', async () => {
    const request = await asked()
    await decide(request.approvalId)
    await counts()
    Object.assign(w, { stop: () => ({ ...STOP, form: 'pause' }) })
    expect((await act(request)).kind).not.toBe('done')
    expect(await takeBack(request.approvalId)).toBe('taken')
    Object.assign(w, { stop: () => null })
    const again = await act(request)
    if (again.kind !== 'waiting') throw new Error(JSON.stringify(again))
    expect([again.approvalId === request.approvalId, w.finance.writes.length]).toEqual([false, 0])
    expect((await w.people.approvals.get('finance', again.approvalId))!.state).toBe('open')
    // the step that was not told of the new one, such as after a crash, hears of the same one
    expect(await act(request)).toEqual(again)
    await decide(again.approvalId, 'yes', 'ben')
    await counts()
    expect([codeOf(await act({ ...request, approvalId: again.approvalId })), w.finance.writes.length]).toEqual(['done', 1])
  })

  test('taken back in the moment in which the action takes it: it does not go out, its claim is given back, and the same step asks anew', async () => {
    const request = await asked()
    await decide(request.approvalId)
    await counts()
    const { approvals } = w.people
    const use = approvals.use.bind(approvals)
    let times = 0
    approvals.use = async (input) => {
      if (times++ === 0) expect(await takeBack(request.approvalId)).toBe('taken')
      return await use(input)
    }
    let again: ActionResult
    try {
      again = await act(request)
    } finally {
      approvals.use = use
    }
    if (again.kind !== 'waiting') throw new Error(JSON.stringify(again))
    expect([again.approvalId === request.approvalId, times, w.finance.writes.length, await attempts(request)]).toEqual([false, 1, 0, ['failed']])
    await decide(again.approvalId)
    await counts()
    expect([codeOf(await act({ ...request, approvalId: again.approvalId })), w.finance.writes.length, await attempts(request)]).toEqual(['done', 1, ['failed', 'done']])
    // once it has gone out, nobody takes the yes back. What was done is taken back as an action of its own
    expect(await takeBack(again.approvalId)).toBe('late')
  })

  test('at the same moment, many times: what is done was never done with a yes that was taken back', async () => {
    const seen = new Set<string>()
    for (let round = 0; round < 25; round++) {
      // each on a day of its own: when most of them are done, the limit of one day is used up
      w.people.clock.forward(24 * 3_600_000)
      scope = await w.newRun()
      const request = await asked()
      await decide(request.approvalId)
      await counts()
      w.finance.writes.length = 0
      const [result, back] = await Promise.all([act(request), takeBack(request.approvalId)])
      const end = `${codeOf(result)} ${back} ${w.finance.writes.length}`
      expect(end).toBeOneOf(['done late 1', 'waiting taken 0'])
      seen.add(end)
    }
    expect(seen.size).toBeGreaterThan(0)
  })
})
