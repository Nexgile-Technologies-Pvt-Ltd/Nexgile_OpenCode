/** What is different now of the data behind an approval (KDL-4): asked for whoever decides, before they do. */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { NO_PERSON_ACCESS } from '../../connectors/failure.ts'
import type { ActionRequest, Json, RunScope, StopQuestion } from '../../contracts/index.ts'
import { refundsPackage } from './package.ts'
import { book, codeOf, type GatewayWorld, gatewayWorld, STOP } from './world.ts'

let w: GatewayWorld
let scope: RunScope
let invoice: { [name: string]: Json }
let request: ActionRequest
let approvalId: string
let receipt: string
let count = 0
beforeAll(async () => {
  w = await gatewayWorld()
})
afterAll(() => w.drop())
/** An invoice was read, and 600 euros of it wait for a person. */
beforeEach(async () => {
  Object.assign(w, { stop: () => null, package: refundsPackage() })
  Object.assign(w.finance, { next: [], readsFail: null })
  w.broken.clear()
  w.restart()
  scope = await w.newRun()
  const invoiceId = `inv-again-${++count}`
  w.finance.invoices.set(invoiceId, { invoiceId, amount: '900.00', iban: 'DE89370400440532013000' })
  invoice = w.finance.invoices.get(invoiceId) as typeof invoice
  const seen = await w.gateway.act({ scope, requestKey: `read/${invoiceId}`, tool: { kind: 'read', id: 'get-invoice' }, input: { invoiceId }, agentId: 'refund-agent', forPerson: null, observationIds: [] })
  if (seen.kind !== 'done') throw new Error(JSON.stringify(seen))
  receipt = seen.receipt
  request = { ...book(scope, { invoiceId, amount: '600.00' }), observationIds: [receipt] }
  const waiting = await w.gateway.act(request)
  if (waiting.kind !== 'waiting') throw new Error(JSON.stringify(waiting))
  approvalId = waiting.approvalId
  w.finance.reads.length = w.finance.writes.length = 0
})
const look = (id = approvalId, signal?: AbortSignal) => w.gateway.lookAgain({ areaId: 'finance', approvalId: id }, signal)

test('nothing has changed: one question to the system, and nothing is written, neither there nor in the record', async () => {
  const before = await w.events(scope.runId)
  // an account number is in the answer, and a read of the run writes down that it was hidden
  expect(before.filter(({ type }) => type === 'content.checked')).toHaveLength(1)
  expect(await look()).toEqual({ kind: 'same' })
  expect([w.finance.reads.length, w.finance.writes.length]).toEqual([1, 0])
  expect(await w.events(scope.runId)).toEqual(before)
})

test('something has: it says which record, which field, what it was and what it is', async () => {
  invoice.amount = '700.00'
  expect(await look()).toEqual({ kind: 'changed', changes: [{ observationId: receipt, record: String(invoice.invoiceId), field: 'amount', isGone: false, before: '900.00', now: '700.00' }] })
  // the same that the action hears after a yes
  await w.people.approvals.decide({ areaId: 'finance', approvalId, person: 'ben', answer: 'yes', reason: null })
  expect(await w.gateway.act({ ...request, approvalId })).toMatchObject({ kind: 'refused', code: 'data_changed', changed: [receipt] })
  // and changed back it is the same
  invoice.amount = '900.00'
  expect(await look()).toEqual({ kind: 'same' })
})

test('what was deleted is gone, and what the package does not count is not told', async () => {
  w.package.actions['book-refund']!.depends_on = ['invoiceId']
  w.restart()
  invoice.amount = '700.00'
  expect(await look()).toEqual({ kind: 'same' })
  w.finance.invoices.delete(String(invoice.invoiceId))
  expect(await look()).toMatchObject({ kind: 'changed', changes: [{ observationId: receipt, isGone: true }] })
})

test('nobody can look: a stop of the area, of the action, of the read or of its system, a system that is away, and a check that does not answer', async () => {
  const stopped = { kind: 'refused', code: 'stopped', message: expect.any(String) } as const
  const stops: Array<(question: StopQuestion) => boolean> = [() => true, ({ toolId }) => toolId === 'book-refund', ({ toolId }) => toolId === 'get-invoice', ({ toolId, connection }) => toolId === 'get-invoice' && connection === 'ledgerly', ({ runId }) => runId === scope.runId]
  for (const holds of stops) {
    w.stop = (question) => (holds(question) ? STOP : null)
    expect(await look()).toEqual(stopped)
  }
  expect(w.finance.reads).toEqual([])
  w.stop = () => null
  w.finance.readsFail = { kind: 'not_known', code: 'timeout', message: 'No answer.' }
  expect(await look()).toEqual({ kind: 'refused', code: 'unavailable', message: expect.any(String) })
  w.finance.readsFail = { kind: 'refused', code: NO_PERSON_ACCESS, message: 'Sign in again.' }
  expect(await look()).toEqual({ kind: 'refused', code: 'no_access', message: 'It was read with the account of a person, and they have to connect their account of "ledgerly" again.' })
  w.finance.readsFail = null
  w.broken.add('stops')
  expect(await look()).toEqual({ kind: 'refused', code: 'unavailable', message: expect.any(String) })
  w.broken.clear()
  expect(await look()).toEqual({ kind: 'same' })
})

test('an approval that is not there, and one of another area, have no answer', async () => {
  expect(await look('nothing')).toBeNull()
  expect(await w.gateway.lookAgain({ areaId: 'sales', approvalId })).toBeNull()
  expect(w.finance.reads).toEqual([])
})

test('whoever leaves ends the question', async () => {
  await expect(look(approvalId, AbortSignal.abort(new Error('left'))).then(() => 'answered', (err: Error) => err.message)).resolves.toBe('left')
})

test('an action does not go on over a stop of the read behind it: nothing is asked there, and nothing is written', async () => {
  await w.people.approvals.decide({ areaId: 'finance', approvalId, person: 'ben', answer: 'yes', reason: null })
  w.stop = ({ toolId }) => (toolId === 'get-invoice' ? STOP : null)
  expect(codeOf(await w.gateway.act({ ...request, approvalId }))).toBe('refused stopped')
  expect([w.finance.reads.length, w.finance.writes.length]).toEqual([0, 0])
  // the yes still counts when the stop is over
  w.stop = () => null
  expect((await w.gateway.act({ ...request, approvalId })).kind).toBe('done')
})
