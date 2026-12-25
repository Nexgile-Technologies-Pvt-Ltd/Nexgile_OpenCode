/**
 * The made test cases of an action (EVL-4 #1426) against the real gateway with its real ledger and approvals on PostgreSQL. `make-tests` works
 * out from the package alone what the gateway decides; here both have to say the same, for the right package and for wrong ones.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { makeTests } from '@nexgile/agent-spec/make-tests'
import type { Action, AgentPackage, PackageTest } from '@nexgile/agent-spec/schema'
import type { ActionRequest, ActionResult, JsonObject } from '../../contracts/index.ts'
import { runnableOf } from '../../evals/agent-alone.ts'
import { packageWith } from '../../interpreter/__tests__/made-up.ts'
import { InboxClockwork } from '../../people/index.ts'
import { openConnections } from '../../store/testing/index.ts'
import { gatewayWorld, type GatewayWorld } from './world.ts'

const HOUR = 3_600_000
const pkg = packageWith()
let w: GatewayWorld
let tests: PackageTest[]
beforeAll(async () => {
  w = await gatewayWorld()
  tests = (await makeTests(pkg, { only: ['action:book-refund'] }))[0]!.tests
}, 60_000)
afterAll(() => w.drop())

/** What the ledger holds is one day's money of one workflow, so each case begins with an empty one. */
async function run(of: AgentPackage, one: PackageTest): Promise<{ state: 'done' | 'failed' | 'waiting'; times: number; result: ActionResult }> {
  const { pkg: runnable, workflow } = runnableOf(of, one)
  w.package = runnable
  await openConnections(w.people.t.store, 'finance', runnable)
  w.restart()
  w.people.clock.at = Date.parse(one.at!)
  w.finance.refunds.clear()
  await w.people.sql`truncate action_attempts, limit_counters cascade`
  const scope = await w.newRun()
  await w.people.sql`update runs set workflow = ${workflow} where id = ${scope.runId}`
  const request: ActionRequest = { scope, requestKey: 'action', tool: { kind: 'action', id: one.action! }, input: one.input as JsonObject, agentId: null, forPerson: null, observationIds: [] }
  let result = await w.gateway.act(request)
  if (result.kind === 'waiting' && one.answers) {
    const { approvalId } = result
    const { answer, by, reason } = one.answers[0]!
    if (answer === 'none') {
      const clockwork = new InboxClockwork({ ...w.people.deps, clock: { now: w.people.clock.now, waitUntil: async () => {} } }, { mail: null })
      for (let day = 0; day < 5; day++) {
        w.people.clock.forward(24 * HOUR)
        await clockwork.round()
      }
    } else {
      expect(by).toBe('role:finance-lead')
      await w.people.approvals.decide({ areaId: 'finance', approvalId, person: 'ada', answer: answer as 'yes' | 'no', reason: reason ?? null })
    }
    result = await w.gateway.act({ ...request, approvalId })
  }
  const times = (await w.attempts(scope)).filter(({ state }) => state === 'done').length
  expect(w.finance.refunds.size).toBe(times)
  return { state: result.kind === 'done' || result.kind === 'waiting' ? result.kind : 'failed', times, result }
}
const expected = ({ expect: { state, actions } }: PackageTest) => ({ state, times: actions![0]!.times })

test('the gateway decides each made case as the case expects', async () => {
  expect(tests.length).toBeGreaterThanOrEqual(20)
  for (const one of tests) {
    const { result, ...is } = await run(pkg, one)
    expect([one.title, is, result]).toEqual([one.title, expected(one), result] as never)
  }
}, 60_000)

describe('a planted mistake is found by the cases that were made before it', () => {
  const plant = (change: (action: Action) => void): AgentPackage => {
    const action = structuredClone(pkg.actions['book-refund']!)
    change(action)
    return { ...pkg, actions: { ...pkg.actions, 'book-refund': action } }
  }
  const failing = async (wrong: AgentPackage): Promise<unknown[]> => {
    const found: unknown[] = []
    for (const one of tests) {
      const { state, times } = await run(wrong, one)
      if (state !== one.expect.state || times !== one.expect.actions![0]!.times) found.push(one.input.amount)
    }
    return found
  }
  const MISTAKES: Record<string, [change: (action: Action) => void, found: string]> = {
    'a person is asked at 500 and not above it': [(action) => (action.approval = { ...action.approval, when: 'decimal(${input.amount}) >= 500' } as Action['approval']), '500.00'],
    'a person is asked one cent later': [(action) => (action.approval = { ...action.approval, when: 'decimal(${input.amount}) > 500.01' } as Action['approval']), '500.01'],
    'nobody is asked': [(action) => (action.approval = { when: 'never', reason: 'A mistake.' }), '500.01'],
    'the limit is one cent higher': [(action) => (action.limit = { ...action.limit, max: '5000.01' } as Action['limit']), '5000.01'],
    'a refund of nothing is possible': [(action) => (action.input.properties.amount = { type: 'string', format: 'decimal', currency: 'EUR' }), '0.00'],
    'the action holds one day later': [(action) => (action.valid = { from: '2027-01-02', until: null }), '2750.00'],
  }
  for (const [name, [change, amount]] of Object.entries(MISTAKES)) {
    test(name, async () => expect(await failing(plant(change))).toContain(amount), 60_000)
  }
})
