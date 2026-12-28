/** An administrator has opened only some of what a system offers (`allow` of a connection, CNX-11): the rest is refused, and nobody is asked to approve it. */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import type { ActionRequest, JsonObject, RunScope } from '../../contracts/index.ts'
import type { GatewayParts } from '../parts.ts'
import { refundsPackage } from './package.ts'
import { book, codeOf, type GatewayWorld, gatewayWorld } from './world.ts'

let w: GatewayWorld
let scope: RunScope
/** What is closed, by the path in the package. Anything after so many questions: an administrator does it in between. */
let closed: string[] = []
let closesAfter = Infinity
const CLOSED = 'An administrator of the area has not allowed this.'
beforeAll(async () => {
  w = await gatewayWorld()
  const real: GatewayParts['connectors'] = w.parts.connectors
  w.parts.connectors = {
    async of(areaId, name) {
      const connector = await real.of(areaId, name)
      return connector && Object.assign(Object.create(connector) as typeof connector, { notAllowed: ({ path }: JsonObject) => (closesAfter-- <= 0 || closed.some((one) => String(path).startsWith(one)) ? CLOSED : null) })
    },
  }
})
afterAll(() => w.drop())
beforeEach(async () => {
  closed = []
  closesAfter = Infinity
  w.package = refundsPackage()
  w.restart()
  scope = await w.newRun()
  w.finance.reads.length = w.finance.writes.length = 0
})

const read = (invoiceId: string): ActionRequest => ({ scope, requestKey: `read/${invoiceId}`, tool: { kind: 'read', id: 'get-invoice' }, input: { invoiceId }, agentId: 'refund-agent', forPerson: null, observationIds: [] })
const approvals = async () => Number((await w.people.sql`select count(*) as count from approvals where run_id = ${scope.runId}`)[0].count)
const refusals = async (key: string) => (await w.events(scope.runId)).filter((event) => 'requestKey' in event && event.requestKey === key && event.type === 'action.refused')

test('a read is refused for good, stands in the record, and nothing is sent', async () => {
  w.finance.invoices.set('no-1', { invoiceId: 'no-1', amount: '10.00' })
  closed = ['/']
  expect(await w.gateway.act(read('no-1'))).toMatchObject({ kind: 'refused', code: 'no_access', message: CLOSED })
  expect(await refusals('read/no-1')).toHaveLength(1)
  expect(w.finance.reads).toHaveLength(0)
  closed = []
  expect(codeOf(await w.gateway.act({ ...read('no-1'), requestKey: 'read/again' }))).toBe('done')
})

test('an action is refused before a person is asked, and so is one whose check is closed', async () => {
  const large = book(scope, { amount: '600.00' })
  const operations = w.package.actions['book-refund'] ? [(w.package.actions['book-refund'].call as JsonObject).path, (w.package.reads['get-refund']!.call as JsonObject).path] : []
  expect(operations).toHaveLength(2)
  for (const path of operations) {
    closed = [String(path)]
    const request = { ...large, requestKey: `${large.requestKey}/${String(path)}` }
    expect([path, await w.gateway.act(request)]).toEqual([path, expect.objectContaining({ kind: 'refused', code: 'no_access', message: CLOSED })])
  }
  expect([await approvals(), await w.attempts(scope), w.finance.writes.length]).toEqual([0, [], 0])
  closed = []
  expect(codeOf(await w.gateway.act(large))).toBe('waiting')
})

test('closed after a person has agreed: it is not sent', async () => {
  const request = book(scope, { amount: '600.00' })
  const waiting = await w.gateway.act(request)
  if (waiting.kind !== 'waiting') throw new Error(codeOf(waiting))
  expect((await w.people.approvals.decide({ areaId: 'finance', approvalId: waiting.approvalId, person: 'ben', answer: 'yes', reason: null })).kind).toBe('taken')
  closed = ['/']
  expect(await w.gateway.act({ ...request, approvalId: waiting.approvalId })).toMatchObject({ kind: 'refused', code: 'no_access' })
  expect(w.finance.writes).toHaveLength(0)
})

test('closed between the check of the rules and the call: the call itself looks once more', async () => {
  // both operations of the action were open a moment ago
  closesAfter = 2
  expect(codeOf(await w.gateway.act(book(scope, { amount: '10.00' })))).not.toBe('done')
  expect(w.finance.writes).toHaveLength(0)
})
