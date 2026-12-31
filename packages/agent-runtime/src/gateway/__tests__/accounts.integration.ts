/** Who may use which system, and with which account (GTW-7): looked up at each call, before anything leaves. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { ActionRequest, RunScope, StopQuestion } from '../../contracts/index.ts'
import { sweepArea } from '../../ledger/index.ts'
import { deleteIdentity, getConnection, type IdentityKey, putConnection, putIdentity } from '../../store/index.ts'
import { openConnections } from '../../store/testing/index.ts'
import { refundsPackage } from './package.ts'
import { book, codeOf, type GatewayWorld, gatewayWorld, STOP } from './world.ts'

let w: GatewayWorld
let scope: RunScope
beforeAll(async () => {
  w = await gatewayWorld()
  await w.people.give('otto', 'operator')
})
afterAll(() => w.drop())
beforeEach(async () => {
  Object.assign(w, { stop: () => null, package: refundsPackage() })
  w.testAreas.clear()
  Object.assign(w.finance, { next: [], readsFail: null, onWrite: () => {} })
  await w.people.sql`delete from identities`
  await openConnections(w.people.t.store, 'finance', w.package)
  w.people.clock.forward(24 * 3_600_000)
  w.restart()
  scope = await w.newRun()
  for (const list of [w.trace, w.finance.writes, w.finance.reads]) list.length = 0
})

const AGENT = { kind: 'agent', package: 'refunds', id: 'refund-agent' } as const
const give = (who: IdentityKey, connections: Record<string, string>, area = 'finance') => w.people.t.store.inArea(area, (tx) => putIdentity(tx, { ...who, sponsor: 'ada', until: '2027-11-30', connections, by: 'test', at: new Date('2027-01-04T09:00:00Z') }))
const take = (who: IdentityKey) => w.people.t.store.inArea('finance', (tx) => deleteIdentity(tx, who))
const invoice = (change: Partial<ActionRequest> = {}): ActionRequest => ({ scope, requestKey: `read/${Bun.randomUUIDv7()}`, tool: { kind: 'read', id: 'get-invoice' }, input: { invoiceId: 'inv-1' }, agentId: 'refund-agent', forPerson: null, observationIds: [], ...change })
/** The connections of the area that were called, by what was asked of them. */
const called = () => ({ writes: w.finance.writes.map(({ connection }) => connection), reads: w.finance.reads.map(({ connection }) => connection) })

describe('a run of a draft that somebody tries (STU-10)', () => {
  const mark = (forTests: boolean) => w.people.t.store.inArea('finance', (tx) => putConnection(tx, { name: 'ledgerly', kind: 'http', settings: {}, secret: null, forTests, by: 'test', at: new Date('2027-01-04T09:00:00Z') }))
  const REFUSED = { kind: 'refused', code: 'no_access', message: 'The connection "ledgerly" is not marked as one for tests in this area, and a draft that somebody tries reaches no other.' } as const
  beforeEach(async () => void (await w.people.sql`update cases set is_try = true where id = ${scope.caseId}`))
  afterAll(() => mark(false))

  test('reaches no connection that the settings do not mark, and nothing is claimed for it', async () => {
    await mark(false)
    expect([await w.gateway.act(book(scope)), await w.gateway.act(invoice())]).toMatchObject([REFUSED, REFUSED])
    expect([called(), await w.attempts(scope)]).toEqual([{ writes: [], reads: [] }, []])
    // the same agent in a run of a release
    expect(codeOf(await w.gateway.act({ ...book(scope), scope: await w.newRun() }))).toBe('done')
  })

  test('reaches one with the mark, and not any more when it goes before the call leaves', async () => {
    await mark(true)
    expect(codeOf(await w.gateway.act(book(scope)))).toBe('done')
    for (const list of [w.finance.writes, w.finance.reads]) list.length = 0
    const answer = w.policy
    const taken = async (question: Parameters<typeof answer>[0]) => {
      await mark(false)
      return answer(question)
    }
    Object.assign(w, { policy: taken })
    try {
      expect(await w.gateway.act(book(scope))).toMatchObject({ ...REFUSED, kind: 'failed' })
      expect([called().writes, (await w.attempts(scope)).map(({ state }) => state)]).toEqual([[], ['done', 'failed']])
    } finally {
      Object.assign(w, { policy: answer })
    }
  })
})

describe('an agent without the right to a connection', () => {
  test('is refused before any call leaves, for an action and for a read, and the record says so', async () => {
    await take(AGENT)
    const request = book(scope)
    const result = await w.gateway.act(request)
    expect(result).toMatchObject({ kind: 'refused', code: 'no_access', message: 'You may not use the system "ledgerly" in this area.' })
    expect(codeOf(await w.gateway.act(invoice()))).toBe('refused no_access')
    expect([called(), await w.attempts(scope)]).toEqual([{ writes: [], reads: [] }, []])
    expect(w.trace.filter((part) => /^(system|ledger.claim|approvals|policy)/.test(part))).toEqual([])
    expect((await w.events(scope.runId)).filter(({ type }) => type.endsWith('.refused'))).toMatchObject([{ type: 'action.refused', requestKey: request.requestKey, problem: { code: 'no_access' } }, { type: 'action.refused', problem: { code: 'no_access' } }])
  })

  test('gets nothing from an entry for another connection, area, package or kind, or for another agent', async () => {
    await take(AGENT)
    await give(AGENT, { 'own-access': 'own-access' })
    await give(AGENT, { ledgerly: 'ledgerly' }, 'sales')
    await give({ ...AGENT, package: 'other-refunds' }, { ledgerly: 'ledgerly' })
    await give({ ...AGENT, kind: 'workflow' }, { ledgerly: 'ledgerly' })
    expect(codeOf(await w.gateway.act(book(scope)))).toBe('refused no_access')
    expect(codeOf(await w.gateway.act(invoice()))).toBe('refused no_access')
    // its neighbor may
    expect(codeOf(await w.gateway.act(book(scope, { agentId: 'second-agent' })))).toBe('done')
  })

  test('is one whose right was taken a moment ago, without a restart, and one that got it is let through', async () => {
    expect(codeOf(await w.gateway.act(book(scope)))).toBe('done')
    await take(AGENT)
    expect(codeOf(await w.gateway.act(book(scope)))).toBe('refused no_access')
    await give(AGENT, { ledgerly: 'ledgerly' })
    expect(codeOf(await w.gateway.act(book(scope)))).toBe('done')
  })

  test('is also a workflow whose step calls the system itself', async () => {
    await take({ kind: 'workflow', package: 'refunds', id: 'refund' })
    expect(await w.gateway.act(book(await w.newRun('sam', 'workflow'), { agentId: null }))).toMatchObject({ kind: 'refused', code: 'no_access' })
    expect(w.finance.writes).toEqual([])
  })

  test('loses the action for which people were asked, when the right goes before their yes', async () => {
    const request = book(scope, { amount: '600.00' })
    const waiting = await w.gateway.act(request)
    if (waiting.kind !== 'waiting') throw new Error(JSON.stringify(waiting))
    await take(AGENT)
    expect((await w.people.approvals.decide({ areaId: 'finance', approvalId: waiting.approvalId, person: 'ben', answer: 'yes', reason: null })).kind).toBe('taken')
    expect(codeOf(await w.gateway.act({ ...request, approvalId: waiting.approvalId }))).toBe('refused no_access')
    expect(w.finance.writes).toEqual([])
  })

  test('hears it when the rights cannot be read: nothing leaves', async () => {
    w.broken.add('facts.accounts')
    expect(codeOf(await w.gateway.act(book(scope)))).toBe('refused unavailable')
    w.broken.clear()
    expect(w.finance.writes).toEqual([])
  })
})

describe('in an area for tests', () => {
  const twoSystems = () => {
    w.package.connections!.connections['ledgerly-reports'] = { ...w.package.connections!.connections.ledgerly! }
    w.package.reads['get-refund']!.connection = 'ledgerly-reports'
    w.restart()
  }
  // as the real ones: what the area does not have, nobody reaches
  let all: GatewayWorld['parts']['connectors']
  beforeAll(() => {
    all = w.parts.connectors
    w.parts.connectors = { of: async (area, name) => ((await w.people.t.store.inArea(area, (tx) => getConnection(tx, name))) ? all.of(area, name) : null) }
  })
  afterAll(() => void (w.parts.connectors = all))
  const connect = (name: string, area = 'finance') => w.people.t.store.inArea(area, (tx) => putConnection(tx, { name, kind: 'http', settings: {}, by: 'test', at: new Date('2027-01-04T09:00:00Z') }))
  beforeEach(async () => {
    await w.people.sql`delete from identities`
    await w.people.sql`delete from connections`
  })
  afterAll(async () => {
    await w.people.sql`delete from connections`
  })

  test('an agent and a workflow without an identity use the connections of the area by their names, and nothing that the area does not have', async () => {
    twoSystems()
    await connect('ledgerly')
    await connect('ledgerly-reports', 'sales')
    expect(codeOf(await w.gateway.act(book(scope)))).toBe('refused no_access')
    w.testAreas.add('finance')
    // it is not forbidden, it is not there: the run waits for it (not-connected.integration.ts)
    expect(await w.gateway.act(book(scope))).toMatchObject({ kind: 'refused', code: 'unavailable', isAway: true, message: expect.stringContaining('The connection "ledgerly-reports" is not set up in this area.') })
    expect(called()).toEqual({ writes: [], reads: [] })
    await connect('ledgerly-reports')
    w.finance.next = ['loses_answer', 'books']
    expect(codeOf(await w.gateway.act(book(scope)))).toBe('done')
    expect(codeOf(await w.gateway.act(book(await w.newRun('sam', 'workflow'), { agentId: null })))).toBe('done')
    expect(called().writes).toEqual(['ledgerly', 'ledgerly'])
    expect(new Set(called().reads)).toEqual(new Set(['ledgerly-reports']))
  })

  test('one with an identity has only what it says, also when that is nothing, and its neighbor is not held by it', async () => {
    await connect('ledgerly')
    await connect('ledgerly-of-agent')
    w.testAreas.add('finance')
    await give(AGENT, {})
    expect(codeOf(await w.gateway.act(book(scope)))).toBe('refused no_access')
    await give(AGENT, { ledgerly: 'ledgerly-of-agent' })
    expect(codeOf(await w.gateway.act(book(scope)))).toBe('done')
    expect(codeOf(await w.gateway.act(book(await w.newRun(), { agentId: 'second-agent' })))).toBe('done')
    expect(called().writes).toEqual(['ledgerly-of-agent', 'ledgerly'])
    // the check of its action asks a system that it was not given: that goes through what the area has
    twoSystems()
    await connect('ledgerly-reports')
    w.finance.reads.length = 0
    w.finance.next = ['loses_answer']
    expect(codeOf(await w.gateway.act(book(scope)))).toBe('done')
    expect(new Set(called().reads)).toEqual(new Set(['ledgerly-reports']))
  })

  test('says nothing about any other area', async () => {
    await connect('ledgerly')
    w.testAreas.add('sales')
    expect(codeOf(await w.gateway.act(book(scope)))).toBe('refused no_access')
  })
})

describe('the account', () => {
  test('is the one of the agent, for its action and for the look at what became of it, and its neighbor has another', async () => {
    await give(AGENT, { ledgerly: 'ledgerly-of-agent' })
    w.finance.next = ['loses_answer', 'books']
    expect(codeOf(await w.gateway.act(book(scope)))).toBe('done')
    expect(called()).toEqual({ writes: ['ledgerly-of-agent'], reads: ['ledgerly-of-agent'] })
    expect(codeOf(await w.gateway.act(book(await w.newRun(), { agentId: 'second-agent' })))).toBe('done')
    expect(called().writes).toEqual(['ledgerly-of-agent', 'ledgerly'])
  })

  test('reads with it, and what an agent has seen can be read again by the workflow that acts on it', async () => {
    scope = await w.newRun('sam', 'workflow')
    await give(AGENT, { ledgerly: 'ledgerly-of-agent' })
    w.finance.invoices.set('inv-seen', { invoiceId: 'inv-seen', amount: '20.00' })
    const seen = await w.gateway.act(invoice({ input: { invoiceId: 'inv-seen' } }))
    if (seen.kind !== 'done') throw new Error(JSON.stringify(seen))
    expect(called().reads).toEqual(['ledgerly-of-agent'])
    expect(codeOf(await w.gateway.act(book(scope, { agentId: null, invoiceId: 'inv-seen', observationIds: [seen.receipt] })))).toBe('done')
    expect(called()).toEqual({ writes: ['ledgerly'], reads: ['ledgerly-of-agent', 'ledgerly', 'ledgerly'] })
  })

  test('of the check of an action can be that of another one in the package, and without anybody nothing leaves', async () => {
    w.package.connections!.connections['ledgerly-reports'] = { ...w.package.connections!.connections.ledgerly! }
    w.package.reads['get-refund']!.connection = 'ledgerly-reports'
    w.restart()
    expect(await w.gateway.act(book(scope))).toMatchObject({ kind: 'refused', code: 'no_access', message: 'Nobody of this package may use the system "ledgerly-reports" in this area, and it is needed here.' })
    expect(called()).toEqual({ writes: [], reads: [] })
    await give({ ...AGENT, id: 'reader' }, { 'ledgerly-reports': 'ledgerly-of-reader' })
    w.finance.next = ['loses_answer']
    expect(codeOf(await w.gateway.act(book(scope)))).toBe('done')
    expect(called()).toEqual({ writes: ['ledgerly'], reads: ['ledgerly-of-reader'] })
  })

  test('stays the same for a look later, also when the agent has another one or none by then', async () => {
    await give(AGENT, { ledgerly: 'ledgerly-of-agent' })
    w.finance.next = ['loses_answer']
    w.finance.readsFail = { kind: 'not_known', code: 'timeout', message: 'No answer.' }
    const request = book(scope)
    expect(codeOf(await w.gateway.act(request))).toBe('unknown')
    await take(AGENT)
    w.finance.readsFail = null
    w.finance.reads.length = 0
    // a new process looks after it
    w.people.clock.forward(3_600_000)
    const gateway = w.restart()
    await sweepArea(w.ledger, 'finance', (attempt) => gateway.toolsOf(attempt), { clock: w.parts.clock, signal: new AbortController().signal, answerWithinMs: 60_000 })
    expect(await w.attempts(scope)).toMatchObject([{ state: 'done' }])
    expect(new Set(called().reads)).toEqual(new Set(['ledgerly-of-agent']))
    expect(w.finance.writes).toHaveLength(1)
  })

  test('is the same when an operator takes the action back after the agent was closed', async () => {
    await give(AGENT, { ledgerly: 'ledgerly-of-agent' })
    const booked = await w.gateway.act(book(scope))
    if (booked.kind !== 'done') throw new Error(JSON.stringify(booked))
    await take(AGENT)
    expect((await w.gateway.undo({ areaId: 'finance', attemptId: booked.receipt, person: 'otto' })).kind).toBe('done')
    expect(called().writes).toEqual(['ledgerly-of-agent', 'ledgerly-of-agent'])
  })

  test('can be stopped by its own name, and by the name that the package uses', async () => {
    await give(AGENT, { ledgerly: 'ledgerly-of-agent' })
    for (const name of ['ledgerly-of-agent', 'ledgerly']) {
      w.stop = ({ connection }: StopQuestion) => (connection === name ? { ...STOP, covers: 'connection', id: name } : null)
      expect(codeOf(await w.gateway.act(book(scope)))).toBe('refused stopped')
      expect(codeOf(await w.gateway.act(invoice()))).toBe('refused stopped')
    }
    expect(called()).toEqual({ writes: [], reads: [] })
    // the other agent does not use this account
    w.stop = ({ connection }: StopQuestion) => (connection === 'ledgerly-of-agent' ? { ...STOP, covers: 'connection', id: connection } : null)
    expect(codeOf(await w.gateway.act(book(scope, { agentId: 'second-agent' })))).toBe('done')
  })
})
