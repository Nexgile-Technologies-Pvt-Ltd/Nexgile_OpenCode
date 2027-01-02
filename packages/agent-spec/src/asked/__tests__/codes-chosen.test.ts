/** "Turnover with companies" asked as `kind = 'P'`, and nobody has said what "P" is (#2481). */
import { expect, test } from 'bun:test'
import { link, object } from '../../meanings/across/__tests__/company.ts'
import type { MapForNumbers } from '../../meanings/index.ts'
import { type Askable, askableOf, checkQuestion, codesChosen, explainsCodes } from '../index.ts'

type Field = Record<string, unknown>
const text = (title: string, more: Field = {}): Field => ({ type: 'string', title, agents_may: ['show', 'group'], ...more })
const key = (title: string): Field => text(title, { agents_may: ['show', 'group', 'join'] })
const world = (kind: Field = {}): Askable => {
  const objects = {
    bill: object('bill', 'erp', ['id'], { id: key('Number'), customer_no: key('Customer'), medium: text('Medium', { maxLength: 3 }), country: text('Country', { maxLength: 2 }), deleted: text('Deleted'), paid_in: text('Paid in', { maxLength: 3 }), amount: { type: 'string', format: 'decimal', currency_field: 'paid_in', agents_may: ['show', 'add_up'] } }, { title: 'Bill' }),
    customer: object('customer', 'erp', ['no'], { no: key('Number'), kind: text('Customer kind', { maxLength: 1, ...kind }), segment: text('Segment') }, { title: 'Customer' }),
  }
  return askableOf({ objects, links: { a: link('a', 'bill', 'customer_no', 'customer', 'no') }, numbers: {}, things: {}, matches: {}, examples: {} } as never as MapForNumbers & { examples: {} }, Object.keys(objects), () => true, ['sales'], { things: [], connections: ['erp'] })
}
const chosen = (asking: string, where: string, askable = world()): string[] => {
  const query = `select count(*) from bill b join customer c on b.customer_no = c.no where ${where}`
  const found = checkQuestion(query, askable, { today: '2026-12-31', limit: 100 })
  if (!found.ok) throw new Error(`${query}: ${found.problems.map(({ message }) => message).join(' ')}`)
  return codesChosen(asking, query, found.question, askable).map(({ title, of, values }) => `${title} of ${of}: ${values.join(', ')}`)
}

test('a code by which a query chooses, that nobody has explained and the question does not say', () => {
  for (const where of ["c.kind = 'P'", "kind='P'", `c."kind" = 'P'`, "c.kind in ('P')"]) expect([where, chosen('Bills of companies', where)]).toEqual([where, ['Customer kind of Customer: P']])
  expect(chosen('Bills of companies', "c.kind in ('P', 'X') or c.kind = 'P'")).toEqual(['Customer kind of Customer: P, X'])
  // a model that drafts a map writes a line below each column, and this one says nothing of "P"
  expect(chosen('Bills of companies', "c.kind = 'P'", world({ description: 'Which kind of customer this is, Private or not.' }))).toEqual(['Customer kind of Customer: P'])
  const inside = "exists (select 1 from customer d where d.no = b.customer_no and d.kind = 'B')"
  expect(chosen('Bills of companies', inside)).toEqual(['Customer kind of Customer: B'])
})
test('and not when the question says it, when it is explained, when everybody knows it, or when it is left out', () => {
  expect(chosen('Bills of customers of the kind P', "c.kind = 'P'")).toEqual([])
  expect(chosen('How many gas bills?', "b.medium = 'GAS'")).toEqual([])
  for (const more of [{ description: 'P is a private person.' }, { enum: ['B', 'P'], value_words: [{ word: 'company', values: ['B'] }] }]) expect([more, chosen('Bills of companies', "c.kind = 'B'", world(more))]).toEqual([more, []])
  for (const where of ["b.country = 'DE'", "b.paid_in = 'EUR'", "c.segment in ('EUR', 'CHF')", "b.deleted = 'N'", "c.segment = 'wholesale'", "c.kind <> 'P'", "c.kind not in ('P')", "b.customer_no = 'C20'"]) expect([where, chosen('Bills of companies', where)]).toEqual([where, []])
})
test('a description explains codes when it names them, or most of them', () => {
  for (const text of ['B: a company. P: a person.', 'A company is "B".', 'B = Firma, sonst privat', 'B-customers are companies']) expect([text, explainsCodes(text, ['B', 'P'])]).toEqual([text, true])
  for (const text of ['Which kind of customer this is.', 'By Peter', '', null, undefined]) expect([text, explainsCodes(text, ['B', 'P'])]).toEqual([text, false])
  expect([explainsCodes('A bill is K or Z_2.', ['K', 'Z_2', 'L']), explainsCodes('K is a bill.', ['K', 'Z_2', 'L'])]).toEqual([true, false])
})
