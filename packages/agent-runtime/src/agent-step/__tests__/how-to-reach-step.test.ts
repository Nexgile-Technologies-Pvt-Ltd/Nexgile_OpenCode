/** "Please do not call me" (#2215, docs/agents/how-to-reach.md): what the agent hears from the beginning. */
import { expect, test } from 'bun:test'
import type { Json, ModelRequest } from '../../contracts/index.ts'
import { type AgentStepRequest, runAgentStep } from '../index.ts'
import { PlayedModel, says, services, stepRequest } from './support.ts'

const SAYS = 'My lamp flickers. Please do not call me, I am at work.'
const HEADING = '# How they want to be reached'
const OPEN = { isPublic: { proof: true, handsOver: false } }

async function toldOf(change: Partial<AgentStepRequest>, more: Partial<AgentStepRequest['agent']> = {}, answer = 'done'): Promise<string> {
  const model = new PlayedModel([says(answer)])
  const result = await runAgentStep({ ...stepRequest({ outputSchema: { type: 'string' }, ...more }), ...change }, services(model))
  if (result.kind !== 'done') throw new Error(JSON.stringify(result))
  return (model.requests[0] as ModelRequest).instructions
}
const talk = (text: string, more: Partial<AgentStepRequest['agent']> = {}, history: string[] = []) =>
  toldOf({ chat: { history: history.map((one) => ({ by: 'person', text: one, sentAt: '2027-01-04T08:00:00Z' })), sources: [], text, sentAt: '2027-01-04T09:00:00Z', answersTheirs: [] } as unknown as NonNullable<AgentStepRequest['chat']> }, more)
const letter = (text: string) => toldOf({ input: { mail: { from: 'Anna Miller <anna@one.test>', subject: 'My lamp', text } } as Json as AgentStepRequest['input'] }, {}, '"done"')

test('a letter with which a run began: what they want, and no word of the letter', async () => {
  const told = await letter(SAYS)
  expect(told).toContain(`${HEADING}\n\nIn a letter that you work on, its writer says how they want to be reached: do not call them.`)
  expect(told).toContain('When they have to hear something and no other way is left, a person decides.')
  expect(told).not.toContain('I am at work')
  expect(await letter('My lamp flickers. Please call me.')).not.toContain(HEADING)
})

test('a visitor, also when they have said it before', async () => {
  expect(await talk(SAYS, OPEN)).toContain(`${HEADING}\n\nThe person writes how they want to be reached: do not call them.`)
  expect(await talk('So when does it come?', OPEN, [SAYS])).toContain(HEADING)
  expect(await talk('When does my lamp come?', OPEN)).not.toContain(HEADING)
})

test('a colleague with an account speaks of others all day', async () => expect(await talk(SAYS)).not.toContain(HEADING))

test('whoever wants a person: in a letter the answer is left for one, and a visitor hears how they reach one', async () => {
  const wants = 'I have written three times. Please let a person answer me!'
  const told = await letter(wants)
  expect(told).toContain(`${HEADING}\n\nWhoever has written a letter that you work on wants to hear from a person, and from no program.`)
  expect(told).not.toContain('three times')
  expect(await talk('I want to talk to a human.', OPEN)).toContain(`${HEADING}\n\nThe person in this conversation wants to speak with a person, and with no program.`)
  // a colleague who works with the agent speaks of a customer
  expect(await talk('I want to talk to a human.')).not.toContain(HEADING)
})
