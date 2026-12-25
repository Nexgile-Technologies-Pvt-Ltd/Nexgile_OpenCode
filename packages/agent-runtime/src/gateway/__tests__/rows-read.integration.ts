/** An action costs the same in an area with a long history as in a new one (#1479). */
import { SQL } from 'bun'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { RunScope } from '../../contracts/index.ts'
import { createPolicyDecider } from '../../policy/index.ts'
import { StoredStops } from '../../stops/index.ts'
import { addHistory, readsMoreThan } from '../../store/testing/history.ts'
import { book, type GatewayWorld, gatewayWorld } from './world.ts'

const HISTORY = 20_000
const CALLS = 30
/** Rows of one table, or entries of one index, for one call. It needs a handful. */
const MOST = 40

let w: GatewayWorld
let owner: SQL
beforeAll(async () => {
  w = await gatewayWorld()
  w.package.policies = {
    refund: 'permit (principal, action == Action::"book-refund", resource is invoice);',
    reads: 'permit (principal, action in [Action::"get-invoice", Action::"get-refund"], resource);',
    never: 'forbid (principal, action == Action::"send-letter", resource);',
  }
  w.parts.policy = createPolicyDecider({ packages: w.parts.packages })
  w.parts.stops = new StoredStops({ store: w.people.t.store, record: w.record, clock: w.people.clock })
  w.restart()
  owner = new SQL(w.people.t.ownerUrl, { max: 1 })
  await addHistory(owner, { area: 'finance', release: 'finance-refunds-1.0.0', runs: HISTORY })
}, 120_000)
afterAll(async () => {
  await owner?.close()
  await w?.drop()
})

const invoice = (at: number): string => `inv-rows-${at}`

test(`a read, and an action that rests on it, look at no more than ${MOST} rows of a table after ${HISTORY.toLocaleString('en')} runs`, async () => {
  const scopes: RunScope[] = []
  for (let at = 0; at < CALLS; at++) {
    scopes.push(await w.newRun())
    w.finance.invoices.set(invoice(at), { invoiceId: invoice(at), amount: '1.00', words: 'Two chairs, brown, with a scratch.' })
  }
  const receipts: string[] = []
  const world = { owner, store: w.people.t.store, connections: 20, calls: CALLS }
  const reads = await readsMoreThan(MOST, world, async () => {
    for (const [at, scope] of scopes.entries()) {
      const result = await w.gateway.act({ scope, requestKey: `read/${at}`, tool: { kind: 'read', id: 'get-invoice' }, input: { invoiceId: invoice(at) }, agentId: 'refund-agent', forPerson: 'ada', observationIds: [] })
      if (result.kind !== 'done') throw new Error(JSON.stringify(result))
      receipts.push(result.receipt)
    }
  })
  expect(reads).toEqual({})
  const actions = await readsMoreThan(MOST, world, async () => {
    for (const [at, scope] of scopes.entries()) {
      const result = await w.gateway.act(book(scope, { invoiceId: invoice(at), amount: '1.00', forPerson: 'ada', observationIds: [receipts[at]!] }))
      if (result.kind !== 'done') throw new Error(JSON.stringify(result))
    }
  })
  expect(actions).toEqual({})
}, 120_000)
