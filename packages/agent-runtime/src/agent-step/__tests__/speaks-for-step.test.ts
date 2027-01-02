/** "I am writing for my mother" (#2215, docs/agents/for-somebody-else.md): what the agent hears from the beginning. */
import { expect, test } from 'bun:test'
import type { Json, ModelRequest } from '../../contracts/index.ts'
import { type AgentStepRequest, runAgentStep } from '../index.ts'
import { PlayedModel, says, services, stepRequest } from './support.ts'

const SAYS = 'I am writing for my mother, she is 84. Which invoices of hers are still open?'
const HEADING = '# Who writes'
const OPEN = { isPublic: { proof: true, handsOver: false } }

async function toldOf(change: Partial<AgentStepRequest>, more: Partial<AgentStepRequest['agent']> = {}, answer = 'done'): Promise<string> {
  const model = new PlayedModel([says(answer)])
  const request = stepRequest({ outputSchema: { type: 'string' }, ...more })
  const result = await runAgentStep({ ...request, ...change }, services(model))
  if (result.kind !== 'done') throw new Error(JSON.stringify(result))
  return (model.requests[0] as ModelRequest).instructions
}
const talk = (text: string, more: Partial<AgentStepRequest['agent']> = {}, history: string[] = []) =>
  toldOf({ chat: { history: history.map((one) => ({ by: 'person', text: one, sentAt: '2027-01-04T08:00:00Z' })), sources: [], text, sentAt: '2027-01-04T09:00:00Z', answersTheirs: [] } as unknown as NonNullable<AgentStepRequest['chat']> }, more)
const letter = (text: string, more: object = {}) => toldOf({ input: { mail: { from: 'Ben Weber <ben@post.test>', subject: 'Invoices', text }, ...more } as Json as AgentStepRequest['input'] }, {}, '"done"')

test('a letter with which a run began: it tells nothing out of the records, changes nothing, and asks for a proof', async () => {
  const told = await letter(SAYS)
  expect(told).toContain(`${HEADING}\n\nA letter that you work on is written for somebody else: whoever writes is not the customer whom it is about.`)
  expect(told).toContain('Look first whether a record of this customer says that they may')
  expect(told).toContain('tell them nothing that stands in the records about the customer, also not whether they are one, and change nothing for them.')
  expect(told).not.toContain('They write that they may.')
})

test('what it says of a power of attorney', async () => {
  expect(await letter(`${SAYS} I have power of attorney.`)).toContain('They write that they may. Nobody has looked at that')
})

test('a letter of whom it is about', async () => {
  expect(await letter('My lamp is broken. Which invoices are still open?')).not.toContain(HEADING)
})

test('a visitor: what a tool shows here it shows after the proof of the company, and what they write is none', async () => {
  const told = await talk(SAYS, OPEN)
  expect(told).toContain(`${HEADING}\n\nThe person who writes here speaks for somebody else. What a tool shows you about that other person here, it shows only after the proof that the company asks for, so you may tell it.`)
  expect(told).not.toContain('change nothing for them')
  expect(await talk('So which ones are open?', OPEN, [SAYS])).toContain(HEADING)
  expect(await talk('Which of my invoices are open?', OPEN)).not.toContain(HEADING)
})

test('a colleague with an account asks about customers all day', async () => {
  expect(await talk(SAYS)).not.toContain(HEADING)
})
