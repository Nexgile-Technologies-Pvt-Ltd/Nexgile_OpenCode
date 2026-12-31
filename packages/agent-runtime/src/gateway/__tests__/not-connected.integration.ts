/** The settings of the area lack a connection, or have it as another kind: the run waits, nobody is asked in vain, and nothing is written twice (#1669). */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { ActionRequest, RunScope } from '../../contracts/index.ts'
import { putConnection, putIdentity } from '../../store/index.ts'
import { openConnections } from '../../store/testing/index.ts'
import type { GatewayParts } from '../parts.ts'
import { refundsPackage } from './package.ts'
import { book, codeOf, type GatewayWorld, gatewayWorld } from './world.ts'

let w: GatewayWorld
let real: GatewayParts['connectors']
let scope: RunScope
/** By the name of a connection: `none`, or the kind that the settings give it. */
const instead = new Map<string, string>()
/** Every connection is gone after so many more questions. */
let goesAfter = Infinity
beforeAll(async () => {
  w = await gatewayWorld()
  real = w.parts.connectors
  w.parts.connectors = {
    async of(areaId, name) {
      const how = goesAfter-- > 0 ? instead.get(name) : 'none'
      const connector = how === 'none' ? null : await real.of(areaId, name)
      return connector && how ? Object.assign(Object.create(connector) as typeof connector, { kind: how }) : connector
    },
  }
})
afterAll(() => w.drop())
beforeEach(async () => {
  instead.clear()
  goesAfter = Infinity
  w.package = refundsPackage()
  w.restart()
  scope = await w.newRun()
  w.finance.reads.length = w.finance.writes.length = 0
})

const read = (invoiceId: string): ActionRequest => ({ scope, requestKey: `read/${invoiceId}`, tool: { kind: 'read', id: 'get-invoice' }, input: { invoiceId }, agentId: 'refund-agent', forPerson: null, observationIds: [] })
const typesOf = async (key: string) => (await w.events(scope.runId)).filter((event) => 'requestKey' in event && event.requestKey === key).map(({ type }) => type)
const approvals = async () => Number((await w.people.sql`select count(*) as count from approvals where run_id = ${scope.runId}`)[0].count)

const WRONG = [
  ['none', 'none', 'The connection "ledgerly" is not set up in this area.'],
  ['another kind', 'sql', 'The connection "ledgerly" is of the kind "sql" here, and the package needs "http".'],
] as const

test.each(WRONG)('%s: a read waits and is done when the settings are right', async (_what, how, says) => {
  w.finance.invoices.set('nc-1', { invoiceId: 'nc-1', amount: '10.00' })
  instead.set('ledgerly', how)
  for (let i = 0; i < 3; i++) expect(await w.gateway.act(read('nc-1'))).toEqual({ kind: 'refused', code: 'unavailable', isAway: true, message: `${says} Nothing was done now. Try it again later.` })
  // the record says it once, however often it was looked for
  expect(await typesOf('read/nc-1')).toEqual(['action.asked', 'action.refused'])
  expect(w.finance.reads).toHaveLength(0)
  instead.clear()
  expect(codeOf(await w.gateway.act(read('nc-1')))).toBe('done')
  expect(await typesOf('read/nc-1')).toEqual(['action.asked', 'action.refused', 'action.done'])
})

test.each(WRONG)('%s: an action waits before a person is asked and before the ledger has it, and is done once', async (_what, how) => {
  const small = book(scope, { amount: '10.00' })
  const large = book(scope, { amount: '600.00' })
  instead.set('ledgerly', how)
  for (let i = 0; i < 3; i++) for (const request of [small, large]) expect(await w.gateway.act(request)).toMatchObject({ kind: 'refused', code: 'unavailable', isAway: true })
  expect([await approvals(), await w.attempts(scope), w.finance.writes.length]).toEqual([0, [], 0])
  instead.clear()
  expect(codeOf(await w.gateway.act(small))).toBe('done')
  expect(codeOf(await w.gateway.act(large))).toBe('waiting')
  expect([await approvals(), w.finance.writes.length]).toEqual([1, 1])
})

test('an action whose check reads through another connection needs that one too: else nobody could say whether it happened', async () => {
  w.package = refundsPackage()
  w.package.connections!.connections['ledgerly-reports'] = { kind: 'http', access: 'itself' }
  w.package.reads['get-refund']!.connection = 'ledgerly-reports'
  await openConnections(w.people.t.store, 'finance', w.package)
  w.restart()
  const request = book(scope, { amount: '10.00' })
  instead.set('ledgerly-reports', 'none')
  expect(await w.gateway.act(request)).toMatchObject({ kind: 'refused', isAway: true, message: expect.stringContaining('The connection "ledgerly-reports" is not set up') })
  expect([await w.attempts(scope), w.finance.writes.length]).toEqual([[], 0])
  instead.clear()
  expect(codeOf(await w.gateway.act(request))).toBe('done')
})

test('the yes of a person holds while the connection is gone', async () => {
  const request = book(scope, { amount: '600.00' })
  const waiting = await w.gateway.act(request)
  if (waiting.kind !== 'waiting') throw new Error(codeOf(waiting))
  expect((await w.people.approvals.decide({ areaId: 'finance', approvalId: waiting.approvalId, person: 'ben', answer: 'yes', reason: null })).kind).toBe('taken')
  const allowed = { ...request, approvalId: waiting.approvalId }
  instead.set('ledgerly', 'none')
  expect(await w.gateway.act(allowed)).toMatchObject({ kind: 'refused', isAway: true })
  instead.clear()
  expect(codeOf(await w.gateway.act(allowed))).toBe('done')
  expect([await approvals(), w.finance.writes.length]).toEqual([1, 1])
})

test('what this request did already is told all the same', async () => {
  const request = book(scope)
  const done = await w.gateway.act(request)
  expect(done.kind).toBe('done')
  instead.set('ledgerly', 'none')
  expect(await w.gateway.act(request)).toEqual(done)
})

test('a no that the settings cannot change is said at once', async () => {
  instead.set('ledgerly', 'none')
  w.policy = () => ({ allowed: false, decidedBy: [], errors: [] })
  expect(codeOf(await w.gateway.act(book(scope)))).toBe('refused not_allowed')
  w.policy = () => ({ allowed: true, decidedBy: [{ id: 'refunds-may', file: 'refund.cedar' }], errors: [] })
  expect(codeOf(await w.gateway.act({ ...book(scope), input: { invoiceId: 'nc-9' } }))).toBe('refused bad_input')
})

test('it goes in the middle: the data behind an action cannot be read again, so the run waits and hears of no change', async () => {
  w.finance.invoices.set('nc-2', { invoiceId: 'nc-2', amount: '100.00' })
  const seen = await w.gateway.act(read('nc-2'))
  if (seen.kind !== 'done') throw new Error(codeOf(seen))
  const request = book(scope, { invoiceId: 'nc-2', observationIds: [seen.receipt] })
  // the action has its connection, and the look at the data has none
  goesAfter = 1
  expect(await w.gateway.act(request)).toMatchObject({ kind: 'refused', code: 'unavailable', isAway: true, message: expect.stringContaining('is not set up in this area') })
  expect([await w.attempts(scope), w.finance.writes.length]).toEqual([[], 0])
  goesAfter = Infinity
  expect(codeOf(await w.gateway.act(request))).toBe('done')
  expect(w.finance.writes).toHaveLength(1)
})

describe('in an area for tests, where nobody gives access first', () => {
  const at = new Date('2027-01-04T09:00:00Z')
  const connect = () => w.people.t.store.inArea('finance', (tx) => putConnection(tx, { name: 'ledgerly', kind: 'http', settings: {}, forTests: true, by: 'test', at }))
  /** What an administrator does: the connection is there for the gateway and for whoever looks up what an agent may use. */
  const comes = async (): Promise<void> => (await connect(), void instead.clear())
  const goes = async (): Promise<void> => (await w.people.sql`delete from connections`, void instead.set('ledgerly', 'none'))
  beforeEach(async () => {
    await w.people.sql`delete from identities`
    w.testAreas.add('finance')
    // another day, with its own limits
    w.people.clock.forward(24 * 3_600_000)
    await goes()
  })
  afterAll(async () => {
    await w.people.sql`delete from connections`
    w.testAreas.clear()
    await openConnections(w.people.t.store, 'finance', refundsPackage())
  })

  test('the run of an agent and of a workflow waits for a connection that is not there, and goes on with it', async () => {
    w.finance.invoices.set('nc-4', { invoiceId: 'nc-4', amount: '10.00' })
    const [byAgent, byWorkflow] = [book(scope, { invoiceId: 'nc-4', amount: '4.00' }), book(await w.newRun('sam', 'workflow'), { agentId: null, amount: '5.00' })]
    for (const request of [read('nc-4'), byAgent, byWorkflow]) expect(await w.gateway.act(request)).toMatchObject({ kind: 'refused', code: 'unavailable', isAway: true, message: expect.stringContaining('The connection "ledgerly" is not set up in this area.') })
    expect([await approvals(), await w.attempts(scope), w.finance.writes.length, w.finance.reads.length]).toEqual([0, [], 0, 0])
    await comes()
    for (const request of [read('nc-4'), byAgent, byWorkflow]) expect(codeOf(await w.gateway.act(request))).toBe('done')
    expect(w.finance.writes).toHaveLength(2)
  })

  test('the yes of a person holds while it is gone', async () => {
    await comes()
    const request = book(scope, { amount: '600.00' })
    const waiting = await w.gateway.act(request)
    if (waiting.kind !== 'waiting') throw new Error(codeOf(waiting))
    await w.people.approvals.decide({ areaId: 'finance', approvalId: waiting.approvalId, person: 'ben', answer: 'yes', reason: null })
    const allowed = { ...request, approvalId: waiting.approvalId }
    await goes()
    expect(await w.gateway.act(allowed)).toMatchObject({ kind: 'refused', code: 'unavailable', isAway: true })
    await comes()
    expect(codeOf(await w.gateway.act(allowed))).toBe('done')
    expect([await approvals(), w.finance.writes.length]).toEqual([1, 1])
  })

  test('a try does not wait, and one with an identity has nothing beside it', async () => {
    const tried = await w.newRun()
    await w.people.sql`update cases set is_try = true where id = ${tried.caseId}`
    expect(await w.gateway.act(book(tried))).toMatchObject({ kind: 'refused', code: 'no_access' })
    await w.people.t.store.inArea('finance', (tx) => putIdentity(tx, { kind: 'agent', package: 'refunds', id: 'refund-agent', sponsor: 'ada', until: '2027-11-30', connections: {}, by: 'test', at }))
    expect(await w.gateway.act(book(scope))).toMatchObject({ kind: 'refused', code: 'no_access', message: 'You may not use the system "ledgerly" in this area.' })
    await comes()
    expect(codeOf(await w.gateway.act(book(scope)))).toBe('refused no_access')
  })
})

test('in a test nobody waits: the call fails at once, and says why', async () => {
  instead.set('ledgerly', 'none')
  w.parts.isTest = true
  w.restart()
  try {
    expect(await w.gateway.act(read('nc-3'))).toMatchObject({ kind: 'failed', code: 'no_connection', message: 'The connection "ledgerly" is not set up in this area.' })
    expect(await w.gateway.act(book(scope, { amount: '1.00' }))).toMatchObject({ kind: 'failed', code: 'no_connection' })
  } finally {
    delete w.parts.isTest
  }
})
