/** When somebody worked with a connection the last time (CNX-3): it is known without a look into the runs, and costs next to nothing. */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import type { ActionRequest, RunScope } from '../../contracts/index.ts'
import { deleteConnection, listConnectionUses, putConnection } from '../../store/index.ts'
import { until } from '../../testing/cases.ts'
import { StoredUses } from '../index.ts'
import { refundsPackage } from './package.ts'
import { book, type GatewayWorld, gatewayWorld } from './world.ts'

const MINUTE = 60_000
let w: GatewayWorld
let scope: RunScope
let warnings: string[]
let writes: number
beforeAll(async () => {
  w = await gatewayWorld()
  await put('ledgerly')
})
afterAll(() => w.drop())
beforeEach(async () => {
  Object.assign(w, { stop: () => null, package: refundsPackage() })
  Object.assign(w.finance, { next: [], readsFail: null, onWrite: () => {} })
  w.testAreas.clear()
  warnings = []
  writes = 0
  await w.people.sql`delete from connection_uses`
  w.parts.uses = noting()
  w.finance.invoices.set('inv-1', { invoiceId: 'inv-1', amount: '20.00' })
  scope = await w.newRun()
})
const put = (name: string, forTests = false) => w.people.t.store.inArea('finance', (tx) => putConnection(tx, { name, kind: 'http', settings: {}, forTests, by: 'olivia', at: new Date('2027-01-04T09:00:00Z') }))
const inArea: GatewayWorld['people']['t']['store']['inArea'] = (area, work, name) => (writes++, w.people.t.store.inArea(area, work, name))
const noting = (store = { inArea }) => new StoredUses({ store, clock: w.people.clock, log: { warn: (event, details) => void warnings.push(`${event} ${details.connection} ${details.why}`) } })
const invoice = (): ActionRequest => ({ scope, requestKey: `read/${Bun.randomUUIDv7()}`, tool: { kind: 'read', id: 'get-invoice' }, input: { invoiceId: 'inv-1' }, agentId: 'refund-agent', forPerson: null, observationIds: [] })
const used = () => w.people.t.store.inArea('finance', (tx) => listConnectionUses(tx))
const usedAt = async (at: Date) => until('it is noted', async () => (await used()).get('ledgerly')?.getTime() === at.getTime())

test('a read notes it, many in one minute write once, and later ones move it on', async () => {
  const first = w.people.clock.now()
  await Promise.all(Array.from({ length: 20 }, () => w.gateway.act(invoice())))
  await usedAt(first)
  expect(writes).toBe(1)
  w.people.clock.forward(MINUTE - 1)
  await w.gateway.act(invoice())
  expect(writes).toBe(1)
  w.people.clock.forward(1)
  await w.gateway.act(invoice())
  await usedAt(new Date(first.getTime() + MINUTE))
  expect([writes, warnings]).toEqual([2, []])
})

test('an action notes it, also when its answer got lost', async () => {
  w.finance.next = ['loses_answer']
  const at = w.people.clock.now()
  await w.gateway.act(book(scope))
  await usedAt(at)
})

test('what never left, and the try of a draft, note nothing', async () => {
  w.finance.readsFail = { kind: 'not_sent', code: 'no_answer', message: 'The host is not there.' }
  await w.gateway.act(invoice())
  w.finance.readsFail = null
  await put('ledgerly', true)
  await w.people.sql`update cases set is_try = true where id = ${scope.caseId}`
  expect(await w.gateway.act(invoice())).toMatchObject({ kind: 'done' })
  await put('ledgerly')
  expect([writes, (await used()).size]).toEqual([0, 0])
})

test('another program that was earlier does not move it back, and a connection that is gone is left out', async () => {
  const now = w.people.clock.now()
  await w.gateway.act(invoice())
  await usedAt(now)
  w.people.clock.forward(-5 * MINUTE)
  noting().note('finance', 'ledgerly')
  await until('the second one has written', async () => writes === 2)
  w.people.clock.forward(5 * MINUTE)
  await put('short')
  noting().note('finance', 'short')
  await until('it is noted', async () => (await used()).has('short'))
  await w.people.t.store.inArea('finance', (tx) => deleteConnection(tx, 'short'))
  noting().note('finance', 'short')
  await until('all have written', async () => writes === 4)
  expect([...(await used())]).toEqual([['ledgerly', now]])
  expect(warnings).toEqual([])
})

test('the database does not take it: the work goes on, and the next call tries it again', async () => {
  const uses = noting({ inArea: () => Promise.reject(new TypeError('away')) })
  w.parts.uses = uses
  expect(await w.gateway.act(invoice())).toMatchObject({ kind: 'done' })
  await until('it is said', async () => warnings.length === 1)
  await w.gateway.act(invoice())
  await until('it is tried again', async () => warnings.length === 2)
  expect(warnings[0]).toBe('connection_use_not_noted ledgerly TypeError')
})
