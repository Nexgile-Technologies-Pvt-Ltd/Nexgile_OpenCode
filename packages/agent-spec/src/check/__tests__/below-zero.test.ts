/** An approval from an amount on, for an amount that can also be below zero: where the check warns, and where it has to be quiet. */
import { describe, expect, test } from 'bun:test'
import type { Change } from '../examples/index.ts'
import { swap } from '../examples/example.ts'
import { codes, found } from './helpers.ts'

const BOOK = 'ontology/actions/book-refund.yaml'
const WARNING = `APPROVAL_NOT_BELOW_ZERO ${BOOK} approval.when`
const COUNTED = 'limit: { sum_of: "${input.amount}", currency: EUR, max: "5000.00", per: day, for: agent }\n'
const MINIMUM = ', minimum: "0.01" }'

/** An action without a limit for its amount, which can be anything. */
const asks = (when: string, minimum = ' }', limit = 'limit: { count_of: actions, max: 50, per: day, for: area }\n'): Change[] => [
  swap(BOOK, LIMIT, limit), swap(BOOK, MINIMUM, minimum), swap(BOOK, 'when: "decimal(${input.amount}) > 500"', `when: ${JSON.stringify(when)}`),
]
const LIMIT = COUNTED

describe('an amount that can be below zero', () => {
  for (const when of [
    'decimal(${input.amount}) > 500',
    '${input.amount} > 500',
    '${input.amount} >= 500.50',
    '500 < ${input.amount}',
    'not (${input.amount} <= 500)',
    'round(${input.amount}, 0) > 500',
    '${input.amount} > decimal("500.00")',
    '${input.amount} > 500 or len(${input.invoiceId}) > 30',
    'not (${input.amount} <= 500 and len(${input.invoiceId}) < 30)',
    '${input.amount} > 0',
  ]) test(`warns: ${when}`, () => expect(codes('refund', ...asks(when))).toEqual([WARNING]))

  for (const when of [
    '${input.amount} > 500 or ${input.amount} < -500',
    '${input.amount} < 0 or ${input.amount} > 500',
    'not (${input.amount} >= -500 and ${input.amount} <= 500)',
    // everything that is not one amount leads to a person
    '${input.amount} != 500',
    // above a debt: nobody asks for that by mistake
    '${input.amount} > -500',
    // worked out of it, so nobody can say what it means
    '${input.amount} * 2 > 500',
    'max(${input.amount}, 0 - ${input.amount}) > 500',
    'len(${input.invoiceId}) > 30',
  ]) test(`is quiet: ${when}`, () => expect(codes('refund', ...asks(when))).toEqual([]))
})

test('an amount that is never below zero', () => {
  for (const minimum of [MINIMUM, ', minimum: "0" }', ', minimum: "0.00" }']) expect(codes('refund', ...asks('${input.amount} > 500', minimum))).toEqual([])
  expect(codes('refund', ...asks('${input.amount} > 500', ', minimum: "-100.00" }'))).toEqual([WARNING])
})

test('a limit for the same amount refuses what is below zero, so nothing goes past the approval', () => {
  expect(codes('refund', ...asks('${input.amount} > 500', ' }', LIMIT))).toEqual([])
  expect(codes('refund', ...asks('${input.amount} > 500', ' }', `limit:\n  - { count_of: actions, max: 50, per: day, for: area }\n  - ${LIMIT.slice('limit: '.length)}`))).toEqual([])
})

test('where small ones are added up, a person is asked about each one below zero', () => {
  const added = (parts: string): Change[] => [...asks('${input.amount} > 500'), swap(BOOK, 'when: "${input.amount} > 500"', `when: "\${input.amount} > 500", in_parts: ${parts}`)]
  expect(codes('refund', ...added('{ sum_of: "${input.amount}", currency: EUR, over: "500.00", within: 30d, same: ["${input.invoiceId}"] }'))).toEqual([])
  expect(codes('refund', ...added('{ over: none, reason: "Each invoice is paid back once." }'))).toEqual([WARNING])
})

test('the sentence has an amount in it that is well beyond, and says both ways out of it', () => {
  const [finding, ...others] = found('refund', ...asks('${input.amount} > 1200.50'))
  expect(others).toEqual([])
  expect(finding!.message).toBe('A person is asked about "book-refund" when "amount" is above 1200.50, and "amount" can also be below zero: many systems keep a credit note as -9600.00, and for that nobody is asked.')
  expect(finding!.fix).toMatch(/^Should it never be below zero, say so at "amount" in "input": minimum: "0"\. Otherwise ask for both in line \d+ of ontology\/actions\/book-refund\.yaml: \$\{input\.amount\} > 1200\.50 or \$\{input\.amount\} < -1200\.50\.$/)
})
