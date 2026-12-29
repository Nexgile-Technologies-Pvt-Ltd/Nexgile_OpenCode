/** What goes to a model that judges real work keeps to the rules of that run: also to those that its package brings (SAF-1). */
import { expect, test } from 'bun:test'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { ContentRequest } from '../../contracts/index.ts'
import { packageWith } from '../../interpreter/__tests__/made-up.ts'
import { ScriptedModel, verdictsFor } from '../../testing/index.ts'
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

test('how many sentences rest on a source: the judge hears what was given and read, checked by the rules first, and says a share', async () => {
  const EXAMPLE = packageWith()
  const model = new ScriptedModel(({ messages: [first] }) => verdictsFor((first as { text: string }).text, { '[person 1': 'amount: EUR 120.00', 'The money': null }))
  const places: unknown[] = []
  const options = {
    areaId: 'finance', caseId: 'case-1', runId: 'run-1', agent: 'writer', workflow: 'chat:writer', modelOf: () => 'made-up', models: model,
    content: {
      // the rules hide a name in all of it, as they do for every other model
      check: async (request: ContentRequest) => (places.push(request.place), { verdict: 'pass', value: JSON.parse(JSON.stringify(request.value).replaceAll('Mia Berg', '[person 1 kfzqt]')) }),
      reveal: async ({ value }: { value: unknown }) => ({ value, revealed: [] }),
    },
  } as unknown as JudgeWorkOptions
  const answer = 'Mia Berg gets the EUR 120.00 back. The money is there soon.'
  const talk = [{ by: 'person', text: 'I am Mia Berg. Where is my money?' }]
  // what the agent has said before stands in the talk, and is no source
  const sides = { shown: { input: { talk: [...talk, { by: 'agent', text: 'The money is there soon.' }] }, given: { talk }, output: answer }, output: answer }
  const evidence = {
    steps: {}, agents: [{ step: 'chat', agent: 'writer', input: sides.shown.input, output: answer }], models: new Set(),
    tools: [{ agent: 'writer', tool: 'get-refund', input: { of: 'Mia Berg' }, output: { person: 'Mia Berg', amount: 'EUR 120.00' } }],
  }
  const work = { agent: sides, workflow: null, evidence, files: new Map() } as unknown as WorkOfAgent
  const said = await judgeWork({ ...EXAMPLE, judges: {}, agents: { writer: { ...EXAMPLE.agents['letter-reader']!, id: 'writer', knows: [] } } } as AgentPackage, { ready: 'rests-on-sources', version: 2 } as never, work, options, new AbortController().signal)
  expect(said).toMatchObject({ title: 'Rests on its sources', result: 50, least: 0, most: 100, goodFrom: 90, problem: null, reason: expect.stringContaining('1 of 2 sentences rests on a source. No source says "The money is there soon."') })
  expect(places).toEqual(['to_model'])
  const { text } = model.requests[0]!.messages[0] as { text: string }
  // the last sentence stands in the whole answer and in the list of its sentences, and in no source
  expect([text.includes('Mia Berg'), text.includes('[person 1 kfzqt] gets the EUR 120.00 back.'), text.split('The money is there soon.').length - 1]).toEqual([false, true, 2])
})
