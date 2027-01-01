import { expect, test } from 'bun:test'
import { altersAnswers, diffContents, meaningText, type EntryContent } from '../index.ts'
import type { EntryKind } from '../../kinds.ts'

const number: EntryContent = { id: 'turnover', title: 'Turnover', description: 'What we sold.', object: 'invoice', formula: 'sum(amount)', unit: 'EUR', day: 'day', also: ['sales'], owner: 'role:finance', source: { kind: 'database', ref: 'crm' } }
const object: EntryContent = { id: 'invoice', title: 'Invoice', table: 'sales.invoice', key: ['number'], fields: { number: { type: 'string', title: 'Number', description: 'As printed' }, amount: { type: 'string', format: 'decimal', title: 'Amount', agents_may: ['show'] } } }
/** Whether the two texts are told apart, and whether the change by itself is: the two have to agree. */
const alters = (kind: EntryKind, before: EntryContent, change: Record<string, unknown>): boolean => {
  const after = Object.fromEntries(Object.entries({ ...before, ...change }).filter(([, value]) => value !== undefined)) as EntryContent
  const byText = meaningText(kind, before) !== meaningText(kind, after)
  expect(diffContents(before, after).some((one) => altersAnswers(kind, one))).toBe(byText)
  return byText
}

test('what people read changes no answer: the name, the description, who is responsible, where it comes from', () => {
  for (const change of [{ title: 'Sales' }, { description: undefined }, { owner: 'role:sales' }, { source: { kind: 'person', ref: 'x' } }, { also: ['revenue', 'sales'] }, { known: { value: '12.00', where: "day >= '2026-01-01'" } }]) expect([change, alters('number', number, change)]).toEqual([change, false])
})

test('everything else does', () => {
  for (const change of [{ formula: 'sum(amount) * 2' }, { object: 'order' }, { unit: 'USD' }, { day: undefined }, { where: 'amount > 0' }, { valid: { until: '2027-01-01' } }]) expect([change, alters('number', number, change)]).toEqual([change, true])
})

test('of an object the words of a field do not count, and what it holds does', () => {
  const field = (name: string, change: object) => ({ fields: { ...(object.fields as object), [name]: { ...(object.fields as Record<string, object>)[name], ...change } } })
  expect(alters('object', object, field('amount', { title: 'Sum' }))).toBe(false)
  expect(alters('object', object, field('number', { description: 'Another one' }))).toBe(false)
  expect(alters('object', object, field('amount', { format: 'date' }))).toBe(true)
  expect(alters('object', object, field('amount', { agents_may: [] }))).toBe(true)
  expect(alters('object', object, field('day', { type: 'string', title: 'Day' }))).toBe(true)
  expect(alters('object', object, { table: 'sales.invoices' })).toBe(true)
})

test('the title of a word is the word itself, and no field is taken for one of another kind', () => {
  const word: EntryContent = { id: 'sales', title: 'Sales', description: 'What people say.', stands_for: { number: 'turnover' } }
  expect(alters('word', word, { title: 'Revenue' })).toBe(true)
  expect(alters('word', word, { description: 'Another sentence.' })).toBe(false)
  expect(alters('word', word, { stands_for: { number: 'orders' } })).toBe(true)
  // a kind that has other names for people does not get those of a number
  expect(alters('rule', { id: 'refund', title: 'Refund', known: 1 }, { known: 2 })).toBe(true)
})
