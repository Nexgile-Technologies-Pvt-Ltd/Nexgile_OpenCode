/** An agent with a memory (#1773) begins only when the input says whose memory it is: many customers without a number would else share one. */
import { expect, test } from 'bun:test'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { MemoryWorkflows, ScriptedModel } from '../../testing/index.ts'
import { flow } from './made-up.ts'

const MEMORY = { about: 'invoiceId', what: 'What the customer means.', keep: '90d' }
const ANSWER = '{"amount":"40.00","reason":"broken"}'

function withMemory(more = ''): AgentPackage {
  const pkg = flow(`- { id: it, title: It, kind: agent, agent: letter-reader, with: { invoiceId: "\${input.invoiceId}", letter: Please. }${more} }`)
  return { ...pkg, agents: { ...pkg.agents, 'letter-reader': { ...pkg.agents['letter-reader']!, memory: MEMORY } } }
}

test('an empty number fails the step with words that say why, and no model is asked', async () => {
  for (const invoiceId of ['', '  ', '\u200B\u2060']) {
    const model = new ScriptedModel([ANSWER])
    const { result, problem } = await new MemoryWorkflows(withMemory(), { models: model }).run('flow', { invoiceId })
    expect([result, problem]).toMatchObject(['failed', { code: 'input', message: expect.stringContaining('The input of the agent "letter-reader" has nothing in "invoiceId", so nobody can say whose memory it is.') }])
    expect(model.requests).toEqual([])
  }
  expect(await new MemoryWorkflows(withMemory(), { models: new ScriptedModel([ANSWER]) }).run('flow', { invoiceId: 'R-1' })).toMatchObject({ result: 'done' })
})

test('a workflow can go on without the agent then', async () => {
  const { result } = await new MemoryWorkflows(withMemory(', on_failure: continue'), { models: new ScriptedModel([]) }).run('flow', { invoiceId: '' })
  expect(result).toBe('done')
})

test('the number that a helper needs has to stand in the input of the agent that asks it', async () => {
  const pkg = withMemory()
  const reader = pkg.agents['letter-reader']!
  const { memory: _, ...lead } = { ...reader, id: 'lead', tools: [], team: { helpers: [{ agent: 'letter-reader' }], tools: reader.tools } }
  const steps = pkg.workflows.flow!.steps.map((step) => ({ ...step, agent: 'lead' })) as AgentPackage['workflows'][string]['steps']
  const team = { ...pkg, agents: { ...pkg.agents, lead }, workflows: { ...pkg.workflows, flow: { ...pkg.workflows.flow!, steps } } } as AgentPackage
  const { problem } = await new MemoryWorkflows(team, { models: new ScriptedModel([ANSWER]) }).run('flow', { invoiceId: ' ' })
  expect(problem).toMatchObject({ code: 'input', message: expect.stringContaining('whose memory its helper "letter-reader" would have') })
})
