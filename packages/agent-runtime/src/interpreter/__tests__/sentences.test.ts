/** Sentences that need a source (SAF-5), in a workflow: who says so, what stands around the model that judges, and what a step makes of several answers. */
import { describe, expect, test } from 'bun:test'
import { type Knows, verdictsFor } from '../../testing/made-up-verdicts.ts'
import { INSTRUCTIONS } from '../../claims/index.ts'
import type { Json, ModelRequest, RunEvent } from '../../contracts/index.ts'
import { letsAllThrough, MemoryWorkflows, type MemoryWorkflowsOptions, scoreReply, type ScriptedAnswer, ScriptedModel } from '../../testing/index.ts'
import { packageWith, workflowFile } from './made-up.ts'

const writer = (more = ''): [string, string] => ['agents/writer.yaml', `id: writer
title: Writes a letter
role: You write letters.
instructions: Write one letter.
model: main
mode: read
tools: []
max_model_calls: 5
max_tool_calls: 0
input: { type: object, properties: { letter: { type: string } }, required: [letter] }
output: { type: object, properties: { text: { type: string } }, required: [text] }
budget: { money: { amount: "2.00", currency: EUR } }
${more}
`]
const PERSON = 'sources: { every_sentence: true, model: small }'
const JUDGE: [string, string] = ['judges/clear.yaml', 'id: clear\ntitle: Is it clear?\nquestion: Is the reason clear?\nscale: { points: [It has an amount., It has a reason., It is polite., It is short., It is right.] }\ngood_from: 5\nown_model: allowed\n']
const ONE = (more = '') => `- { id: write, title: Write a letter, kind: agent, agent: writer, with: { letter: "\${input.invoiceId}" }${more} }`
const BEST = (more = 'at_once: 1, max: 2') => `- { id: write, title: The best letter, kind: improve, agent: writer, with: { letter: "\${input.invoiceId}" }, score: { judges: [clear] }, good_from: "4.5", ${more}, budget: { money: { amount: "50.00", currency: EUR } } }`

const LETTER = 'My parcel never came. I live in Kiel.'
const [GOOD, BAD] = ['Your parcel never came.', 'The money is there within two days.']
const KNOWS: Knows = { 'Your parcel': 'My parcel never came', 'You live': 'I live in Kiel', 'The money': null }
const isAsked = ({ instructions }: ModelRequest) => instructions === INSTRUCTIONS
const made = (steps: string, writes: (request: ModelRequest) => ScriptedAnswer, { agent = PERSON, ...options }: Partial<MemoryWorkflowsOptions> & { agent?: string } = {}) => {
  const models = new ScriptedModel((request) => (isAsked(request) ? verdictsFor(request.messages[0]!.text, KNOWS) : (scoreReply(request, { judge: (answer) => Array.from({ length: 5 }, (_, index) => index < (answer.includes('Kiel') ? 4 : 3)) }) ?? writes(request))))
  return { models, workflows: new MemoryWorkflows(packageWith(workflowFile('flow', steps), writer(agent), JUDGE), { models, ...options }) }
}
const text = (...sentences: string[]) => JSON.stringify({ text: sentences.join(' ') })
const checked = ({ record }: MemoryWorkflows) => (record.of('run-flow', 'sentences.checked') as Array<Extract<RunEvent, { type: 'sentences.checked' }>>).map(({ step, answer, percent, became, person }) => [step, answer, percent, became, person])
const says = (answer: Json) => async ({ questions }: MemoryWorkflows) => {
  const [question] = questions.open
  if (question) await questions.answer({ areaId: 'finance', questionId: question.questionId, person: 'lea', answer: answer as never })
  return question !== undefined
}
const INPUT = { invoiceId: LETTER }
const output = ({ record }: MemoryWorkflows) => record.of('run-flow', 'step.finished').find((event) => event.step === 'write')?.output

describe('a step whose answer needs sources', () => {
  test('waits for a person, and the step gets what that person has left of the answer', async () => {
    const { workflows } = made(ONE(), () => text(GOOD, BAD))
    expect(await workflows.run('flow', INPUT, says({ answer: 'without' }))).toMatchObject({ result: 'done' })
    expect(output(workflows)).toEqual({ text: GOOD })
    expect(checked(workflows)).toEqual([['write', 1, 50, 'asks', null], ['write', 1, 100, 'taken_out', 'lea']])
  })

  test('the person says no: the step fails for good, and is not tried again', async () => {
    const { workflows, models } = made(ONE(', retry: { attempts: 3, wait: 1m, errors: any_error }'), () => text(GOOD, BAD))
    expect(await workflows.run('flow', INPUT, says({ answer: 'stop' }))).toMatchObject({ result: 'failed', problem: { code: 'not_sourced' } })
    expect(models.requests.filter((request) => !isAsked(request))).toHaveLength(1)
  })

  test('what the step says holds in place of what the agent says', async () => {
    const saying = async (step: string, agent: string) => {
      const { workflows } = made(ONE(step), () => text(GOOD, BAD), { agent })
      expect(await workflows.run('flow', INPUT, says({ answer: 'go' }))).toMatchObject({ result: 'done' })
      return checked(workflows).map(([, , , became]) => became)
    }
    expect(await saying(', sources: { every_sentence: true, below: say_so }', PERSON)).toEqual(['said'])
    expect(await saying(', sources: { every_sentence: false }', PERSON)).toEqual([])
    expect(await saying(', sources: { every_sentence: true, least: "0.5" }', PERSON)).toEqual(['enough'])
    expect(await saying(', sources: { every_sentence: true }', '')).toEqual(['asks', 'let_go'])
    expect(await saying('', '')).toEqual([])
  })

  test('the model of the step judges, or that of the agent', async () => {
    const roles = async (agent: string) => {
      const { workflows, models } = made(ONE(), () => text(GOOD), { agent })
      await workflows.run('flow', INPUT)
      return models.requests.filter(isAsked).map(({ role }) => role)
    }
    expect([await roles(PERSON), await roles('sources: { every_sentence: true }')]).toEqual([['small'], ['main']])
  })
})

describe('around the question to the model that judges stands what stands around every other one', () => {
  test('the record has the call, with its cost', async () => {
    const { workflows } = made(ONE(), () => text(GOOD))
    await workflows.run('flow', INPUT)
    const calls = workflows.record.events.filter(({ event }) => event.type === 'model.called').map(({ actor, event }) => [actor, (event as Extract<RunEvent, { type: 'model.called' }>).step, (event as Extract<RunEvent, { type: 'model.called' }>).role])
    expect(calls).toEqual([[{ kind: 'agent', id: 'writer' }, 'write', 'main'], [{ kind: 'agent', id: 'writer' }, 'write', 'small']])
  })

  test('the rules of the area see it, and what they hide is hidden there', async () => {
    const { workflows, models } = made(ONE(), () => text('You live in Kiel.'), {
      content: { check: async (asked) => ({ ...(await letsAllThrough.check(asked)), value: asked.place === 'to_model' ? JSON.parse(JSON.stringify(asked.value).replaceAll('Kiel', '[place 1 x]')) : asked.value }) },
    })
    await workflows.run('flow', INPUT, says({ answer: 'go' }))
    expect(models.requests.filter(isAsked)).toHaveLength(1)
    for (const { messages } of models.requests) expect(JSON.stringify(messages)).not.toContain('Kiel')
  })

  test('what may go to no model does not go to this one: the step does what the package says for no answer', async () => {
    const { workflows, models } = made(ONE(), () => text(GOOD), {
      content: { check: async (asked) => ({ ...(await letsAllThrough.check(asked)), verdict: asked.place === 'to_model' && JSON.stringify(asked.value).includes('The sentences of it') ? 'refuse' : 'pass' }) },
    })
    expect(await workflows.run('flow', INPUT, says({ answer: 'go' }))).toMatchObject({ result: 'done' })
    expect(models.requests.filter(isAsked)).toHaveLength(0)
    expect(checked(workflows)).toEqual([['write', 1, 0, 'asks', null], ['write', 1, 0, 'let_go', 'lea']])
  })

  test('a stop holds it', async () => {
    let calls = 0
    const { workflows, models } = made(ONE(), () => (calls++, text(GOOD)), { stops: { covering: async () => (calls > 0 && isStopped ? ({ stopId: 'stop-1' } as never) : null) } })
    let isStopped = true
    await workflows.start('flow', INPUT)
    await workflows.engine.quiet()
    expect([calls, models.requests.filter(isAsked).length]).toEqual([1, 0])
    isStopped = false
    await workflows.engine.signal({ runId: 'run-flow', name: 'stop:stop-1', signalId: 'over', value: null })
    expect(await workflows.play('run-flow', async () => false)).toMatchObject({ result: 'done' })
    expect(models.requests.filter(isAsked)).toHaveLength(1)
  })
})

describe('of several answers, only the best one is asked about', () => {
  const draft = ({ messages }: ModelRequest) => Number(/This is answer (\d+) of at most/.exec(messages[0]!.text)![1])
  /** The second one is better. */
  const writes = (request: ModelRequest) => (draft(request) === 1 ? text(GOOD, BAD) : text(GOOD, 'You live in Kiel.', BAD))

  test('and once, after the others are made', async () => {
    const { workflows } = made(BEST(), writes)
    expect(await workflows.run('flow', INPUT, says({ answer: 'without' }))).toMatchObject({ result: 'done' })
    expect(output(workflows)).toMatchObject({ best: { text: `${GOOD} You live in Kiel.` }, score: '4', stopped: 'most' })
    expect(checked(workflows)).toEqual([['write/attempt-1', 1, 50, 'said', null], ['write/attempt-2', 1, 67, 'said', null], ['write/attempt-2', 1, 67, 'asks', null], ['write/attempt-2', 1, 100, 'taken_out', 'lea']])
    expect(workflows.questions.asked).toHaveLength(1)
  })

  test('nobody lets it go: no answer goes on', async () => {
    const { workflows } = made(BEST(), writes)
    expect(await workflows.run('flow', INPUT, says({ answer: 'stop' }))).toMatchObject({ result: 'failed', problem: { code: 'not_sourced' } })
  })

  test('nobody is asked when it has its sources, or when the package only wants it said', async () => {
    for (const [agent, all] of [[PERSON, () => text(GOOD)], ['sources: { every_sentence: true, below: say_so, model: small }', writes]] as const) {
      const { workflows } = made(BEST(), all, { agent })
      expect(await workflows.run('flow', INPUT)).toMatchObject({ result: 'done' })
      expect(workflows.questions.asked).toEqual([])
    }
  })

  test('with try_again, each one is written anew once, and then a person hears of the best one', async () => {
    const { workflows } = made(BEST(), writes, { agent: 'sources: { every_sentence: true, below: try_again, model: small }' })
    expect(await workflows.run('flow', INPUT, says({ answer: 'go' }))).toMatchObject({ result: 'done' })
    expect(checked(workflows).map(([step, answer, , became]) => [step, answer, became])).toEqual([
      ['write/attempt-1', 1, 'again'], ['write/attempt-1', 2, 'said'], ['write/attempt-2', 1, 'again'], ['write/attempt-2', 2, 'said'], ['write/attempt-2', 2, 'asks'], ['write/attempt-2', 2, 'let_go'],
    ])
  })
})
