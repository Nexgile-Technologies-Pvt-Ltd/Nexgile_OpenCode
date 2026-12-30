/**
 * An agent orders something for the person for whom it works (FIN-7, #2102): the step of the agent with the real gateway, the list of people and the record
 * on PostgreSQL. The model sees no field for the person and cannot set one, the system gets the person of the run, and without the new lines in the
 * package the model gets the same request, letter by letter.
 */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import type { Action, AgentPackage } from '@nexgile/agent-spec/schema'
import type { JsonObject, ModelRequest } from '../../contracts/index.ts'
import { refundsPackage } from '../../gateway/__tests__/package.ts'
import { type GatewayWorld, gatewayWorld } from '../../gateway/__tests__/world.ts'
import { agentRequests, runAgentStep } from '../index.ts'
import { type Played, calls, PlayedModel, says, services } from './support.ts'

const { requestFor } = agentRequests({ dollarsFor: () => '1.10' })
const ORDER = 'order'
let w: GatewayWorld
let number = 0

/** The refund agent with an order for somebody. `person`: it says for whom it is. */
function packageWith({ person }: { person: boolean }): AgentPackage {
  const pkg = refundsPackage()
  const { input, ...book } = pkg.actions['book-refund']!
  const asked = person ? { askedBy: { type: 'string', title: 'Asked for by', from_person: 'email' } } : {}
  pkg.actions[ORDER] = {
    ...book, id: ORDER, title: 'Order for somebody', undo: null, effect: 'final', limit: { max: 'none', reason: 'Only a test' }, call: { method: 'POST', path: '/refunds' },
    input: { ...input, properties: { ...input.properties, ...asked }, required: [...input.required!, ...Object.keys(asked)] },
  } as unknown as Action
  pkg.agents['refund-agent']!.tools = ['read:get-invoice', `action:${ORDER}`]
  return pkg
}

beforeAll(async () => {
  w = await gatewayWorld()
  await w.people.give('sam', 'employee')
  await w.people.sql`update people set email = id || '@acme.test'`
})
afterAll(() => w?.drop())
beforeEach(() => {
  number += 1
  w.finance.writes.length = 0
})

/** One step of the agent, in a run for this person, and what the model was asked. */
async function step(forPerson: string | null, script: Played[], pkg = packageWith({ person: true })) {
  w.package = pkg
  w.restart()
  const model = new PlayedModel(script)
  const request = requestFor({ pkg, agentId: 'refund-agent', key: 'work', scope: await w.newRun(), workflowId: 'refund', forPerson, input: { wish: 'A lamp' }, observationIds: [], startedAt: '2027-03-01T09:00:00Z' })
  const result = await runAgentStep(request, services(model, w.gateway))
  return { result, asked: model.requests }
}
const order = (more: JsonObject = {}): Played => says('', calls([ORDER, { invoiceId: `p-${number}`, amount: '10.00', ...more }]))
const toolOf = ({ tools }: ModelRequest) => tools!.find(({ name }) => name === ORDER)!
/** What the model hears about its last call. */
const heard = ({ messages }: ModelRequest): string => JSON.stringify(messages.at(-1))

test('the finance system gets the person of the run, and the model neither sees the field nor fills it', async () => {
  const { result, asked } = await step('sam', [order(), says('{}')])
  expect(result).toMatchObject({ kind: 'done' })
  expect(w.finance.writes).toMatchObject([{ input: { invoiceId: `p-${number}`, amount: '10.00', askedBy: 'sam@acme.test' } }])
  expect(asked).toHaveLength(2)
  expect(Object.keys((toolOf(asked[0]!).input as { properties: object }).properties)).toEqual(['invoiceId', 'amount', 'note'])
  expect(toolOf(asked[0]!).description).toContain('The system hears by itself who that is, so never ask for it.')
  expect(JSON.stringify(asked)).not.toMatch(/askedBy|sam@acme/)
})

test('a model that writes somebody else into it is refused, and the right one is sent when it leaves the field out', async () => {
  const hans = 'hans.fremd@acme.test'
  const { asked } = await step('sam', [order({ askedBy: hans }), order({ askedBy: 'sam@acme.test' }), order(), says('{}')])
  for (const request of asked.slice(1, 3)) expect(heard(request)).toContain('askedBy')
  expect(w.finance.writes).toHaveLength(1)
  expect(w.finance.writes).toMatchObject([{ input: { askedBy: 'sam@acme.test' } }])
})

test('a run for nobody sends nothing, and the agent hears why', async () => {
  const { asked } = await step(null, [order(), says('{}')])
  expect(heard(asked[1]!)).toMatch(/nobody|person/)
  expect(w.finance.writes).toEqual([])
})

test('without the new lines the model gets the same request, letter by letter, whoever the person is', async () => {
  const letters = async (person: string | null, known: string | null): Promise<string> => {
    await w.people.sql`update people set email = ${known}, name = ${known ?? 'Sam'} where id = 'sam'`
    const { asked } = await step(person, [says('{}')], packageWith({ person: false }))
    return JSON.stringify(asked.map(({ runId: _, ...request }) => request))
  }
  const nobody = await letters(null, null)
  expect(await letters('sam', 'sam@acme.test')).toBe(nobody)
  expect(await letters('sam', null)).toBe(nobody)
  expect(nobody).not.toMatch(/never ask for it|person for whom/)
  const { asked } = await step('sam', [says('{}')])
  expect(JSON.stringify(asked)).toContain('never ask for it')
})
