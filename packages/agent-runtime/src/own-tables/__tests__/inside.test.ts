/** Groups that lie in groups, in files of a package (#2215): the questions of `inside-tests.ts` have the same answers. */
import { expect, test } from 'bun:test'
import { type Askable, askableOf, type CheckedQuestion, checkQuestion, everyTableOf } from '@nexgile/agent-spec/asked'
import { expectNotes, GROUPS, INSIDE_LINKS, INSIDE_QUESTIONS, insideObjects, plainly, SALES } from '../../ontology-checks/__tests__/inside-tests.ts'
import { type AnswerTable, answerOf } from '../answer.ts'

const objects = insideObjects((table) => `${table}.csv`, (field) => field)
const askable: Askable = { ...askableOf({ objects, links: INSIDE_LINKS, numbers: {}, examples: {} } as never, Object.keys(objects), () => true), isAcross: true }
const rows: Record<string, AnswerTable['rows']> = {
  'product-group': GROUPS.map(([no, title, upper]) => ({ no, title, upper_no: upper })), sale: SALES.map(([no, group, amount]) => ({ no, group_no: group, amount: String(amount) })),
}
const answerTo = (question: CheckedQuestion): unknown[][] => {
  const idOf = new Map(everyTableOf(question).map(({ as, id }) => [as, id]))
  const table = (id: string): AnswerTable => ({ fields: askable.tables.find((one) => one.id === id)!.fields, rows: rows[id]!, zone: 'UTC', seen: null })
  return answerOf(question, (id) => table(idOf.get(id) ?? id), { today: '2027-01-01' }) as unknown[][]
}
test('over files, whoever asks for one group hears what lies below it', () => expectNotes(askable, answerTo))
test('over files, a group with everything below it, and the main group of each row', () => {
  for (const [question, wanted] of INSIDE_QUESTIONS) {
    const found = checkQuestion(question, askable, { today: '2027-01-01', limit: 1000 })
    if (!found.ok) throw new Error(`${question}: ${found.problems[0]!.message}`)
    expect([question, plainly(answerTo(found.question))]).toEqual([question, plainly(wanted())])
  }
})
