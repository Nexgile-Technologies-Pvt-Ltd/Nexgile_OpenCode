/** A question that is about somebody of the company (#2215): the workflow reads in the case who must not answer it, and hands that to the inbox. */
import { expect, test } from 'bun:test'
import type { JsonObject, Question } from '../../contracts/index.ts'
import { MemoryGateway, MemoryWorkflows } from '../../testing/index.ts'
import { flow } from './made-up.ts'

const ask = (never: string): string => `- { id: look, title: Look, kind: read, read: get-invoice, with: { invoiceId: "\${input.invoiceId}" } }
- id: it
  title: It
  kind: ask
  to: role:finance-lead
  question: "May this be paid?"
  form: [{ id: note, label: Note, kind: text, required: true }]
  deadline: 48h
  ${never}`

async function askedWith(never: string, input: JsonObject) {
  const gateway = new MemoryGateway({ reads: { 'get-invoice': { run: ({ invoiceId }) => ({ invoiceId: invoiceId!, amount: '40.00', status: 'paid' }) } } })
  const workflows = new MemoryWorkflows(flow(ask(never)), { gateway })
  let question: Question | undefined
  const run = await workflows.run('flow', input, async ({ questions }) => {
    const [open] = questions.open
    if (!open) return false
    question = open
    await questions.answer({ areaId: 'finance', questionId: open.questionId, person: 'ben', answer: { note: 'Yes.' } })
    return true
  })
  return { run, question, step: workflows.record.of('run-flow', 'step.finished').find(({ step }) => step === 'it') as unknown as { result: string; observationIds?: string[] } | undefined }
}

test('a text with a value in it and a whole list, each address once, and the answer rests on what said so', async () => {
  const { run, question, step } = await askedWith('never_by: ["${input.invoiceId}@acme.test", "${input.list}", "${steps.look.output.invoiceId}@acme.test"]', { invoiceId: 'ada', list: ['ben@acme.test', 'ada@acme.test'] })
  expect(run).toMatchObject({ problem: null })
  expect(question!.request.people).toMatchObject({ role: 'role:finance-lead', never: ['ada@acme.test', 'ben@acme.test'] })
  expect(step).toMatchObject({ result: 'done', observationIds: { length: 1 } })
})

test('a step that says nothing asks as before', async () => {
  const { question } = await askedWith('', { invoiceId: 'ada' })
  expect(question!.request.people).not.toHaveProperty('never')
})

test.each([
  ['${input.invoiceId}', { invoiceId: ' ' }, 'is empty'],
  ['${input.list}', { list: [] }, 'is an empty list'],
  ['${input.invoiceId}', {}, 'is no email address'],
])('%s with %p: nobody is asked, and the step says why', async (template, input, why) => {
  const { run, question } = await askedWith(`never_by: ["${template}"]`, { invoiceId: 'ada', ...input })
  expect(question).toBeUndefined()
  expect(run.problem).toMatchObject({ code: 'not_readable', message: expect.stringContaining(`Somebody must not decide about this, and nobody can tell who: ${template} ${why}. So nobody was asked.`) })
})
