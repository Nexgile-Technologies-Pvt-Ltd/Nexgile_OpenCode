/** like_thousands: an amount of money that is five here and five thousand in half of Europe, in every place where a package holds one. */
import { describe, expect, test } from 'bun:test'
import { likeThousands } from '../../expr/index.ts'
import { pathText } from '../../schema/index.ts'
import { swap, type Change } from '../examples/index.ts'
import { found } from './helpers.ts'

const RULE = 'ontology/rules/refund-allowed.yaml'
const BOOK = 'ontology/actions/book-refund.yaml'
const READER = 'agents/letter-reader.yaml'
const REFUND = 'workflows/refund.yaml'
const TOLD = '5.000 is 5 here, and not 5000: the point stands before the cents. Write 5000.00, or 5.0000 if you mean it as it is.'
const said = (...changes: [Change, ...Change[]]) => found('refund', ...changes).filter(({ code }) => code === 'like_thousands').map(({ severity, file, line, path, message }) => {
  expect(message).toBe(TOLD)
  return `${severity} ${file}:${line} ${pathText(path)}`
})
const when = (condition: string) => said(swap(BOOK, 'when: "decimal(${input.amount}) > 500"', `when: ${JSON.stringify(condition)}`))
const AT = [`warning ${BOOK}:23 approval.when`]

test('the sentence, and what it is not said about', () => {
  expect(likeThousands('5.000', 'EUR')).toBe(TOLD)
  expect(likeThousands('1.250', null)).toBe('1.250 is 1.25 here, and not 1250: the point stands before the cents. Write 1250.00, or 1.2500 if you mean it as it is.')
  expect(likeThousands('-100.500', 'EUR')).toStartWith('-100.500 is -100.5 here, and not -100500:')
  // less than one in every country, no thousands, and made clear by one more digit
  for (const clear of ['0.125', '0.000', '5', '5.00', '5.0000', '1234.500', '5000.000', '500']) expect([clear, likeThousands(clear, 'EUR')]).toEqual([clear, null])
  expect(likeThousands('5.000', 'KWD')).toBeNull()
})

describe('an amount that a condition names', () => {
  test('compared with an amount of money, on both sides, in a list and in a sum', () => {
    expect(when('${input.amount} > 5.000')).toEqual(AT)
    expect(when('5.000 < ${input.amount}')).toEqual(AT)
    expect(when('decimal(${input.amount}) >= 5.000')).toEqual(AT)
    expect(when('round(${input.amount}, 2) == 5.000')).toEqual(AT)
    expect(when('one_of(${input.amount}, 100, 5.000)')).toEqual(AT)
    expect(when('${input.amount} + 5.000 > 600')).toEqual(AT)
    expect(when('min(${input.amount}, 5.000) > 600')).toEqual(AT)
    expect(when('max(${input.amount}, 20.00) > 5.000')).toEqual(AT)
    expect(when('not (${input.amount} * 1.125 > 5.000) or ${input.amount} > 5.000')).toEqual([...AT, ...AT])
  })

  test('a factor, a share and a number that is no money are none', () => {
    expect(when('${input.amount} * 5.000 > 600')).toEqual([])
    expect(when('${input.amount} / 5.000 > 600')).toEqual([])
    expect(when('${input.amount} / ${input.amount} > 5.000')).toEqual([])
    expect(when('${input.amount} > 5000.00 and 5.000 < 6')).toEqual([])
    expect(said(swap(RULE, 'amount: { type: string, format: decimal, currency: EUR }', 'amount: { type: string, format: decimal }'), swap(RULE, 'at_most: "5000.00"', 'at_most: "5.000"'))).toEqual([])
  })
})

test('the limit of an action, a budget, the ends of a field, a row of a rule and the value of a step', () => {
  expect(said(swap(BOOK, 'max: "5000.00"', 'max: "5.000"'))).toEqual([`warning ${BOOK}:22 limit.max`])
  expect(said(swap(READER, 'money: { amount: "0.20", currency: EUR }', 'money: { amount: "5.000", currency: EUR }'))).toEqual([expect.stringMatching(/^warning agents\/letter-reader\.yaml:\d+ budget\.money\.amount$/)])
  expect(said(swap(BOOK, 'minimum: "0.01"', 'minimum: "0.01", maximum: "5.000"'))).toEqual([`warning ${BOOK}:10 input.properties.amount.maximum`])
  expect(said(swap(RULE, 'at_most: "5000.00"', 'at_most: "5.000"'))).toEqual([`warning ${RULE}:20 table.rows[0].when.amount`])
  expect(said(swap(RULE, 'amount: { at_most: "5000.00" }', 'amount: ["5.000", "20.00"]'))).toEqual([`warning ${RULE}:20 table.rows[0].when.amount`])
  // the step that asks the rule, and the one that books
  expect(said(swap(REFUND, '\n      amount: ${steps.read-letter.output.amount}', '\n      amount: "5.000"'))).toEqual([`warning ${REFUND}:42 steps[2].with.amount`])
  expect(said(swap(REFUND, '\n              amount: ${steps.read-letter.output.amount}', '\n              amount: "5.000"'))).toEqual([`warning ${REFUND}:59 steps[3].branches[0].steps[0].with.amount`])
  // once, also with the currency beside it
  expect(said(swap(REFUND, '\n              amount: ${steps.read-letter.output.amount}', '\n              amount: "5.000"\n              currency: EUR'))).toEqual([`warning ${REFUND}:59 steps[3].branches[0].steps[0].with.amount`])
})

test('a test holds what a business system sends, and gets no such sentence', () => {
  expect(said(swap('tests/small-refund.yaml', 'amount: "120.00", status: paid', 'amount: "5.000", currency: EUR, status: paid'))).toEqual([])
})
