/** An agent hears that the letter with which its run began says nothing but thanks (#2215, docs/agents/only-thanks.md). */
import { expect, test } from 'bun:test'
import { type AgentStepRequest, runAgentStep } from '../index.ts'
import { ABOUT_THANKS } from '../prompt.ts'
import { PlayedGateway, PlayedModel, says, services, stepRequest } from './support.ts'

async function instructionsFor(more: Partial<AgentStepRequest>): Promise<string> {
  const model = new PlayedModel([says('"You are welcome."')])
  const result = await runAgentStep({ ...stepRequest({ tools: [], outputSchema: { type: 'string' } }), ...more }, services(model, new PlayedGateway({})))
  expect(result).toMatchObject({ kind: 'done', output: 'You are welcome.' })
  return model.requests[0]!.instructions
}

test('it stands below its instructions once, and only when the letter says nothing else', async () => {
  const [told, usual] = [await instructionsFor({ onlyThanks: true }), await instructionsFor({})]
  expect([told.split(ABOUT_THANKS).length, usual.includes('Nobody asks for anything')]).toEqual([2, false])
  expect(told.replace(`\n\n${ABOUT_THANKS}`, '')).toBe(usual)
})
