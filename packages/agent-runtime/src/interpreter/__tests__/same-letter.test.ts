/** The letter with which a run begins had come before (#2215, docs/agents/the-same-letter.md): its agents hear what became of it, asked once for each attempt. */
import { expect, test } from 'bun:test'
import { MemoryWorkflows, ScriptedModel } from '../../testing/index.ts'
import type { InterpreterServices, RunStart } from '../index.ts'
import { flow } from './made-up.ts'

const PKG = flow('- { id: it, title: It, kind: agent, agent: letter-reader, with: { invoiceId: R-1, letter: "${input.invoiceId}" } }')
const BEFORE = { runId: 'run-before', at: '2027-03-01T09:02:00.000Z' }

async function hears(letterBefore: RunStart['letterBefore'], of: NonNullable<InterpreterServices['sameLetter']>['of']): Promise<string | null> {
  const model = new ScriptedModel(['{"amount":"40.00","reason":"broken"}'])
  const workflows = new MemoryWorkflows(PKG, { models: model, sameLetter: { of } })
  const { result, problem } = await workflows.play(await workflows.start('flow', { invoiceId: 'R-1' }, { startedBy: { kind: 'event', id: 'refunds.flow.letter' }, ...(letterBefore && { letterBefore }) }))
  expect([problem ?? result, model.requests.length]).toEqual(['done', 1])
  return /# The same letter came before\n\n[^\n]*(?:\n\n- [^\n]*)?/.exec(model.requests[0]!.instructions)?.[0] ?? null
}

test('with the actions by their titles, and nothing when nobody knows that run any more', async () => {
  const [action] = Object.values(PKG.actions)
  const asked: unknown[] = []
  const told = await hears(BEFORE, async (areaId, before) => {
    asked.push([areaId, before])
    return { at: before.at, state: 'done', endedAt: null, did: [{ action: action!.id, state: 'done' }, { action: 'gone-since', state: 'unknown' }] }
  })
  expect(asked).toEqual([['finance', BEFORE]])
  expect(told).toEndWith(`The work that began with it was finished. This was done in it:\n\n- ${action!.title}: it was done.`)
  expect(await hears(BEFORE, async () => null)).toBeNull()
  // a run that began with a letter of its own asks nobody
  expect(await hears(undefined, () => Promise.reject(new Error('Nobody asks')))).toBeNull()
})
