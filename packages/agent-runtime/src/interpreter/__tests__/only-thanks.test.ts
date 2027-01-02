/** A letter that says nothing but thanks begins a run (#2215, docs/agents/only-thanks.md): its agents hear that nobody asks for anything. */
import { expect, test } from 'bun:test'
import { MemoryWorkflows, ScriptedModel } from '../../testing/index.ts'
import type { RunStart } from '../index.ts'
import { flow } from './made-up.ts'

// the made-up workflow has no field of its own for a letter
const PKG = flow('- { id: it, title: It, kind: agent, agent: letter-reader, with: { invoiceId: R-1, letter: "${input.invoiceId}" } }')
const BY_LETTER = { kind: 'event', id: 'refunds.flow.letter' } as const

async function hears(letter: string, startedBy: RunStart['startedBy'] = BY_LETTER): Promise<boolean> {
  const model = new ScriptedModel(['{"amount":"40.00","reason":"broken"}'])
  const workflows = new MemoryWorkflows(PKG, { models: model })
  const { result, problem } = await workflows.play(await workflows.start('flow', { invoiceId: letter }, { startedBy }))
  expect([problem ?? result, model.requests.length]).toEqual(['done', 1])
  return model.requests[0]!.instructions.includes('# Nobody asks for anything')
}

test('only then, and only when a letter has come: what a person types or a program hands over has a reason', async () => {
  const thanks = 'Thank you so much for your quick help!'
  expect(await hears(thanks)).toBe(true)
  expect(await hears('Thank you! And when does it come?')).toBe(false)
  expect(await hears(thanks, { kind: 'person', id: 'mia' })).toBe(false)
  expect(await hears(thanks, { kind: 'api', id: 'key-1' })).toBe(false)
})
