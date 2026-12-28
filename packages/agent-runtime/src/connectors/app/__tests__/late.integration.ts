/**
 * A system whose search needs minutes until it knows what is new, over the whole way of the gateway: Intercom, where a ticket takes no mark of
 * ours. After a lost answer nobody can say at once whether the ticket is there. The Runtime waits as long as the catalogue says, and never makes a
 * second one, also when the package says nothing about the time.
 */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { type FakeApps, startFakeApps } from '../../../../../../infra/dev/fake-apps.ts'
import { deskToken } from '../../../../../../infra/dev/fake-apps/desk.ts'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { ActionResult, RunScope } from '../../../contracts/index.ts'
import { refundsPackage } from '../../../gateway/__tests__/package.ts'
import { codeOf, type GatewayWorld, gatewayWorld } from '../../../gateway/__tests__/world.ts'
import { openConnections } from '../../../store/testing/index.ts'
import { createAppConnector } from '../index.ts'

const MINUTE = 60_000
const text = { type: 'string', minLength: 1, maxLength: 300 }

/** The package `refunds` with tickets in Intercom. `late`: what the package says about the time, if anything. */
function ticketsPackage(late?: string): AgentPackage {
  const it = refundsPackage()
  const { state, source, owner, valid } = it.actions['book-refund']!
  const stands = { state, source, owner, valid, object: 'ticket', connection: 'desk' }
  const ticket = { type: 'object', properties: { ticket: text }, required: ['ticket'] }
  const input = { type: 'object', properties: { title: text }, required: ['title'] }
  Object.assign(it.objects, { ticket: { id: 'ticket', title: 'A ticket', key: ['ticket'], fields: { ticket: { type: 'string' } }, state, source, owner, valid } })
  Object.assign(it.reads, { 'tickets-named': { id: 'tickets-named', title: 'Tickets with this title', call: { action: 'find-tickets', version: '1', limit: 10 }, input, output: { type: 'array', items: ticket }, ...stands } })
  Object.assign(it.actions, {
    'open-ticket': {
      id: 'open-ticket', title: 'Open a ticket', call: { action: 'make-ticket', version: '1', values: { type: apps.state('intercom').tickets[0].type_id, customerMail: 'kim@kunde.test' } }, output: ticket,
      // this kind of ticket cannot be made without it
      input: { ...input, properties: { ...input.properties, more: { type: 'object', properties: { Serial_number: text }, required: ['Serial_number'] } }, required: ['title', 'more'] },
      key: ['${input.title}'],
      check: { read: 'tickets-named', expect: 'len(${output}) > 0', ...(late !== undefined && { late }) },
      limit: { max: 'none', reason: 'A test.' }, approval: { when: 'never', reason: 'A test.' }, undo: null, effect: 'final', key_sent_as: 'connection', ...stands,
    },
  })
  it.agents['refund-agent']!.tools.push('read:tickets-named', 'action:open-ticket')
  Object.assign(it.connections!.connections, { desk: { kind: 'app', app: 'intercom', access: 'itself' } })
  return it
}

let w: GatewayWorld
let apps: FakeApps
let scope: RunScope
/** The number of an attempt has the time of this machine in it. From there on, the hours go as in the world of the test, for Intercom too. */
let [began, from] = [Date.now(), 0]
const now = () => new Date(began + (w.people.clock.at - from))
beforeAll(async () => {
  w = await gatewayWorld()
  from = w.people.clock.at
  await w.people.give('otto', 'operator')
  apps = await startFakeApps({ port: 0, now })
  w.package = ticketsPackage()
  await openConnections(w.people.t.store, 'finance', w.package)
  const connector = createAppConnector({ now, connectionOf: async () => ({ settings: { app: 'intercom', sign_in: 'key', fields: { region: 'api' }, made_up: apps.url }, secret: deskToken('intercom', 'mia') }) })
  w.parts.connectors = { of: async (_area, name) => (name === 'desk' ? connector : null) }
})
afterAll(async () => {
  await apps?.stop()
  await w?.drop()
})
beforeEach(async () => {
  apps.reset()
  Object.assign(w, { package: ticketsPackage(), stop: () => null, policy: () => ({ allowed: true, decidedBy: [{ id: 'refunds-may', file: 'policies/refund.cedar' }], errors: [] }) })
  w.people.clock.forward(2 * 24 * 60 * MINUTE)
  ;[began, from] = [Date.now(), w.people.clock.at]
  w.restart()
  scope = await w.newRun()
})

let count = 0
const open = (title: string): Promise<ActionResult> =>
  w.gateway.act({ scope, requestKey: `work/${++count}`, tool: { kind: 'action', id: 'open-ticket' }, input: { title, more: { Serial_number: 'X-17' } }, agentId: 'refund-agent', forPerson: null, observationIds: [] })
const named = (title: string) => apps.state('intercom').tickets.filter((one: { title: string }) => one.title === title) as Array<{ id: string }>
const lose = (fault: 'lost_answer' | 'error_500') => apps.fault({ fault, service: 'intercom', method: 'POST', path: '/tickets' })
/** Does it, and says how long it took by the clock of the Runtime. */
async function timed(title: string): Promise<[ActionResult, minutes: number]> {
  const start = w.people.clock.at
  const result = await open(title)
  return [result, (w.people.clock.at - start) / MINUTE]
}

test('a lost answer: the ticket is found as soon as the search knows it, and there is one', async () => {
  lose('lost_answer')
  const [result, minutes] = await timed('The lift stands still')
  expect(result).toMatchObject({ kind: 'done', output: { ticket: named('The lift stands still')[0]!.id } })
  expect(named('The lift stands still')).toHaveLength(1)
  expect(minutes).toBeLessThan(11)
})

test('it was never made: that is known only after the time of the search, longer than the five minutes that hold elsewhere', async () => {
  lose('error_500')
  const [result, minutes] = await timed('Nobody has heard this')
  expect(codeOf(result)).toBe('failed not_there')
  expect(named('Nobody has heard this')).toEqual([])
  expect(minutes).toBeGreaterThanOrEqual(10)
  expect(minutes).toBeLessThan(12)
})

test('a package that wants to know it sooner hears that nobody knows, and never that it was not made', async () => {
  w.package = ticketsPackage('30s')
  w.restart()
  scope = await w.newRun()
  lose('lost_answer')
  const [result, minutes] = await timed('In a hurry')
  expect(codeOf(result)).toBe('unknown')
  expect(minutes).toBeLessThan(2)
  expect(named('In a hurry')).toHaveLength(1)
})
