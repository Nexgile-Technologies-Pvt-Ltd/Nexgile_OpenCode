/** What goes to a model that judges real work keeps to the rules of that run: also to those that its package brings (SAF-1). */
import { expect, test } from 'bun:test'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { ContentRequest } from '../../contracts/index.ts'
import { type JudgeWorkOptions, judgeWork } from '../judge-work.ts'
import type { WorkOfAgent } from '../work-of-run.ts'

test('a text that the rules of the run keep from models is judged by none, and the check hears which run it is', async () => {
  const asked: ContentRequest[] = []
  let calls = 0
  const options = {
    areaId: 'finance', caseId: 'case-1', runId: 'run-1', agent: 'writer', workflow: 'letters', modelOf: () => 'made-up',
    models: { call: async () => (calls++, Promise.reject(new Error('nobody asks'))) },
    content: {
      check: async (request: ContentRequest) => (asked.push(request), { verdict: 'refuse', value: request.value }),
      reveal: async ({ value }: { value: unknown }) => ({ value, revealed: [] }),
    },
  } as unknown as JudgeWorkOptions
  const sides = { shown: { input: 'A letter', output: 'Dear customer, thank you.' }, output: 'Dear customer, thank you.' }
  const work = { agent: sides, workflow: sides, evidence: { steps: {}, agents: [{ step: 'write', agent: 'writer', input: 'A letter', output: sides.output }], tools: [], models: new Set() }, files: new Map() } as unknown as WorkOfAgent
  const said = await judgeWork({ judges: {}, manifest: { name: 'post' }, agents: {}, workflows: {} } as unknown as AgentPackage, { ready: 'answers-question', version: 1 } as never, work, options, new AbortController().signal)
  expect(asked).toEqual([expect.objectContaining({ areaId: 'finance', caseId: 'case-1', about: { run: 'run-1' }, place: 'to_model' })])
  expect([said.result, said.problem, calls]).toEqual([null, 'refused_by_rules', 0])
})
