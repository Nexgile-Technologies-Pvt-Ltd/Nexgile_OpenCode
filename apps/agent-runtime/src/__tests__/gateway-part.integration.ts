/** The gateway in the program: calls whose process stopped are looked after, and the policies of the release decide. */
import { afterAll, afterEach, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import type { ActionRequest, RunScope } from '@nexgile/agent-runtime/contracts'
import { PostgresLedger } from '@nexgile/agent-runtime/ledger'
import type { TestReleaseOptions } from '@nexgile/agent-runtime/releases/testing'
import type { Store } from '@nexgile/agent-runtime/store'
import { addTestRun, openConnections } from '@nexgile/agent-runtime/store/testing'
import { machineIsAhead } from '@nexgile/agent-runtime/testing'
import type { Program } from '../program.ts'
import { ALL_ON } from './all-parts.ts'
import { installedRelease } from './installed-release.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

// a release is installed for each case of a test
setDefaultTimeout(30_000)

let t: TestInstallation
let running: Program | undefined
beforeAll(async () => {
  t = await createInstallation()
})
afterEach(async () => {
  await running?.stop()
  t.lines.length = 0
})
afterAll(() => t.drop())

const until = async (what: string, look: () => boolean): Promise<void> => {
  const end = performance.now() + 20_000
  while (!look()) {
    if (performance.now() > end) throw new Error(`It did not happen: ${what}`)
    await Bun.sleep(20)
  }
}
async function newRun(store: Store, releaseId?: string): Promise<RunScope> {
  const runId = await addTestRun(store, 'finance', { ...(releaseId === undefined ? {} : { releaseId }) })
  const [run] = (await t.owner`select r.case_id as "caseId", l.digest as "releaseDigest" from runs r join releases l on l.id = r.release_id and l.area_id = r.area_id where r.id = ${runId}`) as Array<Pick<RunScope, 'caseId' | 'releaseDigest'>>
  return { areaId: 'finance', runId, ...run! }
}
/** Without the engine, of which one process can have only one. */
const start = async (): Promise<Program> => (running = await t.start({ parts: ({ actions }) => [actions] }))
/** One that looks after no action: on a busy machine the first look of the other one comes late, and ends what the test has only just written down. */
const startIdle = async (): Promise<Program> => (running = await t.start({ parts: () => [] }))

test('at its start the program ends the claim of a process that stopped, with its event in the record', async () => {
  const { runtime } = await startIdle()
  const scope = await newRun(runtime.store)
  // a process of eleven minutes ago took the key and was gone
  const old = new PostgresLedger({ store: runtime.store, now: () => new Date(Date.now() - 11 * 60_000) })
  // one that cannot be ended, because it says another release than its run, does not hold up the others
  expect((await old.claim({ scope: { ...scope, releaseDigest: 'b'.repeat(64) }, requestKey: 'odd', actionId: 'book-refund', key: ['inv-0'], input: {}, keyIsSent: false, limits: [] })).kind).toBe('claimed')
  const claimed = await old.claim({ scope, requestKey: 'book', actionId: 'book-refund', key: ['inv-1'], input: { invoiceId: 'inv-1' }, keyIsSent: false, limits: [] })
  if (claimed.kind !== 'claimed') throw new Error(claimed.kind)
  await running!.stop()
  t.lines.length = 0

  const again = await start()
  await until('the sweep', () => t.lines.some(({ event }) => event === 'actions_looked_after'))
  expect(t.lines.find(({ event }) => event === 'actions_looked_after')).toMatchObject({ area: 'finance', neverSent: 1, failed: 1 })
  expect((await again.runtime.ledger.get('finance', claimed.attempt.attemptId))!.state).toBe('failed')
  const events = await again.runtime.record.read({ areaId: 'finance', runId: scope.runId, after: 0, limit: 10 })
  expect(events.map(({ event }) => event.type)).toEqual(['action.failed'])
})

test('after a restore, such a claim may have left: it is looked for, and does not count as never sent', async () => {
  const { runtime } = await startIdle()
  const old = new PostgresLedger({ store: runtime.store, now: () => new Date(Date.now() - 11 * 60_000) })
  const claimed = await old.claim({ scope: await newRun(runtime.store), requestKey: 'book', actionId: 'book-refund', key: ['inv-2'], input: { invoiceId: 'inv-2' }, keyIsSent: false, limits: [] })
  if (claimed.kind !== 'claimed') throw new Error(claimed.kind)
  await running!.stop()
  await t.owner`insert into recoveries (area_id, id, why, began_at) values ('finance', 'restore', 'older', now())`
  t.lines.length = 0

  const again = await start()
  await until('the sweep', () => t.lines.some(({ event }) => event === 'actions_looked_after'))
  // nobody can look for this one, because its release is only a row here
  expect((await again.runtime.ledger.get('finance', claimed.attempt.attemptId))!.state).not.toBe('failed')
  await t.owner`delete from recoveries`
})

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE
for (const [words, ahead] of [['ahead of', 10], ['behind', -10]] as const)
  test(`the clock of this machine is ten minutes ${words} the database: what another Runtime sent is left alone until its time is over, and the log says it once`, async () => {
    const right = (before = 0) => new Date(Date.now() - ahead * MINUTE - before)
    const { store } = (await t.start({ parts: () => [] })).runtime
    const scope = await newRun(store)
    const claim = async (requestKey: string, now: () => Date): Promise<string> => {
      const claimed = await new PostgresLedger({ store, now }).claim({ scope, requestKey, actionId: 'book-refund', key: [scope.runId, requestKey], input: { invoiceId: requestKey }, keyIsSent: false, limits: [] })
      if (claimed.kind !== 'claimed') throw new Error(claimed.kind)
      return claimed.attempt.attemptId
    }
    const ledger = new PostgresLedger({ store, now: right })
    const sent = await claim('clock-1', right)
    await ledger.send('finance', sent)
    // its process stopped eleven minutes ago, before it sent anything
    const old = await claim('clock-2', () => right(11 * MINUTE))
    t.lines.length = 0

    const swept = () => until('the sweep', () => t.lines.some(({ event }) => event === 'actions_looked_after'))
    const states = async () => [(await ledger.get('finance', sent))!.state, (await ledger.get('finance', old))!.state]
    running = await t.start({ parts: ({ actions }) => [actions], sharedTime: async () => right() })
    await swept()
    expect(await states()).toEqual(['sent', 'failed'])
    expect(t.lines.filter(({ event }) => String(event).startsWith('clock_')).map(({ event, seconds }) => [event, seconds])).toEqual([['clock_differs_from_database', -ahead * 60]])
  })

test('the clock of this machine is that of the database: nothing is said about it', async () => {
  await start()
  expect(t.lines.filter(({ event }) => String(event).startsWith('clock_'))).toEqual([])
})

test('it is after midnight on this machine and before midnight in the database: a limit for a day counts in the day of the database, for this Runtime as for every other', async () => {
  const midnight = Math.ceil(Date.now() / DAY) * DAY
  machineIsAhead(midnight + 5 * MINUTE - Date.now())
  try {
    const right = () => new Date(Date.now() - 10 * MINUTE)
    const { ledger, store } = (running = await t.start({ parts: ({ actions }) => [actions], sharedTime: async () => right() })).runtime
    const dayOf = async (of: Pick<PostgresLedger, 'used'>) => (await of.used('finance', { counter: 'refunds', per: 'day', timeZone: 'UTC' })).window.key
    expect(await dayOf(ledger)).toBe(await dayOf(new PostgresLedger({ store, now: right })))
    expect(await dayOf(ledger)).not.toBe(await dayOf(new PostgresLedger({ store, now: () => new Date() })))
  } finally {
    machineIsAhead(0)
  }
})

const book = (scope: RunScope): ActionRequest => ({ scope, requestKey: 'book', tool: { kind: 'action', id: 'book-refund' }, input: { invoiceId: 'inv-secret', amount: '10.00' }, agentId: null, forPerson: null, observationIds: [] })

/** The example holds from 2027 on, and one entry of it for a year. */
const HOLDS = Object.fromEntries(['actions/book-refund', 'objects/invoice', 'reads/get-invoice', 'reads/get-refund', 'rules/refund-allowed'].map((entry) => [
  `ontology/${entry}.yaml`,
  (entry === 'rules/refund-allowed' ? ['from: 2027-01-01, until: 2027-12-31', 'from: 2026-01-01, until: null'] : ['from: 2027-01-01', 'from: 2026-01-01']) as [string, string],
]))
const POLICY = 'policies/refund.cedar'
/** What the record says about a refund that a release with these policies was asked for. */
async function booked(release: TestReleaseOptions, more: Partial<ActionRequest> = {}) {
  const { runtime } = running!
  const scope = await newRun(runtime.store, await installedRelease(running!, { ...release, change: { ...HOLDS, ...release.change } }))
  await openConnections(runtime.store, 'finance', (await runtime.releases.load('finance', scope.releaseDigest))!)
  const result = await runtime.gateway.act({ ...book(scope), ...more })
  return { result, events: (await runtime.record.read({ areaId: 'finance', runId: scope.runId, after: 0, limit: 10 })).map(({ event }) => event) }
}

test('the policies of the release decide: without one that allows it a call is refused, and the record says who was refused and why', async () => {
  await start()
  // the example lets its workflow do it: the next that is missing is the connection, and for that the run waits
  expect((await booked({})).result).toMatchObject(ALL_ON ? { kind: 'needs_worker', broken: 'ledgerly' } : { kind: 'refused', code: 'unavailable', isAway: true, message: expect.stringContaining('The connection "ledgerly" is not set up in this area.') })
  for (const [name, release, more, details] of [
    ['one for smaller amounts only', { change: { [POLICY]: ['Action::"book-refund",\n  resource\n)', 'Action::"book-refund",\n  resource\n) when { context.input.amount.lessThan(decimal("10.00")) }'] } }, {}, { principal: 'workflow:refund', decidedBy: [], errors: [] }],
    ['one that forbids', { add: { 'policies/never.cedar': '@id("not-today")\nforbid (principal, action, resource) when { context.area == "finance" };' } }, {}, { principal: 'workflow:refund', decidedBy: ['not-today'], errors: [] }],
    ['a read of an agent', { add: { 'policies/never.cedar': 'forbid (principal is Agent, action, resource) when { context.mode == "as_itself" };' } }, { agentId: 'letter-reader', tool: { kind: 'read', id: 'get-invoice' }, input: { invoiceId: 'inv-secret' } }, { principal: 'agent:letter-reader', decidedBy: ['never/1'], errors: [] }],
// the check of the package cannot see that the end of time is too near
    ['one that cannot be decided', { add: { 'policies/odd.cedar': 'forbid (principal, action, resource) when { context.time.offset(duration("106751991167d")) < context.time };' } }, {}, { principal: 'workflow:refund', decidedBy: [], errors: ['The policy "odd/1" cannot be decided for this call: a number becomes too large.'] }],
  ] as Array<[string, TestReleaseOptions, Partial<ActionRequest>, object]>) {
    const { result, events } = await booked(release, more)
    expect([name, result]).toEqual([name, { kind: 'refused', code: 'not_allowed', message: 'This is not allowed.' }])
    expect([name, events]).toMatchObject([name, [{ type: 'action.asked' }, { type: 'action.refused', problem: { code: 'not_allowed', details } }]])
  }
  expect(JSON.stringify(t.lines)).not.toContain('inv-secret')
})

test('an action of a release whose files are gone is refused', async () => {
  const { runtime } = await start()
  // the row alone, without its archive
  expect(await runtime.gateway.act(book(await newRun(runtime.store)))).toMatchObject({ kind: 'refused', code: 'not_valid' })
})
