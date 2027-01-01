/** The version of a record that a system tells: with which writes it goes, and what a run hears when somebody was faster (KDL-4). */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import type { ActionRequest, RunScope, ToolConnector } from '../../contracts/index.ts'
import { openConnections } from '../../store/testing/index.ts'
import { refundsPackage } from './package.ts'
import { book, type GatewayWorld, gatewayWorld } from './world.ts'

let w: GatewayWorld
let scope: RunScope
/** What the connector was asked, and what it says. */
let asked: Parameters<NonNullable<ToolConnector['isSameRecord']>>[]
const says = (answer: boolean): ToolConnector['isSameRecord'] => (...question) => (asked.push(question), answer)
beforeAll(async () => {
  w = await gatewayWorld()
})
afterAll(() => w.drop())
beforeEach(async () => {
  w.package = refundsPackage()
  Object.assign(w.finance, { next: [], version: '"7"', isSameRecord: says(true) })
  w.restart()
  scope = await w.newRun()
  asked = []
  w.finance.writes.length = 0
  w.finance.reads.length = 0
})

let count = 0
/** A refund that rests on its invoice. */
async function rested(change: Partial<ActionRequest> = {}): Promise<ActionRequest & { observationIds: [string] }> {
  const invoiceId = `inv-version-${count++}`
  w.finance.invoices.set(invoiceId, { invoiceId, amount: '100.00', status: 'paid' })
  const seen = await w.gateway.act({ scope, requestKey: `read/${invoiceId}`, tool: { kind: 'read', id: 'get-invoice' }, input: { invoiceId }, agentId: 'refund-agent', forPerson: null, observationIds: [] })
  if (seen.kind !== 'done') throw new Error(JSON.stringify(seen))
  return { ...book(scope, { invoiceId, ...change }), observationIds: [seen.receipt] }
}
const versionsSent = () => w.finance.writes.map(({ expectVersion }) => expectVersion)

test('the version of the second read goes along when the connector says that both are the same record', async () => {
  const request = await rested()
  w.finance.version = '"8"'
  expect(await w.gateway.act(request)).toMatchObject({ kind: 'done' })
  expect(versionsSent()).toEqual(['"8"'])
  expect(asked).toEqual([[{ operation: { method: 'GET', path: '/invoices/{invoiceId}' }, input: { invoiceId: request.input.invoiceId! } }, { operation: expect.objectContaining({ method: 'POST' }), input: request.input }]])
})

test('no version goes along: the connector says no, cannot tell, the system names none, or nothing was read', async () => {
  for (const change of [{ isSameRecord: says(false) }, { isSameRecord: undefined }, { version: null }]) {
    const request = await rested()
    Object.assign(w.finance, { isSameRecord: says(true), version: '"7"' }, change)
    expect(await w.gateway.act(request)).toMatchObject({ kind: 'done' })
  }
  Object.assign(w.finance, { isSameRecord: says(true), version: '"7"' })
  expect(await w.gateway.act(book(scope))).toMatchObject({ kind: 'done' })
  expect(versionsSent()).toEqual([null, null, null, null])
})

test('no version goes along when the write takes another connection than the read: nobody knows whether it is the same system', async () => {
  w.package.connections!.connections['ledgerly-reports'] = { ...w.package.connections!.connections.ledgerly! }
  w.package.reads['get-invoice']!.connection = 'ledgerly-reports'
  await openConnections(w.people.t.store, 'finance', w.package)
  w.restart()
  expect(await w.gateway.act(await rested())).toMatchObject({ kind: 'done' })
  expect({ sent: versionsSent(), asked }).toEqual({ sent: [null], asked: [] })
})

test('somebody was faster after the second read: the run hears data_changed and which read it was', async () => {
  const request = await rested()
  w.finance.next = ['has_changed']
  expect(await w.gateway.act(request)).toEqual({ kind: 'refused', code: 'data_changed', message: 'The record in Ledgerly has changed since it was read (HTTP 412). Read it again and decide again.', changed: request.observationIds, said: { by: 'system', words: 'The record in Ledgerly has changed since it was read (HTTP 412).' } })
  expect(versionsSent()).toEqual(['"7"'])
  // the record of the run has the words of the system
  const ends = (await w.events(scope.runId)).flatMap((event) => (event.type === 'action.refused' ? [event.problem.code] : []))
  expect(ends).toEqual(['version_changed'])

  // the same request again, as after a stop of the program: it looks again, and goes with the version of now
  w.finance.version = '"8"'
  w.restart()
  expect(await w.gateway.act(request)).toMatchObject({ kind: 'done' })
  expect(versionsSent()).toEqual(['"7"', '"8"'])
})

test('a system that finds another version although none was sent refuses with its own code', async () => {
  Object.assign(w.finance, { version: null, next: ['has_changed'] })
  expect(await w.gateway.act(await rested())).toEqual({ kind: 'refused', code: 'version_changed', message: 'The record in Ledgerly has changed since it was read (HTTP 412).', said: { by: 'system', words: 'The record in Ledgerly has changed since it was read (HTTP 412).' } })
})
