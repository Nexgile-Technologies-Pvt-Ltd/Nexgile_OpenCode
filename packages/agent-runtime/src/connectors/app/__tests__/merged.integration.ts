/**
 * Somebody merges two contacts in Salesforce while a run waits for a yes (docs/agents/customer-systems.md#two-records-that-became-one), over the whole way of the
 * gateway: the yes was for the record that the person saw, so it changes neither of the two, and the run asks again with what stands there now.
 */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { type FakeApps, startFakeApps } from '../../../../../../infra/dev/fake-apps.ts'
import { deskToken } from '../../../../../../infra/dev/fake-apps/desk.ts'
import { DEV_SALESFORCE } from '../../../../../../infra/dev/fake-apps/salesforce.ts'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { ActionRequest, ActionResult, JsonObject, RunScope } from '../../../contracts/index.ts'
import { refundsPackage } from '../../../gateway/__tests__/package.ts'
import { codeOf, type GatewayWorld, gatewayWorld } from '../../../gateway/__tests__/world.ts'
import { openConnections } from '../../../store/testing/index.ts'
import { createAppConnector } from '../index.ts'

const text = { type: 'string', minLength: 1, maxLength: 80 }

/** The package `refunds` with the people of the customers in Salesforce. */
function contactsPackage(): AgentPackage {
  const it = refundsPackage()
  const { state, source, owner, valid } = it.actions['book-refund']!
  const stands = { state, source, owner, valid, object: 'contact', connection: 'crm' }
  const contact = { type: 'object', properties: { contact: text, lastName: text, jobTitle: { type: 'string', nullable: true } }, required: ['contact'] }
  const input = (...names: string[]) => ({ type: 'object', properties: Object.fromEntries(names.map((name) => [name, text])), required: names })
  Object.assign(it.objects, { contact: { id: 'contact', title: 'A contact', key: ['contact'], fields: { contact: { type: 'string' }, lastName: { type: 'string' } }, state, source, owner, valid } })
  Object.assign(it.reads, { 'one-contact': { id: 'one-contact', title: 'Read a contact', call: { action: 'read-contact', version: '1' }, input: input('contact'), output: contact, ...stands } })
  Object.assign(it.actions, {
    'set-job': {
      id: 'set-job', title: 'Change what a contact does', call: { action: 'change-contact', version: '1' }, input: input('contact', 'jobTitle'), output: { type: 'object', properties: { contact: text }, required: ['contact'] },
      key: ['${input.contact}', '${input.jobTitle}'], check: { read: 'one-contact', expect: '${output.jobTitle} == ${input.jobTitle}' }, limit: { max: 'none', reason: 'A test.' },
      approval: { when: 'always', by: 'role:finance-lead', deadline: '48h', stand_in: 'role:finance-head' }, undo: null, effect: 'final', key_sent_as: 'connection', ...stands,
    },
  })
  it.agents['refund-agent']!.tools.push('read:one-contact', 'action:set-job')
  Object.assign(it.connections!.connections, { crm: { kind: 'app', app: 'salesforce', access: 'itself' } })
  return it
}

let w: GatewayWorld
let apps: FakeApps
let scope: RunScope
let count = 0
beforeAll(async () => {
  w = await gatewayWorld()
  await w.people.give('otto', 'operator')
  apps = await startFakeApps({ port: 0 })
  w.package = contactsPackage()
  await openConnections(w.people.t.store, 'finance', w.package)
  const connector = createAppConnector({ connectionOf: async () => ({ settings: { app: 'salesforce', sign_in: { area: { client_id: DEV_SALESFORCE.clientId } }, fields: { site: DEV_SALESFORCE.site }, made_up: apps.url }, secret: deskToken('salesforce', 'mia') }) })
  w.parts.connectors = { of: async (_area, name) => (name === 'crm' ? connector : null) }
})
afterAll(async () => {
  await apps?.stop()
  await w?.drop()
})
beforeEach(async () => {
  apps.reset()
  Object.assign(w, { package: contactsPackage(), stop: () => null, policy: () => ({ allowed: true, decidedBy: [{ id: 'refunds-may', file: 'policies/refund.cedar' }], errors: [] }) })
  w.restart()
  scope = await w.newRun()
})

const people = () => apps.state('salesforce').contacts as Array<{ Id: string; Title?: string }>
const jobOf = (id: string) => people().find(({ Id }) => Id === id)?.Title
const ask = (id: string, input: JsonObject, observationIds: string[] = []): ActionRequest =>
  ({ scope, requestKey: `work/${++count}`, tool: { kind: id in w.package.reads ? 'read' : 'action', id }, input, agentId: 'refund-agent', forPerson: null, observationIds })
const read = async (contact: string) => {
  const result = await w.gateway.act(ask('one-contact', { contact }))
  if (result.kind !== 'done') throw new Error(JSON.stringify(result))
  return result
}
/** Asks for the change, and the right person says yes to it. Gives the request with the yes. */
async function agreed(request: ActionRequest): Promise<ActionRequest> {
  const waits = await w.gateway.act(request)
  if (waits.kind !== 'waiting') throw new Error(JSON.stringify(waits))
  await w.people.approvals.decide({ areaId: 'finance', approvalId: waits.approvalId, person: 'ben', answer: 'yes', reason: null })
  return { ...request, approvalId: waits.approvalId }
}
const messageOf = (result: ActionResult): string => ('message' in result ? String(result.message) : '')

test('a yes for a record that was merged meanwhile changes neither of the two, and the new one needs a yes of its own', async () => {
  const [gone, left] = [people()[0]!.Id, people()[1]!.Id]
  const seen = await read(gone)
  const yes = await agreed(ask('set-job', { contact: gone, jobTitle: 'CFO' }, [seen.receipt]))
  await apps.do('salesforce', 'merge', { gone, into: left })
  // what the yes rests on is another record now
  expect(codeOf(await w.gateway.act(yes))).toBe('refused data_changed')
  expect(jobOf(left)).toBeUndefined()
  // the run reads again under the number that it has, and gets the one that is left, with a word about it
  const again = await read(gone)
  expect(again.output).toMatchObject({ contact: left })
  expect(JSON.stringify(await w.events(scope.runId))).toContain(`The record \\"${gone}\\" was merged into \\"${left}\\" in Salesforce. This is the one that is left.`)
  const next = ask('set-job', { contact: left, jobTitle: 'CFO' }, [again.receipt])
  // the yes for the old one is none for it
  expect(codeOf(await w.gateway.act({ ...next, approvalId: yes.approvalId }))).not.toBe('done')
  const second = await agreed({ ...next, requestKey: `work/${++count}` })
  expect(codeOf(await w.gateway.act(second))).toBe('done')
  expect(jobOf(left)).toBe('CFO')
}, 60_000)

test('without a read before it, the change itself hears that the number is gone, and the run has the new one in its words', async () => {
  const [gone, left] = [people()[0]!.Id, people()[1]!.Id]
  const yes = await agreed(ask('set-job', { contact: gone, jobTitle: 'CFO' }))
  await apps.do('salesforce', 'merge', { gone, into: left })
  const result = await w.gateway.act(yes)
  expect(codeOf(result)).toContain('merged_into')
  expect(messageOf(result)).toContain(`The record "${gone}" was merged into "${left}" in Salesforce. Nothing was changed.`)
  expect(jobOf(left)).toBeUndefined()
}, 60_000)
