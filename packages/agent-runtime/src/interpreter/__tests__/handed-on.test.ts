/** What a step hands on to an agent, to a workflow or to the person who decides a rule: it has to fit, as the input of whoever starts a run from outside. */
import { describe, expect, test } from 'bun:test'
import { createContentChecks, DEFAULT_CONTENT_POLICY, MemoryHiddenValues } from '../../content-checks/index.ts'
import type { JsonObject } from '../../contracts/index.ts'
import { MemoryWorkflows, ScriptedModel } from '../../testing/index.ts'
import { packageWith, workflowFile } from './made-up.ts'

const RUN = 'run-flow'
const INSIDE = `${RUN}>it`
const IBAN = 'DE89370400440532013000'

/** A workflow whose `invoiceId` is what `field` says, and has to be there. */
function takes(field: string): [path: string, text: string] {
  const [path, text] = workflowFile('inner', '- { id: is, title: Is, kind: choose, branches: [{ id: none, title: None, when: "is_missing(${input.invoiceId})", steps: [{ id: nothing, title: Nothing, kind: end, result: nothing }] }], otherwise: { steps: [{ id: something, title: Something, kind: end, result: something }] } }')
  return [path, text.replace('    invoiceId: { type: string }', `    invoiceId: ${field}`).replace('steps:', '  required: [invoiceId]\nsteps:')]
}
const STEPS = {
  agent: 'kind: agent, agent: letter-reader, with: { invoiceId: "${input.invoiceId}", letter: Please. }',
  rule: 'kind: rule, rule: goodwill, with: { invoiceId: "${input.invoiceId}" }',
  workflow: 'kind: workflow, workflow: inner, with: { invoiceId: "${input.invoiceId}" }',
}
const make = (kind: keyof typeof STEPS, field = '{ type: string, maxLength: 40 }', options = {}) =>
  new MemoryWorkflows(packageWith(workflowFile('flow', `- { id: it, title: It, ${STEPS[kind]} }`), takes(field)), { models: new ScriptedModel(['{"amount":"40.00","reason":"late"}']), ...options })
/** What of the step has reached somebody: calls of the model, questions, and runs inside the run. */
const reached = ({ record, questions }: MemoryWorkflows): number => record.of(RUN, 'model.called').length + questions.asked.length + record.of(INSIDE, 'run.started').length

describe('what does not fit fails the step, and nobody gets it', () => {
  const long = 'R-1'.padEnd(41, '0')
  test.each([
    ['agent', {}, 'The input does not fit the agent "letter-reader", at "invoiceId". The field "invoiceId" is missing.'],
    ['agent', { invoiceId: long }, 'The input does not fit the agent "letter-reader", at "invoiceId". This text has 41 characters. At most 40 are possible.'],
    ['rule', {}, 'The input does not fit the rule "goodwill", at "invoiceId". The field "invoiceId" is missing.'],
    ['workflow', {}, 'The input does not fit the workflow "inner", at "invoiceId". The field "invoiceId" is missing.'],
    ['workflow', { invoiceId: long }, 'The input does not fit the workflow "inner", at "invoiceId". This text has 41 characters. At most 40 are possible.'],
  ] as Array<[keyof typeof STEPS, JsonObject, string]>)('%s with %j', async (kind, input, message) => {
    const workflows = make(kind)
    expect(await workflows.run('flow', input)).toMatchObject({ result: 'failed', problem: { code: 'input', message, details: { step: 'it' } } })
    expect(reached(workflows)).toBe(0)
  })

  test.each(['agent', 'rule', 'workflow'] as const)('%s with an input that fits', async (kind) => {
    const workflows = make(kind)
    const said = async ({ questions }: MemoryWorkflows) => (questions.open[0] ? (await questions.answer({ areaId: 'finance', questionId: questions.open[0].questionId, person: 'lea', answer: { allowed: true } }), true) : false)
    expect(await workflows.run('flow', { invoiceId: 'R-1' }, said)).toMatchObject({ result: 'done' })
    expect(reached(workflows)).toBe(1)
  })
})

test('a value that is missing is null where the field is needed and may be null', async () => {
  const workflows = make('workflow', '{ type: string, nullable: true }')
  expect(await workflows.run('flow', {})).toMatchObject({ result: 'done' })
  expect(workflows.record.of(INSIDE, 'run.started')[0]).toMatchObject({ input: { invoiceId: null } })
  expect(workflows.record.of(INSIDE, 'step.finished').map(({ step }) => step)).toContain('nothing')
})

test('of a hidden value the true one is compared, and neither the message nor the record has it', async () => {
  for (const [field, isRight] of [['{ type: string, minLength: 22, maxLength: 22 }', true], ['{ type: string, maxLength: 21 }', false]] as const) {
    const content = createContentChecks({ values: new MemoryHiddenValues(() => 'kfzqt'), policyOf: () => DEFAULT_CONTENT_POLICY })
    const { value } = await content.check({ areaId: 'finance', caseId: 'case-1', place: 'input', value: { invoiceId: IBAN } })
    expect(value).toEqual({ invoiceId: '[iban 1 kfzqt]' })
    const workflows = make('workflow', field, { content })
    expect(await workflows.run('flow', value as JsonObject)).toMatchObject(isRight ? { result: 'done' } : { result: 'failed', problem: { code: 'input', message: 'The input does not fit the workflow "inner", at "invoiceId". This text has 22 characters. At most 21 are possible.' } })
    expect(JSON.stringify([workflows.record.events, [...workflows.engine.store.runs.values()].map(({ kept }) => [...kept])])).not.toContain(IBAN)
  }
})
