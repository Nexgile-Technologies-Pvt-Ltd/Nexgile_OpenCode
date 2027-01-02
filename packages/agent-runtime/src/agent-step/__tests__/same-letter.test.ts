/** An agent hears that the letter with which its run began had come before, and what became of it then (#2215, docs/agents/the-same-letter.md). */
import { expect, test } from 'bun:test'
import type { SameLetter } from '../../came-again/index.ts'
import { type AgentStepRequest, runAgentStep } from '../index.ts'
import { aboutSameLetter } from '../prompt.ts'
import { PlayedGateway, PlayedModel, says, services, stepRequest } from './support.ts'

const BEFORE: SameLetter = { at: '2027-03-01T09:02:00.000Z', state: 'done', endedAt: '2027-03-01T10:15:00.000Z', did: [{ action: 'Answer the customer', state: 'done' }, { action: 'Pay back', state: 'refused' }] }

async function instructionsFor(more: Partial<AgentStepRequest>): Promise<string> {
  const model = new PlayedModel([says('"It is on its way."')])
  const result = await runAgentStep({ ...stepRequest({ tools: [], outputSchema: { type: 'string' } }), ...more }, services(model, new PlayedGateway({})))
  expect(result).toMatchObject({ kind: 'done', output: 'It is on its way.' })
  return model.requests[0]!.instructions
}

test('it stands below its instructions once, and only when it came before', async () => {
  const [told, usual] = [await instructionsFor({ sameLetter: BEFORE }), await instructionsFor({})]
  const { timeZone } = stepRequest({ tools: [], outputSchema: { type: 'string' } }).time
  expect(told.replace(`\n\n${aboutSameLetter(BEFORE, timeZone)}`, '')).toBe(usual)
  expect(usual).not.toContain('The same letter came before')
})

test('with what became of it, by the clock of the workflow', () => {
  expect(aboutSameLetter(BEFORE, 'Europe/Berlin')).toBe(`# The same letter came before

What this work began with had come before, word for word and from the same person. It was written on Monday, 1 March 2027 at 10:02 then. The work that began with it was finished, on Monday, 1 March 2027 at 11:15. This was done in it:

- Answer the customer: it was done.
- Pay back: a person has refused it.

Do nothing a second time only because the letter is here again. Find out first how far it is: what was done stands in the systems that you can read. Whoever sends the same letter again has often not seen an answer, or still waits for something. So say how it stands, and do what is still missing.`)
  const say = (more: Partial<SameLetter>): string => /The work that began with it [^\n]*/.exec(aboutSameLetter({ ...BEFORE, did: [], ...more }, 'UTC'))![0]
  expect([say({ state: 'open', endedAt: null }), say({ state: 'failed' }), say({ state: 'canceled' }), say({ state: 'overdue' })]).toEqual([
    'The work that began with it is not over yet. Nothing was done in another system in it, and nothing was sent.',
    'The work that began with it broke off because something went wrong, on Monday, 1 March 2027 at 10:15. Nothing was done in another system in it, and nothing was sent.',
    'The work that began with it was canceled by somebody, on Monday, 1 March 2027 at 10:15. Nothing was done in another system in it, and nothing was sent.',
    'The work that began with it broke off because it took too long, on Monday, 1 March 2027 at 10:15. Nothing was done in another system in it, and nothing was sent.',
  ])
})
