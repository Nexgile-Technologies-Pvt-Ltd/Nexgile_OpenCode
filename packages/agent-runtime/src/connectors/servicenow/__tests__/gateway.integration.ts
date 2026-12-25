/**
 * The whole way: an agent asks the gateway, with the real ledger and record on PostgreSQL, and the gateway writes into Servicely. What a rule
 * of the instance changes back reaches the agent, a lost answer makes no second record, and of two agents only one changes what both have read.
 */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import type { World } from '../../../../../../infra/dev/fake-business.ts'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { ActionRequest, ActionResult, JsonObject, RunScope } from '../../../contracts/index.ts'
import { refundsPackage } from '../../../gateway/__tests__/package.ts'
import { type GatewayWorld, gatewayWorld } from '../../../gateway/__tests__/world.ts'
import { openConnections } from '../../../store/testing/index.ts'
import { orderFault } from '../../http/__tests__/world.ts'
import { closeServicely, deskOf, handWrites, openServicely, rowsOf } from './world.ts'

const id = { type: 'string', minLength: 1, maxLength: 200 }
const input = (...names: string[]) => ({ type: 'object', properties: Object.fromEntries(names.map((name) => [name, id])), required: names })
const free = { limit: { max: 'none', reason: 'A test.' }, approval: { when: 'never', reason: 'A test.' }, undo: null, effect: 'final' }

/** The package `refunds` with a service desk. */
function deskPackage(): AgentPackage {
  const it = refundsPackage()
  const { state, source, owner, valid } = it.actions['book-refund']!
  const stands = { state, source, owner, valid }
  const columns = { id: 'sys_id', state: 'state', urgency: 'urgency' }
  const ticket = { type: 'object', properties: { id: { type: 'string' }, state: { type: 'string' }, urgency: { type: 'string' } } }
  Object.assign(it.objects, { ticket: { id: 'ticket', title: 'A ticket', key: ['id'], fields: { id: { type: 'string' }, state: { type: 'string' }, urgency: { type: 'string' } }, ...stands } })
  Object.assign(it.reads, {
    'get-ticket': { id: 'get-ticket', title: 'Read a ticket', object: 'ticket', connection: 'desk', call: { table: 'incident', columns, where: [{ column: 'sys_id', is: 'equals', value: '${input.id}' }], limit: 1 }, input: input('id'), output: ticket, ...stands },
    'find-ticket': { id: 'find-ticket', title: 'Find the ticket of an invoice', connection: 'desk', call: { table: 'incident', columns, where: [{ column: 'u_invoice_no', is: 'equals', value: '${input.invoiceId}' }], limit: 10 }, input: input('invoiceId'), output: { type: 'array', items: ticket }, ...stands },
  })
  Object.assign(it.actions, {
    'open-ticket': {
      id: 'open-ticket', title: 'Open a ticket', object: 'ticket', connection: 'desk', call: { table: 'incident', change: 'create', values: { u_invoice_no: '${input.invoiceId}', short_description: 'A refund is missing', priority: '${input.priority}' } },
      input: input('invoiceId', 'priority'), output: { type: 'object', properties: { sys_id: { type: 'string' }, priority: { type: 'string' } }, required: ['sys_id'] },
      key: ['${input.invoiceId}'], key_sent_as: 'none', check: { read: 'find-ticket', expect: 'len(${output}) > 0', late: '4s' }, ...free, ...stands,
    },
    'change-ticket': {
      id: 'change-ticket', title: 'Change a ticket', object: 'ticket', connection: 'desk', call: { table: 'incident', change: 'update', record: '${input.id}', values: { urgency: '${input.urgency}' } },
      input: input('id', 'urgency'), key: ['${input.id}', '${input.urgency}'], key_sent_as: 'none', check: { read: 'get-ticket', expect: '${output.urgency} == ${input.urgency}', late: '4s' }, ...free, ...stands,
    },
  })
  it.agents['refund-agent']!.tools.push('read:get-ticket', 'read:find-ticket', 'action:open-ticket', 'action:change-ticket')
  Object.assign(it.connections!.connections, { desk: { kind: 'servicenow', access: 'itself' } })
  return it
}

let w: GatewayWorld
let servicely: World
let scope: RunScope
beforeAll(async () => {
  w = await gatewayWorld()
  w.package = deskPackage()
  await openConnections(w.people.t.store, 'finance', w.package)
})
afterAll(async () => {
  await closeServicely()
  await w.drop()
})
beforeEach(async () => {
  servicely = await openServicely()
  const desk = deskOf(servicely)
  w.parts.connectors = { of: async (_area, name) => (name === 'desk' ? desk : null) }
  w.restart()
  scope = await w.newRun()
})

let count = 0
const ask = (tool: ActionRequest['tool'], given: JsonObject, more: Partial<ActionRequest> = {}): Promise<ActionResult> =>
  w.gateway.act({ scope, requestKey: `work/${++count}`, tool, input: given, agentId: 'refund-agent', forPerson: null, observationIds: [], ...more })
const open = (invoiceId: string, more: Partial<ActionRequest> = {}) => ask({ kind: 'action', id: 'open-ticket' }, { invoiceId, priority: '1' }, more)
const ticketsOf = (invoiceId: string) => rowsOf(servicely).filter((row) => row['u_invoice_no'] === invoiceId)
const CHANGED_BACK = '"priority" has another value now than the one that was sent. A rule of the system or a missing right of the account can be the reason.'

test('a field that a rule of the instance changed back is told to the agent, and stands in the record of the run', async () => {
  const result = await open('inv-rule')
  const [ticket] = ticketsOf('inv-rule')
  expect(result).toMatchObject({ kind: 'done', output: { sys_id: ticket!['sys_id']!, priority: ticket!['priority']! }, notes: [CHANGED_BACK] })
  expect(ticket!['priority']).not.toBe('1')
  expect((await w.events(scope.runId)).filter(({ type }) => type === 'action.done')).toMatchObject([{ notes: [CHANGED_BACK] }])
  // the number of the attempt in the ledger is the one in the record
  const attempts = (await w.people.sql`select id::text as id from action_attempts where area_id = 'finance' and run_id = ${scope.runId}`) as Array<{ id: string }>
  expect(attempts.map((attempt) => attempt.id)).toEqual([ticket!['correlation_id']!])
})

test('the answer is lost: the record is found by the number of the attempt, and no second one is made', async () => {
  await orderFault(servicely, { fault: 'lost_answer', times: 1, method: 'POST', path: '/incident' })
  const result = await open('inv-lost')
  expect(ticketsOf('inv-lost')).toHaveLength(1)
  expect(result).toMatchObject({ kind: 'done', output: { sys_id: ticketsOf('inv-lost')[0]!['sys_id']! }, notes: [CHANGED_BACK] })
  // another run that wants the same gets the same
  expect(await open('inv-lost', { scope: await w.newRun() })).toMatchObject({ kind: 'done', output: (result as { output: JsonObject }).output })
  expect(ticketsOf('inv-lost')).toHaveLength(1)
  expect(servicely.calls.filter(({ method }) => method === 'POST')).toHaveLength(1)
})

test('the instance did it twice: the record of the attempt says so for the operators, without "times" in the package', async () => {
  await orderFault(servicely, { fault: 'twice', times: 1, method: 'POST', path: '/incident' })
  const result = await open('inv-twice')
  expect(ticketsOf('inv-twice')).toHaveLength(2)
  expect(result.kind).toBe('done')
  const [attempt] = (await w.people.sql`select contradiction::text as said from action_attempts where run_id = ${scope.runId}`) as Array<{ said: string }>
  expect(JSON.parse(attempt!.said)).toMatchObject({ kind: 'more_than_once', times: 2 })
})

test('two agents have read the same record: the second one hears that it has changed, and reads it again', async () => {
  const [{ sys_id: ticket }] = rowsOf(servicely) as [{ sys_id: string }]
  const read = async (more: Partial<ActionRequest> = {}) => {
    const seen = await ask({ kind: 'read', id: 'get-ticket' }, { id: ticket }, more)
    if (seen.kind !== 'done') throw new Error(JSON.stringify(seen))
    return seen.receipt
  }
  const other = await w.newRun()
  const [mine, theirs] = [await read(), await read({ scope: other })]
  const change = (urgency: string, receipt: string, more: Partial<ActionRequest> = {}) => ask({ kind: 'action', id: 'change-ticket' }, { id: ticket, urgency }, { observationIds: [receipt], ...more })
  expect(await change('1', mine)).toMatchObject({ kind: 'done' })
  expect(await change('2', theirs, { scope: other })).toMatchObject({ kind: 'refused', code: 'data_changed', changed: [theirs] })
  expect(rowsOf(servicely)[0]!['urgency']).toBe('1')
  expect(await change('2', await read({ scope: other }), { scope: other })).toMatchObject({ kind: 'done' })
})

test('somebody is faster in the last moment, with a field that the agent has not read: nothing is written', async () => {
  const [{ sys_id: ticket }] = rowsOf(servicely) as [{ sys_id: string }]
  const seen = await ask({ kind: 'read', id: 'get-ticket' }, { id: ticket })
  if (seen.kind !== 'done') throw new Error(JSON.stringify(seen))
  // the gateway has looked again, and its write is on the way to the connector
  const desk = deskOf(servicely)
  const change = (urgency: string, receipt: string) => ask({ kind: 'action', id: 'change-ticket' }, { id: ticket, urgency }, { observationIds: [receipt] })
  w.parts.connectors = { of: async () => ({ ...desk, write: async (call, signal) => (await handWrites(servicely, ticket, { description: 'by hand' }), desk.write(call, signal)) }) }
  w.restart()
  expect(await change('3', seen.receipt)).toMatchObject({ kind: 'refused', code: 'data_changed', changed: [seen.receipt] })
  expect(rowsOf(servicely)[0]).toMatchObject({ description: 'by hand', sys_mod_count: '1' })
  expect(servicely.calls.filter(({ method }) => method === 'PATCH')).toHaveLength(1)
})

test.each([
  ['the ticket is found by its invoice, which the check of the package reads', [], 'done'],
  ['nobody can look for it, so a person has to', [{ table: 'incident', column: 'u_invoice_no', right: 'query_match', gives: 'none' }], 'unknown'],
])('the answer is lost, and the account may not search for the number of the attempt: no second record. %s', async (_, more, kind) => {
  servicely = await openServicely({ closed_columns: [{ table: 'incident', column: 'correlation_id', right: 'query_match', gives: 'none' }, ...more] })
  const desk = deskOf(servicely)
  w.parts.connectors = { of: async () => desk }
  w.restart()
  await orderFault(servicely, { fault: 'lost_answer', times: 1, method: 'POST', path: '/incident' })
  const invoice = `inv-closed-${kind}`
  const result = await open(invoice)
  expect(ticketsOf(invoice)).toHaveLength(1)
  expect<string>(result.kind).toBe(kind)
  await open(invoice, { scope: await w.newRun() })
  expect(ticketsOf(invoice)).toHaveLength(1)
})
