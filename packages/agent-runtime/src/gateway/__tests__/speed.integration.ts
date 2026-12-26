/** What the checks add to an action: every part is the one of the program, and the made-up system answers at once. So the whole time is ours and the database's. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { ActionRequest } from '../../contracts/index.ts'
import { createPolicyDecider } from '../../policy/index.ts'
import { StoredStops } from '../../stops/index.ts'
import { holdRun } from '../../store/index.ts'
import { book, type GatewayWorld, gatewayWorld } from './world.ts'

let w: GatewayWorld
beforeAll(async () => {
  w = await gatewayWorld()
  const { limit: _, ...rest } = w.package.actions['book-refund']!
  w.package.actions['book-refund'] = { ...rest, limit: { sum_of: '${input.amount}', currency: 'EUR', max: '100000000.00', per: 'day', for: 'agent' } } as typeof w.package.actions[string]
  w.package.policies = {
    refund: 'permit (principal, action == Action::"book-refund", resource is invoice) when { context.input has amount && context.input.amount.lessThan(decimal("5000.0")) };',
    reads: 'permit (principal, action in [Action::"get-invoice", Action::"get-refund"], resource);',
    never: 'forbid (principal, action == Action::"send-letter", resource);',
  }
  w.parts.policy = createPolicyDecider({ packages: w.parts.packages })
  w.parts.stops = new StoredStops({ store: w.people.t.store, record: w.record, clock: w.people.clock })
  w.restart()
})
afterAll(() => w.drop())

const CALLS = 1000
/** The target, on a normal laptop. */
const MOST_MS = 20
/**
 * The same target in the smallest transactions of the store that wait for their end, for a machine that is slower than a laptop. An action takes
 * about 25 of them, and up to 60 when the processor is busy with other tests.
 */
const MOST_TRANSACTIONS = 60

/** Milliseconds of each call, one after the other. `small`: of a transaction that holds a row and does nothing else, beside them. */
async function timesOf(requests: ActionRequest[]): Promise<{ median: number; p95: number; most: number; small: number; receipts: string[] }> {
  const times: number[] = []
  const small: number[] = []
  const receipts: string[] = []
  for (const request of requests) {
    const began = performance.now()
    const result = await w.gateway.act(request)
    times.push(performance.now() - began)
    if (result.kind !== 'done') throw new Error(JSON.stringify(result))
    receipts.push(result.receipt)
    const next = performance.now()
    await w.people.t.store.inArea('finance', (tx) => holdRun(tx, request.scope.runId), 'speed')
    small.push(performance.now() - next)
  }
  small.sort((a, b) => a - b)
  times.sort((a, b) => a - b)
  const at = (part: number) => Math.round(times[Math.floor((times.length - 1) * part)]! * 10) / 10
  return { median: at(0.5), p95: at(0.95), most: at(1), small: Math.round(small[small.length >> 1]! * 100) / 100, receipts }
}

test(`the checks add less than 20 ms to an action and to a read, over ${CALLS} calls of each`, async () => {
  const scope = await w.newRun()
  await timesOf([book(scope)])
  const { receipts: _, ...actions } = await timesOf(Array.from({ length: CALLS }, () => book(scope, { amount: '1.00', forPerson: 'ada' })))
  const invoices = Array.from({ length: CALLS }, (_, at) => `inv-speed-${at}`)
  for (const invoiceId of invoices) w.finance.invoices.set(invoiceId, { invoiceId, amount: '1.00', words: 'Two chairs, brown, with a scratch.' })
  const { receipts, ...reads } = await timesOf(invoices.map((invoiceId) => ({ scope, requestKey: `read/${invoiceId}`, tool: { kind: 'read' as const, id: 'get-invoice' }, input: { invoiceId }, agentId: 'refund-agent', forPerson: 'ada', observationIds: [] })))
  // the invoice is read a second time before the write, and compared
  const { receipts: __, ...resting } = await timesOf(invoices.map((invoiceId, at) => book(scope, { invoiceId, amount: '1.00', forPerson: 'ada', observationIds: [receipts[at]!] })))
  console.log(`gateway: an action ${JSON.stringify(actions)} ms, a read ${JSON.stringify(reads)} ms, an action that rests on a read ${JSON.stringify(resting)} ms`)
  for (const { median, small } of [actions, reads]) expect(median).toBeLessThan(Math.max(MOST_MS, MOST_TRANSACTIONS * small))
  // `resting` has a whole read more in it, which is said and not judged
}, 180_000)
