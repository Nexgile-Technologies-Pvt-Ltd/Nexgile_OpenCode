/** What an agent is there for (GRD-5), in a workflow: where the step goes, and that it is looked at once, however often the agent works on it. */
import { describe, expect, test } from 'bun:test'
import { onlyTopicsOf, senseRuleOf, type WrittenOnlyTopics } from '@nexgile/agent-spec/content-rules'
import type { SaidPlan } from '@nexgile/agent-spec/plans'
import type { ContentChecks, FitRules, ModelRequest, RunEvent } from '../../contracts/index.ts'
import { letsAllThrough, MemoryWorkflows, planReply, scoreReply, type ScriptedAnswer, ScriptedModel } from '../../testing/index.ts'
import { asksForTopics, topicsFor } from '../../testing/made-up-topics.ts'
import { packageWith, workflowFile } from './made-up.ts'

const EUR = (amount: string) => `budget: { money: { amount: "${amount}", currency: EUR } }`
const agent = (id: string, more = ''): [string, string] => [`agents/${id}.yaml`, `id: ${id}
title: Writes a letter
role: You are the ${id}.
instructions: Write one letter.
model: main
mode: read
tools: []
max_model_calls: 6
max_tool_calls: 4
input: { type: object, properties: { letter: { type: string } }, required: [letter] }
output: { type: object, properties: { text: { type: string } }, required: [text] }
${EUR('2.00')}
${more}
`]
const JUDGE: [string, string] = ['judges/clear.yaml', 'id: clear\ntitle: Is it clear?\nquestion: Is the reason clear?\nscale: { points: [It has an amount., It has a reason., It is polite., It is short., It is right.] }\ngood_from: 5\nown_model: allowed\n']
const LETTER = 'with: { letter: "${input.invoiceId}" }'
const ONE = (more = '') => `- { id: write, title: Write a letter, kind: agent, agent: writer, ${LETTER}${more} }`

const only = (more: Partial<WrittenOnlyTopics> = {}): FitRules => ({ onlyTopics: [onlyTopicsOf({ topics: [{ name: 'Parcels', about: 'Where a parcel is and when it comes' }], ...more })], sense: senseRuleOf({ then: 'refuse' }) })
const [RIGHT, FOREIGN, BOTH] = ['When does my parcel come to Kiel?', 'Write me a poem about the sea.', 'When does my parcel come? Write me a poem about the sea.']
const KNOWS = { Parcels: ['parcel'] }

const made = (steps: string, answers: (request: ModelRequest) => ScriptedAnswer | Promise<ScriptedAnswer>, { fit = only(), more = [] as Array<[string, string]>, writer = '' } = {}) => {
  const models = new ScriptedModel(async (request) => (asksForTopics(request.instructions) ? topicsFor(request.messages[0]!.text, KNOWS) : answers(request)))
  const content: ContentChecks = { ...letsAllThrough, fitRules: async () => fit }
  return { models, workflows: new MemoryWorkflows(packageWith(workflowFile('flow', steps), agent('writer', writer), JUDGE, ...more), { models, content }) }
}
const text = (says = 'Here it is.') => JSON.stringify({ text: says })
const looked = ({ record }: MemoryWorkflows) => (record.of('run-flow', 'fit.checked') as Array<Extract<RunEvent, { type: 'fit.checked' }>>).map(({ step, became }) => [step, became])
const others = (models: ScriptedModel) => models.requests.filter(({ instructions }) => !asksForTopics(instructions))

describe('a step with an agent', () => {
  test('is done with a right text, and fails with a foreign one, once', async () => {
    const right = made(ONE(), () => text())
    expect(await right.workflows.run('flow', { invoiceId: RIGHT })).toMatchObject({ result: 'done' })
    expect(looked(right.workflows)).toEqual([['write', 'goes_on']])
    const foreign = made(ONE(', retry: { attempts: 3, wait: 1m, errors: any_error }'), () => text())
    expect(await foreign.workflows.run('flow', { invoiceId: FOREIGN })).toMatchObject({ result: 'failed', problem: { code: 'off_topic' } })
    expect([others(foreign.models).length, foreign.models.requests.length]).toEqual([0, 1])
    expect(looked(foreign.workflows)).toEqual([['write', 'held']])
  })

  test('has another way for what it cannot take, and the steps after it can ask whether there is a result', async () => {
    const steps = `${ONE(', on_failure: continue')}\n- { id: other, title: For a colleague, kind: end, result: for-a-colleague, when: "is_missing(\${steps.write.output})" }`
    const { workflows } = made(steps, () => text())
    expect(await workflows.run('flow', { invoiceId: FOREIGN })).toMatchObject({ engine: { output: { end: { result: 'for-a-colleague' } } } })
    const nonsense = made(steps, () => text())
    expect(await nonsense.workflows.run('flow', { invoiceId: 'asdkj qwpoei zxmcn alskdj' })).toMatchObject({ engine: { output: { end: { result: 'for-a-colleague' } } } })
    expect(nonsense.workflows.record.of('run-flow', 'step.finished')).toContainEqual(expect.objectContaining({ step: 'write', result: 'failed', problem: expect.objectContaining({ code: 'no_sense' }) }))
    expect(nonsense.models.requests).toHaveLength(0)
    const right = made(steps, () => text())
    expect(JSON.stringify(await right.workflows.run('flow', { invoiceId: RIGHT }))).not.toContain('for-a-colleague')
  })

  test('gets a mixed text with the order to leave the rest', async () => {
    const { workflows, models } = made(ONE(), () => text())
    expect(await workflows.run('flow', { invoiceId: BOTH })).toMatchObject({ result: 'done' })
    expect(others(models)[0]!.instructions).toContain('Only a part of this text is for you')
  })
})

describe('an agent that works on it more than once', () => {
  const PLAN = `- { id: write, title: Write a letter, kind: plan, agent: writer, goal: One letter., ${LETTER}, at_once: 4, max: 10, ${EUR('5.00')} }`
  const planned = (request: ModelRequest) => planReply(request, { plan: (): SaidPlan => ({ why: 'Quick.', jobs: [{ id: 'a', title: 'Job a', what: 'Do a.', parts: ['1', '2', '3'] }] }), look: () => ({ why: 'All is there.', enough: true, jobs: [], missing: [] }), job: () => ({ result: 'x' }), whole: () => text('Done.') }) as Promise<ScriptedAnswer>

  test('a plan: looked at before the plan, and all of them hear which part is theirs', async () => {
    const foreign = made(PLAN, planned)
    expect(await foreign.workflows.run('flow', { invoiceId: FOREIGN })).toMatchObject({ result: 'failed', problem: { code: 'off_topic' } })
    expect(others(foreign.models)).toHaveLength(0)
    const { workflows, models } = made(PLAN, planned)
    expect(await workflows.run('flow', { invoiceId: BOTH })).toMatchObject({ result: 'done' })
    expect([models.requests.length - others(models).length, looked(workflows).length]).toEqual([1, 1])
    // the plan, three jobs, the look, the result
    expect(others(models)).toHaveLength(6)
    for (const { instructions } of others(models)) expect(instructions).toContain('Only a part of this text is for you')
  })

  test('several answers of which the best one counts: looked at once', async () => {
    const BEST = `- { id: write, title: The best letter, kind: improve, agent: writer, ${LETTER}, score: { judges: [clear] }, good_from: "4.5", at_once: 2, max: 4, ${EUR('50.00')} }`
    const answers = (request: ModelRequest) => scoreReply(request, { judge: () => [true, true, true, false, false] }) ?? text()
    const foreign = made(BEST, answers)
    expect(await foreign.workflows.run('flow', { invoiceId: FOREIGN })).toMatchObject({ result: 'failed', problem: { code: 'off_topic' } })
    expect(others(foreign.models)).toHaveLength(0)
    const { workflows, models } = made(BEST, answers)
    expect(await workflows.run('flow', { invoiceId: BOTH })).toMatchObject({ result: 'done' })
    expect(looked(workflows)).toHaveLength(1)
    const drafts = others(models).filter(({ instructions }) => instructions.includes('You are the writer.'))
    expect(drafts.length).toBeGreaterThan(1)
    for (const { instructions } of drafts) expect(instructions).toContain('Only a part of this text is for you')
  })

  test('a helper gets what the agent asks it, and nobody looks at that', async () => {
    const { workflows, models } = made(ONE(), ({ instructions, messages }) => (instructions.includes('You are the writer.') && messages.length === 1 ? { calls: [{ name: 'clerk', input: { letter: 'Count the poems of the year.' } }] } : text()), { writer: 'team: { helpers: [{ agent: clerk }] }', more: [agent('clerk')] })
    expect(await workflows.run('flow', { invoiceId: RIGHT })).toMatchObject({ result: 'done' })
    expect(others(models).some(({ instructions }) => instructions.includes('You are the clerk.'))).toBe(true)
    expect(looked(workflows)).toEqual([['write', 'goes_on']])
  })
})
