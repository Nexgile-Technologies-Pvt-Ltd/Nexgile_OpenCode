/**
 * How often a read and an action wait for the database, one question after the other. Each of these times is the distance to the database, which
 * a customer cannot make shorter: 1.35 ms between two zones of a cloud, and none on the machine of a developer. So a test has to count them (#1648).
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { ActionRequest } from '../../contracts/index.ts'
import { createPolicyDecider } from '../../policy/index.ts'
import { StoredStops } from '../../stops/index.ts'
import { book, type GatewayWorld, gatewayWorld } from './world.ts'

/** What each of them needs today. A new part belongs beside a question that is there already: with `Promise.all`, or in its transaction. */
const MOST = { read: 26, action: 41, actionAfterRead: 58 }

let w: GatewayWorld
beforeAll(async () => {
  w = await gatewayWorld({ countsTrips: true })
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
afterAll(() => w?.drop())

test('a read, an action, and an action that rests on a read ask the database no more often than today', async () => {
  const scope = await w.newRun()
  async function trips(request: ActionRequest): Promise<{ count: number; receipt: string }> {
    const before = w.people.t.trips()
    const result = await w.gateway.act(request)
    // the end of a transaction that only read is on its way after the answer
    await Bun.sleep(30)
    if (result.kind !== 'done') throw new Error(JSON.stringify(result))
    return { count: w.people.t.trips() - before, receipt: result.receipt }
  }
  const least = { read: Infinity, action: Infinity, actionAfterRead: Infinity }
  // each connection learns the statements first, which is a trip more for each of them
  for (let at = 0; at < 40; at++) {
    const invoiceId = `inv-trips-${at}`
    w.finance.invoices.set(invoiceId, { invoiceId, amount: '1.00', words: 'Two chairs, brown, with a scratch.' })
    const action = await trips(book(scope, { amount: '1.00', forPerson: 'ada' }))
    const read = await trips({ scope, requestKey: `read/${invoiceId}`, tool: { kind: 'read', id: 'get-invoice' }, input: { invoiceId }, agentId: 'refund-agent', forPerson: 'ada', observationIds: [] })
    const after = await trips(book(scope, { invoiceId, amount: '1.00', forPerson: 'ada', observationIds: [read.receipt] }))
    least.read = Math.min(least.read, read.count)
    least.action = Math.min(least.action, action.count)
    least.actionAfterRead = Math.min(least.actionAfterRead, after.count)
  }
  // with one that is less, write it down above
  expect(least).toEqual(MOST)
}, 60_000)
