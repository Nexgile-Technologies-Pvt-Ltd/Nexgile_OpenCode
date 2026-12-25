/** What the checks add to an action: the made-up system answers at once, so the whole time is the gateway's and the database's. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { ActionRequest } from '../../contracts/index.ts'
import { book, type GatewayWorld, gatewayWorld } from './world.ts'

let w: GatewayWorld
beforeAll(async () => {
  w = await gatewayWorld()
  const { limit: _, ...rest } = w.package.actions['book-refund']!
  w.package.actions['book-refund'] = { ...rest, limit: { sum_of: '${input.amount}', currency: 'EUR', max: '100000000.00', per: 'day', for: 'agent' } } as typeof w.package.actions[string]
})
afterAll(() => w.drop())

const CALLS = 1000

/** Milliseconds of each call, one after the other. */
async function timesOf(requests: ActionRequest[]): Promise<{ median: number; p95: number; most: number }> {
  const times: number[] = []
  for (const request of requests) {
    const began = performance.now()
    const result = await w.gateway.act(request)
    times.push(performance.now() - began)
    if (result.kind !== 'done') throw new Error(JSON.stringify(result))
  }
  times.sort((a, b) => a - b)
  const at = (part: number) => Math.round(times[Math.floor((times.length - 1) * part)]! * 10) / 10
  return { median: at(0.5), p95: at(0.95), most: at(1) }
}

test(`the checks add less than 20 ms to an action and to a read, over ${CALLS} calls of each`, async () => {
  const scope = await w.newRun()
  await timesOf([book(scope)])
  const actions = await timesOf(Array.from({ length: CALLS }, () => book(scope, { amount: '1.00', forPerson: 'ada' })))
  w.finance.invoices.set('inv-speed', { invoiceId: 'inv-speed', amount: '1.00', words: 'Two chairs, brown, with a scratch.' })
  const reads = await timesOf(Array.from({ length: CALLS }, (_, at) => ({ scope, requestKey: `read/${at}`, tool: { kind: 'read' as const, id: 'get-invoice' }, input: { invoiceId: 'inv-speed' }, agentId: 'refund-agent', forPerson: 'ada', observationIds: [] })))
  console.log(`gateway: an action ${JSON.stringify(actions)} ms, a read ${JSON.stringify(reads)} ms`)
  expect(actions.median).toBeLessThan(20)
  expect(reads.median).toBeLessThan(20)
}, 120_000)
