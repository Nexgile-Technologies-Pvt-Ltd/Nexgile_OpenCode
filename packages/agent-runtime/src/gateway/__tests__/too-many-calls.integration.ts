/** A system that takes no more calls for now has looked at nothing: that is no answer about the work, and none about a record. */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import type { ActionRequest, RunScope } from '../../contracts/index.ts'
import { refundsPackage } from './package.ts'
import { book, type GatewayWorld, gatewayWorld } from './world.ts'

const FULL = { kind: 'refused', code: 'too_many_calls', message: 'Ledgerly takes no more calls for now (HTTP 429).' } as const

let w: GatewayWorld
let scope: RunScope
beforeAll(async () => {
  w = await gatewayWorld()
})
afterAll(() => w.drop())
beforeEach(async () => {
  w.package = refundsPackage()
  Object.assign(w.finance, { next: [], readsFail: null })
  w.restart()
  scope = await w.newRun()
  w.finance.reads.length = w.finance.writes.length = 0
})

let count = 0
/** A refund that rests on its invoice, as the agent has read it. */
async function rested(amount = '100.00'): Promise<ActionRequest & { observationIds: [string] }> {
  const invoiceId = `inv-full-${++count}`
  w.finance.invoices.set(invoiceId, { invoiceId, amount: '900.00', status: 'paid' })
  const seen = await w.gateway.act(read(invoiceId))
  if (seen.kind !== 'done') throw new Error(JSON.stringify(seen))
  return { ...book(scope, { invoiceId, amount }), observationIds: [seen.receipt] }
}
const read = (invoiceId: string): ActionRequest => ({ scope, requestKey: `read/${invoiceId}`, tool: { kind: 'read', id: 'get-invoice' }, input: { invoiceId }, agentId: 'refund-agent', forPerson: null, observationIds: [] })
const endsOf = async (request: ActionRequest) => (await w.events(scope.runId)).flatMap((event) => (event.type.startsWith('action.') && event.type !== 'action.asked' && 'requestKey' in event && event.requestKey === request.requestKey ? [event.type] : []))

test('an action is proven not to have happened, and the same request may be made again, also with the yes that a person gave. The record says it once', async () => {
  const small = book(scope)
  w.finance.next = ['is_full', 'is_full']
  expect(await w.gateway.act(small)).toEqual({ ...FULL, kind: 'failed' })
  expect(await w.gateway.act(small)).toEqual({ ...FULL, kind: 'failed' })
  expect(await w.gateway.act(small)).toMatchObject({ kind: 'done' })
  expect(await endsOf(small)).toEqual(['action.failed', 'action.done'])

  const large = await rested('600.00')
  const waiting = await w.gateway.act(large)
  if (waiting.kind !== 'waiting') throw new Error(JSON.stringify(waiting))
  await w.people.approvals.decide({ areaId: 'finance', approvalId: waiting.approvalId, person: 'ben', answer: 'yes', reason: null })
  w.finance.next = ['is_full']
  const approved = { ...large, approvalId: waiting.approvalId }
  expect(await w.gateway.act(approved)).toEqual({ ...FULL, kind: 'failed' })
  expect(await w.gateway.act(approved)).toMatchObject({ kind: 'done' })
  expect(w.finance.writes).toHaveLength(5)
})

test('a day whose calls are used up is the same, and the record says each of the two once', async () => {
  const request = book(scope, { invoiceId: 'inv-day', amount: '20.00' })
  w.finance.next = ['is_full', 'day_is_over', 'day_is_over', 'is_full']
  const codes: unknown[] = []
  for (let time = 0; time < 5; time++) {
    const result = await w.gateway.act(request)
    codes.push('code' in result ? [result.kind, result.code] : result.kind)
  }
  expect(codes).toEqual([['failed', 'too_many_calls'], ['failed', 'day_used_up'], ['failed', 'day_used_up'], ['failed', 'too_many_calls'], 'done'])
  expect(await endsOf(request)).toEqual(['action.failed', 'action.failed', 'action.done'])
})

test.each([FULL, { ...FULL, code: 'day_used_up' }, { ...FULL, code: 'still_at_work', message: 'Run 7 is not over yet.' }])('a read has failed and was not refused: $code', async (full) => {
  w.finance.readsFail = full
  const request = read(`inv-${full.code}`)
  expect(await w.gateway.act(request)).toEqual({ ...full, kind: 'failed' })
  expect(await endsOf(request)).toEqual(['action.failed'])
})

test('a second look that the system does not take says nothing about the record: nobody hears that it is gone', async () => {
  const request = await rested()
  w.finance.readsFail = FULL
  // it passes by itself: whoever asks waits, and asks again
  expect(await w.gateway.act(request)).toEqual({ kind: 'refused', code: 'unavailable', message: `${FULL.message} Nothing was done now. Try it again later.`, isAway: true })
  expect(w.finance.writes).toEqual([])
  w.finance.readsFail = null
  expect(await w.gateway.act(request)).toMatchObject({ kind: 'done' })
})

test('a second look at a system that does not answer is told apart from every other check that fails: only the first can pass by itself', async () => {
  const CHECK_FAILED = { kind: 'refused', code: 'unavailable', message: 'A check could not be made, so nothing was done now. Try it again later.' } as const
  const request = await rested()
  for (const code of ['not_reachable', 'connection_lost', 'no_answer', 'system_away']) {
    w.finance.readsFail = { kind: 'not_known', code, message: 'Ledgerly is not there.' }
    expect(await w.gateway.act(request)).toEqual({ ...CHECK_FAILED, isSilent: true })
    expect(w.people.warnings.at(-1)).toMatchObject({ event: 'gateway_check_failed', details: { tool: 'get-invoice', problem: code } })
  }
  // the system has answered with an error, or a bug has thrown one
  w.finance.readsFail = { kind: 'not_known', code: 'http_500', message: 'Internal error' }
  expect(await w.gateway.act(request)).toEqual(CHECK_FAILED)
  w.finance.readsFail = null
  expect(await w.gateway.act(request)).toMatchObject({ kind: 'done' })
  expect(w.finance.writes).toHaveLength(1)
})

test('whoever looks once more before they say yes hears that nobody can look now', async () => {
  const waiting = await w.gateway.act(await rested('600.00'))
  if (waiting.kind !== 'waiting') throw new Error(JSON.stringify(waiting))
  const look = () => w.gateway.lookAgain({ areaId: 'finance', approvalId: waiting.approvalId })
  w.finance.readsFail = FULL
  expect(await look()).toMatchObject({ kind: 'refused', code: 'unavailable' })
  w.finance.readsFail = null
  expect(await look()).toEqual({ kind: 'same' })
})
