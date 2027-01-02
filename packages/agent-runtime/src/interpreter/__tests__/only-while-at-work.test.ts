/** A package says which part of the time counts for an answer (`clock`, docs/agents/approvals.md#only-while-people-work): what the workflow hands to the inbox. */
import { expect, test } from 'bun:test'
import { MemoryWorkflows } from '../../testing/index.ts'
import { flow } from './made-up.ts'

// it begins on Monday, 4 January 2027, at 08:00, and people work from 09:00 to 17:00
const ASK = (more: string) => `- { id: it, title: It, kind: ask, to: "role:finance-lead", stand_in: "role:finance-head", question: "What now?", form: [{ id: note, label: Note, kind: text, required: true }], ${more} }`
const askedWith = async (more: string) => {
  const workflows = new MemoryWorkflows(flow(ASK(more)))
  let asked: unknown
  const run = await workflows.run('flow', { invoiceId: 'R-1' }, async ({ questions }) => {
    const [open] = questions.open
    if (!open) return false
    asked = open.request.people
    await questions.answer({ areaId: 'finance', questionId: open.questionId, person: 'lea', answer: { note: 'Yes.' } })
    return true
  })
  expect(run.problem).toBeNull()
  return asked
}

test('without a word every hour counts', async () => {
  const people = await askedWith('deadline: 5d')
  expect(people).toMatchObject({ deadline: '2027-01-09T08:00:00.000Z', end: '2027-01-14T08:00:00.000Z' })
  expect(people).not.toHaveProperty('clock')
  expect(people).not.toHaveProperty('ours')
})

test('five working days end a week later, and the stand-in has five as well', async () => {
  expect(await askedWith('deadline: 5d, clock: working_days')).toMatchObject({ deadline: '2027-01-11T08:00:00.000Z', end: '2027-01-18T08:00:00.000Z', clock: 'working_days' })
})

test('working hours are those of the day on which it was asked first, and an own end counts them too', async () => {
  expect(await askedWith('deadline: 8h, clock: working_hours')).toMatchObject({ deadline: '2027-01-04T17:00:00.000Z', end: '2027-01-05T17:00:00.000Z', clock: 'working_hours' })
  expect(await askedWith('deadline: 90m, give_up: 41h, clock: working_hours')).toMatchObject({ deadline: '2027-01-04T10:30:00.000Z', end: '2027-01-11T10:00:00.000Z' })
})
