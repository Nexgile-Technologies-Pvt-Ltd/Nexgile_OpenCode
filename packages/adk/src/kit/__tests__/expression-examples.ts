/**
 * The example that each method of an expression shows in the editor, as code that runs. The comment of the method in ../expr.ts holds the
 * same code and the text that it writes into the package. The test next to this file (examples.test.ts) compares both, and asks the
 * format whether the text is right for these fields.
 *
 * One entry per line, in this form, because the test reads the code of each entry from this file.
 */
import { date, dateTime, decimal, list, oneOf, type Shape } from '../data.ts'
import type { ObjectExpr } from '../expr.ts'

/** The input that all examples speak about: a letter about an invoice. */
export const INPUT = {
  invoiceId: 'text',
  letter: 'text',
  // two numbers that arrive as texts, as in a form
  pieces: 'text',
  quoted: 'text',
  status: oneOf('open', 'paid', 'refunded'),
  amount: decimal({ currency: 'EUR' }),
  fee: 'decimal',
  count: 'integer',
  paid: 'boolean',
  urgent: 'boolean',
  due: date(),
  bought: date(),
  paidAt: dateTime(),
  sentAt: dateTime(),
  tags: list('text'),
  prices: list('decimal'),
} satisfies Shape

/** A value for each field, so that the format can work each example out. */
export const VALUES = { invoiceId: 'INV-7', letter: 'I want a refund, please.', pieces: '12', quoted: '19.90', status: 'paid', amount: '612.40', fee: '4.90', count: 3, paid: true, urgent: false, due: '2027-03-31', bought: '2027-01-31', paidAt: '2027-03-01T09:30:00Z', sentAt: '2027-03-02T10:00:00Z', tags: ['urgent', 'new'], prices: ['1.50', '2.50'] }

export type Example = readonly [method: string, code: (input: ObjectExpr<typeof INPUT>) => unknown]

export const EXAMPLES: readonly Example[] = [
  ['Any.isMissing', (input) => input.letter.isMissing()],
  ['TextExpr.is', (input) => input.status.is('paid')],
  ['TextExpr.isNot', (input) => input.status.isNot('open')],
  ['TextExpr.oneOf', (input) => input.status.oneOf('open', 'paid')],
  ['TextExpr.contains', (input) => input.letter.contains('refund')],
  ['TextExpr.startsWith', (input) => input.invoiceId.startsWith('INV-')],
  ['TextExpr.endsWith', (input) => input.invoiceId.endsWith('-7')],
  ['TextExpr.matches', (input) => input.invoiceId.matches('^INV-[0-9]+$')],
  ['TextExpr.lower', (input) => input.letter.lower().contains('refund')],
  ['TextExpr.trimmed', (input) => input.invoiceId.trimmed().is('INV-7')],
  ['TextExpr.length', (input) => input.letter.length().atMost(2000)],
  ['TextExpr.asInteger', (input) => input.pieces.asInteger().above(10)],
  ['TextExpr.asDecimal', (input) => input.quoted.asDecimal().above('9.99')],
  ['IntegerExpr.is', (input) => input.count.is(3)],
  ['IntegerExpr.isNot', (input) => input.count.isNot(0)],
  ['IntegerExpr.oneOf', (input) => input.count.oneOf(1, 2, 3)],
  ['IntegerExpr.above', (input) => input.count.above(10)],
  ['IntegerExpr.below', (input) => input.count.below(10)],
  ['IntegerExpr.atLeast', (input) => input.count.atLeast(1)],
  ['IntegerExpr.atMost', (input) => input.count.atMost(100)],
  ['IntegerExpr.plus', (input) => input.count.plus(1).atMost(10)],
  ['IntegerExpr.plus', (input) => input.count.plus('0.5').above(input.amount)],
  ['IntegerExpr.minus', (input) => input.count.minus(1).atLeast(0)],
  ['IntegerExpr.minus', (input) => input.count.minus(input.fee).above('0')],
  ['IntegerExpr.times', (input) => input.count.times(2).below(100)],
  ['IntegerExpr.times', (input) => input.count.times(input.fee).atMost('50.00')],
  ['IntegerExpr.dividedBy', (input) => input.count.dividedBy(4).above('0.5')],
  ['DecimalExpr.is', (input) => input.fee.is('0.00')],
  ['DecimalExpr.isNot', (input) => input.fee.isNot('0.00')],
  ['DecimalExpr.oneOf', (input) => input.fee.oneOf('4.90', '9.90')],
  ['DecimalExpr.above', (input) => input.amount.above('500')],
  ['DecimalExpr.below', (input) => input.amount.below('10.00')],
  ['DecimalExpr.atLeast', (input) => input.amount.atLeast('0.01')],
  ['DecimalExpr.atMost', (input) => input.amount.atMost('5000.00')],
  ['DecimalExpr.plus', (input) => input.amount.plus(input.fee).atMost('5000.00')],
  ['DecimalExpr.minus', (input) => input.amount.minus(input.fee).above('0')],
  ['DecimalExpr.times', (input) => input.fee.times(input.count).below(input.amount)],
  ['DecimalExpr.dividedBy', (input) => input.amount.dividedBy(input.count).atMost('250.00')],
  ['DecimalExpr.rounded', (input) => input.amount.dividedBy('3').rounded(2).above('200.00')],
  ['DecimalExpr.asDecimal', (input) => input.amount.asDecimal().above('500')],
  ['BooleanExpr.is', (input) => input.paid.is(true)],
  ['BooleanExpr.and', (input) => input.paid.and(input.amount.above('500'))],
  ['BooleanExpr.or', (input) => input.urgent.or(input.amount.above('500'))],
  ['BooleanExpr.not', (input) => input.paid.not()],
  ['DateExpr.is', (input) => input.due.is('2027-03-31')],
  ['DateExpr.isNot', (input) => input.due.isNot(input.bought)],
  ['DateExpr.above', (input) => input.due.above(input.bought)],
  ['DateExpr.below', (input) => input.bought.below('2027-02-01')],
  ['DateExpr.atLeast', (input) => input.due.atLeast('2027-01-01')],
  ['DateExpr.atMost', (input) => input.due.atMost('2027-12-31')],
  ['TimeExpr.is', (input) => input.paidAt.is('2027-03-01T09:30:00Z')],
  ['TimeExpr.isNot', (input) => input.paidAt.isNot(input.sentAt)],
  ['TimeExpr.above', (input) => input.sentAt.above(input.paidAt)],
  ['TimeExpr.below', (input) => input.paidAt.below('2027-04-01T00:00:00Z')],
  ['TimeExpr.atLeast', (input) => input.paidAt.atLeast('2027-03-01T00:00:00Z')],
  ['TimeExpr.atMost', (input) => input.paidAt.atMost(input.sentAt)],
  ['ListExpr.contains', (input) => input.tags.contains('urgent')],
  ['ListExpr.length', (input) => input.tags.length().above(0)],
  ['ListExpr.smallest', (input) => input.prices.smallest().atLeast('1.00')],
  ['ListExpr.largest', (input) => input.prices.largest().atMost('100.00')],
]
