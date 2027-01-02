/** What a question to documents did, as sentences. */
import { expect, test } from 'bun:test'
import type { AnswerColumn } from '../answer'
import { type AnswerStep, type WayKey, wayText, type WayWords } from '../way'

const SAID: Partial<Record<WayKey, string>> = {
  over: 'It goes over {table}.', overWith: 'It goes over {table}, each with its {others}.', other: '{table}', perhaps: '{table} where there is one', only: 'Only those count: {conditions}.', ofTable: '{field} of {table}', oneOf: '{field} is {either}',
  within: '{field} is {either}', onDay: 'on {day}', span: 'from {from} to {to}', quoted: '“{text}”', conditions: '{count} more', lines: 'One line for each {by}.', oneLine: 'All come to one line.', first: 'Only {count}.', 'part.month': 'month of {field}', 'part.top': 'top level of {field}', 'part.level': 'level {level} of {field}', 'made.choice': 'a case',
}
const words: WayWords = {
  language: 'en', yes: 'yes', no: 'no', nothing: 'nothing', week: (week) => `week ${week}`, quarter: (quarter) => `Q${quarter}`, text: (value) => value.replaceAll('\u202e', '[turned]'),
  // a word that is not written down here says its own name and what it was given
  say: (key, values = {}) => SAID[key]?.replaceAll(/\{(\w+)\}/g, (_, name: string) => String(values[name])) ?? `${values.field ?? ''}${values.column ?? ''} ${key} ${values.value ?? ''}`.trim(),
}
const COLUMNS: AnswerColumn[] = [{ title: 'sku', kind: 'text' }, { title: 'pieces', kind: 'whole' }, { title: 'last_day', kind: 'day' }]
const say = (steps: AnswerStep[]) => wayText(steps, COLUMNS, words)
const day = (from: string, to = from) => ({ from, to })

test('the question of the plan, in the order in which people tell it', () => {
  expect(say([
    { is: 'rows', table: 'Order lines' }, { is: 'beside', table: 'Orders' }, { is: 'perhaps_beside', table: 'Customers' }, { is: 'only', of: { field: 'country', table: 'Customers' }, how: 'is', value: { text: 'AT', isText: true } },
    { is: 'times', of: { field: 'order_day', table: 'Orders' }, spans: [day('2026-12-01', '2026-12-31')] }, { is: 'conditions', count: 2 }, { is: 'lines', by: [{ of: { field: 'sku', table: 'Order lines' } }, { of: { field: 'order_day', table: 'Orders' }, part: 'month' }] },
    { is: 'order', column: 1, isDescending: true }, { is: 'first', count: 3 },
  ])).toBe('It goes over Order lines, each with its Orders and Customers where there is one. Only those count: Country of Customers is.is “AT”, Order day of Orders is from Dec 1, 2026 to Dec 31, 2026, and 2 more. One line for each Sku of Order lines and month of Order day of Orders. Pieces order.largest Only 3.')
})

test('the groups of one level, where groups lie in groups', () => {
  expect(say([{ is: 'lines', by: [{ of: { field: 'title', table: 'Product group' }, part: 'level_1' }, { of: { field: 'title', table: 'Product group' }, part: 'level_2' }] }]))
    .toBe('One line for each top level of Title of Product group and level 2 of Title of Product group.')
})

test('each value as it is written, and each way to compare and to sort', () => {
  const only = (how: Extract<AnswerStep, { is: 'only' }>['how'], text?: string, isText = false) => say([{ is: 'only', of: { field: 'total' }, how, ...(text !== undefined && { value: { text, isText } }) }]).replace('Only those count: Total ', '')
  expect([only('at_least', '1000'), only('is', '1000', true), only('less', '2027-01-01'), only('is', '2027-01-01'), only('missing'), only('no')]).toEqual(['is.at_least 1,000.', 'is.is “1000”.', 'is.less_day Jan 1, 2027.', 'is.is Jan 1, 2027.', 'is.missing.', 'is.no.'])
  expect(say([{ is: 'times', of: { field: 'day' }, spans: [day('2027-01-01'), day('2027-02-01', '2027-02-28')] }, { is: 'one_of', of: { field: 'country' }, values: [{ text: 'AT', isText: true }, { text: '5', isText: false }] }]))
    .toBe('Only those count: Day is on Jan 1, 2027 or from Feb 1, 2027 to Feb 28, 2027 and Country is “AT” or 5.')
  expect([0, 1, 2].flatMap((column) => [true, false].map((isDescending) => say([{ is: 'order', column, isDescending }])))).toEqual(['Sku order.letters_back', 'Sku order.letters', 'Pieces order.largest', 'Pieces order.smallest', 'Last day order.latest', 'Last day order.earliest'])
  expect(say([{ is: 'rows', table: 'Orders' }, { is: 'lines', by: [] }])).toBe('It goes over Orders. All come to one line.')
})

test('no text of a company turns the others around, and what a newer program says is left out', () => {
  expect(say([{ is: 'rows', table: 'a\u202eb' }, { is: 'only', of: { field: 'total' }, how: 'is', value: { text: 'x\u202ey', isText: true } }])).toBe('It goes over a[turned]b. Only those count: Total is.is “x[turned]y”.')
  expect(say([{ is: 'order', column: 9, isDescending: true }, { is: 'lines', by: [{ of: { field: 'day' }, part: 'moon' }, { is: 'choice' }] }])).toBe('One line for each Day and a case.')
})
