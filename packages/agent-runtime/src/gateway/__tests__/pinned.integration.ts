/**
 * What a system says is pinned in a try (FLW-10): the gateway gives that answer and does not call the system, and every other check stays what it
 * is. No run but that of a try has pins. How they come into a try stands in `apps/agent-runtime/src/__tests__/tries.integration.ts`.
 */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import type { ActionRequest, Json, RunScope } from '../../contracts/index.ts'
import { DEFAULT_CONTENT_POLICY } from '../../content-checks/index.ts'
import { TESTERS } from '../../people/index.ts'
import { putConnection, putPerson } from '../../store/index.ts'
import { refundsPackage } from './package.ts'
import { book, codeOf, type GatewayWorld, gatewayWorld, STOP } from './world.ts'

let w: GatewayWorld
let scope: RunScope
beforeAll(async () => {
  w = await gatewayWorld()
  await w.people.t.store.asAdministrator((tx) => putPerson(tx, { id: TESTERS[0], issuer: 'nexgile', subject: TESTERS[0], email: null, name: 'Tester 1', at: new Date('2027-01-04T09:00:00Z') }), 'test.tester')
  await w.people.t.store.inArea('finance', (tx) => putConnection(tx, { name: 'ledgerly', kind: 'http', settings: {}, secret: null, forTests: true, by: 'test', at: new Date('2027-01-04T09:00:00Z') }))
})
afterAll(() => w.drop())
const mayAll = (): GatewayWorld['policy'] => () => ({ allowed: true, decidedBy: [{ id: 'refunds-may', file: 'refund.cedar' }], errors: [] })
beforeEach(async () => {
  Object.assign(w, { stop: () => null, policy: mayAll(), package: refundsPackage(), content: DEFAULT_CONTENT_POLICY })
  w.restart()
  scope = await w.newRun()
  await w.people.sql`update cases set is_try = true where id = ${scope.caseId}`
  w.finance.reads.length = w.finance.writes.length = 0
})

let count = 0
const PINNED = { invoiceId: 'inv-9', amount: '77.00' }
const invoice = (pinned: Record<string, Json> = { 'get-invoice': PINNED }, more: Partial<ActionRequest> = {}): ActionRequest => ({ scope, requestKey: `read/${++count}`, tool: { kind: 'read', id: 'get-invoice' }, input: { invoiceId: 'inv-9' }, agentId: 'refund-agent', forPerson: null, observationIds: [], pinned, ...more })

test('the answer stands there without a call, whatever is asked with it, and the record has the question and the answer', async () => {
  const [one, other] = [await w.gateway.act(invoice()), await w.gateway.act(invoice(undefined, { input: { invoiceId: 'another' } }))]
  expect([one, other]).toEqual([one, other].map(() => ({ kind: 'done', output: PINNED, receipt: expect.any(String) })))
  expect(w.finance.reads).toEqual([])
  expect((await w.events(scope.runId)).map((event) => [event.type, 'output' in event ? event.output : null])).toEqual([['action.asked', null], ['action.done', PINNED], ['action.asked', null], ['action.done', PINNED]])
  // another read of the same system is asked
  w.finance.invoices.set('inv-1', { invoiceId: 'inv-1', amount: '40.00' })
  expect(await w.gateway.act(invoice({ 'get-refund': { status: 'booked' } }, { input: { invoiceId: 'inv-1' } }))).toMatchObject({ kind: 'done', output: { amount: '40.00' } })
  expect(w.finance.reads).toHaveLength(1)
})

test('an action that rests on it goes its whole way: the pinned answer never changes, and the check of what was done asks the system itself', async () => {
  w.finance.invoices.set('inv-9', { invoiceId: 'inv-9', amount: '900.00' })
  const seen = await w.gateway.act(invoice())
  if (seen.kind !== 'done') throw new Error(JSON.stringify(seen))
  const request = book(scope, { invoiceId: 'inv-9', amount: '600.00', observationIds: [seen.receipt], pinned: { 'get-invoice': PINNED, 'get-refund': { status: 'booked' } } })
  // its approval is asked all the same
  const waiting = await w.gateway.act(request)
  if (waiting.kind !== 'waiting') throw new Error(JSON.stringify(waiting))
  expect((await w.people.approvals.decide({ areaId: 'finance', approvalId: waiting.approvalId, person: TESTERS[0], answer: 'yes', reason: null })).kind).toBe('taken')
  // without the pin the system says something else than what was read
  expect(codeOf(await w.gateway.act({ ...request, pinned: {}, approvalId: waiting.approvalId }))).toBe('refused data_changed')
  w.finance.next.push('says_yes')
  expect(await w.gateway.act({ ...request, approvalId: waiting.approvalId })).toMatchObject({ kind: 'unknown' })
  expect([w.finance.writes.length, w.finance.reads.some(({ operation }) => String(operation.path).startsWith('/refunds'))]).toEqual([1, true])
})

test.each<[string, string, () => ActionRequest]>([
  ['a stop', 'refused stopped', () => (Object.assign(w, { stop: () => STOP }), invoice())],
  ['no policy', 'refused not_allowed', () => (Object.assign(w, { policy: () => ({ allowed: false, decidedBy: [], errors: [] }) }), invoice())],
  ['a read that the agent does not name', 'refused not_named', () => invoice(undefined, { agentId: 'second-agent' })],
  ['an input that does not fit', 'refused bad_input', () => invoice(undefined, { input: { number: 1 } })],
  ['a check of the content that refuses the answer', 'refused content', () => (Object.assign(w, { content: { ...DEFAULT_CONTENT_POLICY, places: { ...DEFAULT_CONTENT_POLICY.places, from_outside: { ...DEFAULT_CONTENT_POLICY.places.from_outside, iban: 'refuse' } } } }), w.restart(), invoice({ 'get-invoice': { ...PINNED, invoiceId: 'DE89 3704 0044 0532 0130 00' } }))],
  ['an answer in another shape', 'failed wrong_shape', () => invoice({ 'get-invoice': { invoiceId: 7 } })],
])('a pin opens nothing: %s holds as it does without one', async (_, code, request) => {
  expect(codeOf(await w.gateway.act(request()))).toBe(code)
  expect(w.finance.reads).toEqual([])
})

test('in a run that is no try, whoever brings a pinned answer is refused, for a read and for an action', async () => {
  const real = await w.newRun()
  const pinned = { 'get-invoice': PINNED }
  for (const request of [invoice(pinned, { scope: real }), invoice({}, { scope: real }), book(real, { pinned })]) expect(await w.gateway.act(request)).toMatchObject({ kind: 'refused', code: 'not_valid', message: 'Only a try of a draft has pinned answers.' })
  expect([w.finance.reads, w.finance.writes, await w.attempts(real)]).toEqual([[], [], []])
})
