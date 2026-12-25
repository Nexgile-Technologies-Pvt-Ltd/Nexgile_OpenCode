/** Conditions, limits, approvals and times as a person reads them. */
import { describe, expect, test } from 'bun:test'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { amountWords, approvalWords, conditionWords, dayWords, durationWords, expressionWords, limitWords, numberWords, scheduleWords, templateWords } from '../words'

setupI18n()
const { t } = i18n
const titles = new Map([['decide', 'Is the refund allowed?'], ['invoice', 'Look at the invoice']])

describe('a condition in words', () => {
  const cases: [string, string][] = [
    ['always', 'always'],
    ['${steps.decide.output.allowed}', '“allowed” of “Is the refund allowed?” is yes'],
    ['not ${steps.decide.output.allowed}', '“allowed” of “Is the refund allowed?” is no'],
    ['${steps.unknown.output.state} == "open"', '“state” of “unknown” is “open”'],
    ['decimal(${input.amount}) > 500', '“amount” from the start is more than 500'],
    ['${input.count} >= 3 and ${input.count} <= 5', '“count” from the start is 3 or more and “count” from the start is 5 or less'],
    ['${input.a} == 1 and (${input.b} == 2 or ${input.c} != 3)', '“a” from the start is 1 and (“b” from the start is 2 or “c” from the start is not 3)'],
    ['${input.name} == "R&D <b>"', '“name” from the start is “R&D <b>”'],
    ['one_of(${input.country}, "DE", "AT", "CH")', '“country” from the start is one of “DE”, “AT”, or “CH”'],
    ['is_missing(${input.note})', '“note” from the start is missing'],
    ['not contains(lower(${input.text}), "refund")', 'not (“text” from the start contains “refund”)'],
    ['days_between(${steps.invoice.output.date}, today()) < 30', 'the days from “date” of “Look at the invoice” to today is less than 30'],
    ['decimal(${input.amount}) > 12500.50 and ${input.day} >= 2027-01-31', '“amount” from the start is more than 12,500.50 and “day” from the start is Jan 31, 2027 or more'],
    ['(${input.a} + ${input.b}) * 2 > 10 - (4 - 3)', '(“a” from the start + “b” from the start) × 2 is more than 10 − (4 − 3)'],
    ['${input.a} + ${input.b} * 2 > 8 / (4 / 2) - 1', '“a” from the start + “b” from the start × 2 is more than 8 ÷ (4 ÷ 2) − 1'],
    ['${item.price} * 2 > ${output.sum} - 1', '“price” of the item × 2 is more than “sum” of the result − 1'],
  ]
  for (const [source, words] of cases) test(source, () => expect(conditionWords(t, source, titles)).toBe(words))
  test('what cannot be read stands there as it is written', () => {
    for (const broken of ['${steps.', 'maybe', '', '${input.a} === 1', '1 + ']) expect(conditionWords(t, broken)).toBe(broken)
  })
})

test('the words of a value, and of a text with values in it', () => {
  expect(expressionWords(t, '${steps.invoice.output.rows}', titles)).toBe('“rows” of “Look at the invoice”')
  expect(expressionWords(t, '${steps.invoice.output}', titles)).toBe('the result of “Look at the invoice”')
  expect(templateWords(t, 'Invoice ${input.invoiceId}: ${steps.decide.output.reason}, ${broken', titles)).toBe('Invoice “invoiceId” from the start: “reason” of “Is the refund allowed?”, ${broken')
})

test('times', () => {
  expect(['1d', '48h', '1m', '30s', 'soon', ''].map((value) => durationWords(t, value))).toEqual(['1 day', '48 hours', '1 minute', '30 seconds', 'soon', ''])
  expect(scheduleWords(t, '5 7 * * *', 'Europe/Berlin')).toBe('Every day at 07:05 (Europe/Berlin)')
  expect(scheduleWords(t, '0 18 * * 1-5', 'UTC')).toBe('Monday to Friday at 18:00 (UTC)')
  expect(scheduleWords(t, '0 18 * * mon-fri', 'UTC')).toBe('Monday to Friday at 18:00 (UTC)')
  // Not in words: a wrong sentence is worse than the plan as it is
  for (const plan of ['*/5 * * * *', '0 7 1 * *', '0 7 * 3 *', '0 7,8 * * *', '0 7 * * 1', 'nonsense']) expect(scheduleWords(t, plan, 'UTC')).toBe(`By the plan ${plan} (UTC)`)
})

test('numbers, amounts and days follow the language of the person', () => {
  const spoken = i18n.resolvedLanguage
  i18n.resolvedLanguage = 'de'
  try {
    expect(numberWords('12500.50')).toBe('12.500,50')
    expect(amountWords('1250.50', 'EUR')).toBe('1.250,50\u00a0EUR')
    expect(dayWords('2027-03-01')).toBe('01.03.2027')
    expect(conditionWords(t, 'decimal(${input.amount}) > 12500.5')).toContain('12.500,5')
  } finally {
    i18n.resolvedLanguage = spoken
  }
  expect(['0.10', '-3', `0.${'1'.repeat(30)}`, 'many'].map(numberWords)).toEqual(['0.10', '-3', `0.${'1'.repeat(30)}`, 'many'])
  expect(dayWords('someday')).toBe('someday')
})

test('an amount keeps all its digits, also a very large one', () => {
  const plain = (text: string) => text.replaceAll('\u00a0', ' ')
  expect(plain(amountWords('5000.00', 'EUR'))).toBe('EUR 5,000.00')
  expect(plain(amountWords('0.105', 'USD'))).toBe('USD 0.105')
  expect(plain(amountWords('12345678901234567890.12', 'EUR'))).toBe('EUR 12,345,678,901,234,567,890.12')
  expect(plain(amountWords('100', 'JPY'))).toBe('JPY 100')
  expect(amountWords('many', 'EUR')).toBe('many EUR')
  expect(amountWords('5', 'nope')).toBe('5 nope')
})

test('a limit', () => {
  const words = (limit: Parameters<typeof limitWords>[1]) => limitWords(t, limit).map((text) => text.replaceAll('\u00a0', ' '))
  expect(words({ sum_of: '${input.amount}', currency: 'EUR', max: '5000.00', per: 'day', for: 'agent' })).toEqual(['At most EUR 5,000.00 a day for each agent.'])
  expect(words([{ count_of: 'actions', max: 1, per: 'case', for: 'workflow' }, { count_of: 'actions', max: 20, per: 'month', for: 'area' }])).toEqual(['At most once in one case for each workflow.', 'At most 20 times a month for the whole area together.'])
  expect(words({ max: 'none', reason: 'It only opens a door.' })).toEqual(['No limit. The reason: It only opens a door.'])
})

test('an approval', () => {
  const needed = { when: 'always', by: 'role:finance-lead', deadline: '48h', stand_in: 'role:finance-head' }
  expect(approvalWords(t, needed)).toEqual(['finance-lead always has to say yes.', 'After 48 hours without a decision finance-head is asked too.'])
  expect(approvalWords(t, { ...needed, when: 'decimal(${input.amount}) > 500', people: 2, give_up: '5d', own: { reason: 'Small team.' }, together: { max_amount: { amount: '50.00', currency: 'EUR' }, reason: 'Same letter.' } }).map((text) => text.replaceAll('\u00a0', ' '))).toEqual([
    'Two people with the role finance-lead have to say yes when “amount” is more than 500.',
    'After 48 hours without a decision finance-head is asked too.',
    'After 5 days without a decision it does not happen.',
    'Who started it may say yes too. The reason: Small team.',
    'Several of up to EUR 50.00 each may be decided together. The reason: Same letter.',
  ])
  expect(approvalWords(t, { ...needed, when: 'true' })[0]).toBe('finance-lead always has to say yes.')
  expect(approvalWords(t, { when: 'never', reason: 'It only reads.' })).toEqual(['Nobody has to say yes. The reason: It only reads.'])
})
