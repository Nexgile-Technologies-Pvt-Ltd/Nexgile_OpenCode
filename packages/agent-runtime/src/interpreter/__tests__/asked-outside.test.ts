/** A question whose email the package writes, and which somebody outside may answer (FLW-9): what the workflow hands to the inbox. */
import { expect, test } from 'bun:test'
import type { Question } from '../../contracts/index.ts'
import { MemoryGateway, MemoryWorkflows } from '../../testing/index.ts'
import { flow } from './made-up.ts'

const ASK = `- { id: look, title: Look, kind: read, read: get-invoice, with: { invoiceId: "\${input.invoiceId}" } }
- id: it
  title: It
  kind: ask
  to: role:finance-lead
  question: "What about \${input.invoiceId}?"
  form: [{ id: note, label: Note, kind: text, required: true }]
  deadline: 48h
  mail:
    texts:
      en: { subject: "About \${input.invoiceId} until \${deadline.day}", text: "It is \${steps.look.output.amount}.", page: "Is \${steps.look.output.amount} right?" }
    allow: [amount, text]
  outside:
    people: [{ email: "\${input.invoiceId}@weber.test" }]`

const gateway = () => new MemoryGateway({ reads: { 'get-invoice': { run: ({ invoiceId }) => ({ invoiceId: invoiceId!, amount: '40.00', status: 'paid' }) } } })

test('the words have the values of the case, and the answer rests on what stood in them', async () => {
  const workflows = new MemoryWorkflows(flow(ASK), { gateway: gateway() })
  let question: Question | undefined
  const run = await workflows.run('flow', { invoiceId: 'R-1' }, async ({ questions }) => {
    const [open] = questions.open
    if (!open) return false
    question = open
    await questions.answer({ areaId: 'finance', questionId: open.questionId, person: 'outside:1', answer: { note: 'Yes.' } })
    return true
  })
  expect(run).toMatchObject({ problem: null })
  expect(question!.request.mail).toEqual({ subject: expect.stringMatching(/^About R-1 until \w+, \d+ \w+ \d{4}$/), text: 'It is €40.00.', kinds: ['amount', 'text'] })
  expect(question!.request.outside).toEqual({ from: expect.any(String), kinds: ['amount', 'text'], files: [], people: [{ email: 'R-1@weber.test', name: null, language: 'en', subject: question!.request.mail!.subject, text: 'It is €40.00.', page: 'Is €40.00 right?' }] })
  const done = workflows.record.of('run-flow', 'step.finished').find(({ step }) => step === 'it')!
  expect(done).toMatchObject({ result: 'done', output: { note: 'Yes.' } })
  expect((done as unknown as { observationIds: string[] }).observationIds).toHaveLength(1)
})

test('a value that is not there fails the step with the place of the words, and nobody is asked', async () => {
  const workflows = new MemoryWorkflows(flow(ASK.replaceAll('${steps.look.output.amount}', '${input.amount}')), { gateway: gateway() })
  const run = await workflows.run('flow', { invoiceId: 'R-1' })
  expect(run.problem).toMatchObject({ code: 'expression', message: expect.stringMatching(/^mail\.texts\.en\.text: /) })
  expect(workflows.questions.open).toEqual([])
})
