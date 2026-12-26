/** How often a step of a workflow waits for the database: beside the gateway's own questions (`gateway/__tests__/trips.integration.ts`), and beside the engine's. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { flow } from '../../interpreter/__tests__/made-up.ts'
import { MemoryGateway } from '../../testing/index.ts'
import { RunsWorld } from './world.ts'

/** What a step with an action needs today, from its beginning to its end. */
const MOST = 10

let w: RunsWorld
beforeAll(async () => {
  w = await RunsWorld.open({ countsTrips: true })
}, 60_000)
afterAll(() => w?.drop())

const pays = (count: number) =>
  flow(Array.from({ length: count }, (_, at) => `- { id: pay-${at}, title: Pay, kind: action, action: book-refund, with: { invoiceId: inv-${at}, amount: "40.00" } }`).join('\n'))

test('a step asks the database no more often than today', async () => {
  w.outside.gateway = new MemoryGateway({ reads: {}, actions: { 'book-refund': { key: ['invoiceId'], run: async () => ({ refundId: 'G-1' }) } } })
  const few = pays(2)
  const many = pays(12)
  async function trips(pkg: typeof few): Promise<number> {
    const before = w.t.trips()
    expect(await w.over(await w.start(pkg))).toMatchObject({ result: 'done' })
    await Bun.sleep(100)
    return w.t.trips() - before
  }
  // each connection learns the statements first, which is a trip more for each of them
  let [leastOfMany, leastOfFew] = [Infinity, Infinity]
  for (let i = 0; i < 25; i++) {
    leastOfMany = Math.min(leastOfMany, await trips(many))
    leastOfFew = Math.min(leastOfFew, await trips(few))
  }
  // with one that is less, write it down above
  expect((leastOfMany - leastOfFew) / 10).toBe(MOST)
}, 60_000)
