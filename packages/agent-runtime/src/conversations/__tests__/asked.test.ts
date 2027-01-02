/** What the person of a conversation reads of a question that somebody else answers. */
import { expect, test } from 'bun:test'
import { askedAbout } from '@nexgile/agent-spec/own-questions'
import { questionPart } from '../asked.ts'

type Row = Parameters<typeof questionPart>[0]
type Asked = Parameters<typeof questionPart>[1]
const row = (title: string, more: Partial<Row> = {}): Row => ({
  id: 'q-1', runId: 'r-1', call: 'answer', title, role: 'approver', standIn: 'administrator', standInAskedAt: null, toPeople: null, neverBy: [], about: null, askedBy: null, answeredBy: null, state: 'open',
  at: new Date('2026-12-29T09:00:00Z'), until: new Date('2026-12-30T09:00:00Z'), endedAt: null, ...more,
}) as unknown as Row
const read = (title: string, roles: string[]) => questionPart(row(title), { approvals: [], questions: [], votes: [], names: {}, reader: { id: 'p-1', name: 'Mia', active: true, roles } } as unknown as Asked)

const about = askedAbout('sentences', { agent: 'Refunds', without: '1', claims: '2', sentences: 'sentences', have: 'has', percent: '50', least: '80', lines: '1. It comes tomorrow.', answer: 'It comes tomorrow.' }).title
const ofContent = askedAbout('model_of_agent', { agent: 'Refunds', step: 'Answer', what: '1 sentence with threats (high)', reasons: null }).title

test('whoever waits for their answer reads that sentences without a source are why, and nothing of any other question', () => {
  expect(read(about, ['employee'])).toMatchObject({ title: about, role: 'approver', you: { may: false } })
  for (const title of ['Is the salary of Ada Example right?', ofContent]) expect(read(title, ['employee'])).toMatchObject({ title: null, you: { may: false } })
})

test('whoever may answer reads the title of each', () => {
  for (const title of [about, 'Is the salary of Ada Example right?']) expect(read(title, ['employee', 'approver'])).toMatchObject({ title, you: { may: true, sees: 'shown' } })
})
