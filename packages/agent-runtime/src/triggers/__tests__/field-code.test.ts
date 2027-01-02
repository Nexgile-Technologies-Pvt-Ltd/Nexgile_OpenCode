/** The word for each field that does not fit: `checkData` finds it, and a page says it in its own words. */
import { checkData, type ObjectData } from '@nexgile/agent-spec/schema'
import { expect, test } from 'bun:test'
import { fieldCode } from '../field-code.ts'

const LETTERS: ObjectData = {
  type: 'object',
  properties: {
    day: { type: 'string', format: 'date' },
    pieces: { type: 'integer', minimum: 1, maximum: 9 },
    size: { type: 'integer', enum: [38, 39] },
    reason: { type: 'string', enum: ['broken', 'late'] },
    short: { type: 'string', minLength: 2, maxLength: 4 },
    amount: { type: 'string', format: 'decimal', minimum: '10.00', maximum: '100.00' },
    express: { type: 'boolean' },
    customer: { type: 'object', properties: { id: { type: 'string' }, mail: { type: 'string', format: 'email' } }, required: ['id'] },
    letters: { type: 'array', minItems: 1, maxItems: 2, items: { type: 'object', properties: { text: { type: 'string', maxLength: 3 } }, required: ['text'] } },
    old: { type: 'string', nullable: true },
    account: { type: 'string', format: 'iban' },
  },
  required: ['day'],
}
const codes = (input: unknown): string[] => checkData(LETTERS, input).map((problem) => `${problem.path.join('.')} ${fieldCode(LETTERS, input, problem)}`)
/** With the one field that has to be there. */
const of = (input: Record<string, unknown>): string[] => codes({ day: '2026-12-25', ...input })

test('a value that fits has no word', () => {
  expect(of({ pieces: 9, size: 38, reason: 'late', short: 'ab', amount: '10.00', express: false, customer: { id: 'c' }, letters: [{ text: 'abc' }], old: null, account: 'DE89370400440532013000' })).toEqual([])
})

test.each<[Record<string, unknown>, string]>([
  [{ day: undefined }, 'day missing'],
  // a page sends null for a field that somebody has to fill in and left empty
  [{ day: null }, 'day missing'],
  [{ day: '25.12.2026' }, 'day not_possible'],
  [{ day: '2026-02-30' }, 'day not_possible'],
  [{ day: 7 }, 'day wrong_kind'],
  [{ pieces: 0 }, 'pieces too_small'],
  [{ pieces: 10 }, 'pieces too_large'],
  [{ pieces: 'many' }, 'pieces wrong_kind'],
  [{ pieces: 1.5 }, 'pieces wrong_kind'],
  [{ size: 40 }, 'size not_an_option'],
  [{ reason: 'Broken' }, 'reason not_an_option'],
  [{ short: 'a' }, 'short too_short'],
  [{ short: 'abcde' }, 'short too_long'],
  // an emoji is one character, also for the limit
  [{ short: '🧾' }, 'short too_short'],
  [{ amount: '9.99' }, 'amount too_small'],
  [{ amount: '100.01' }, 'amount too_large'],
  [{ amount: 'ten' }, 'amount not_possible'],
  [{ amount: 12 }, 'amount wrong_kind'],
  [{ express: 'yes' }, 'express wrong_kind'],
  [{ account: 'DE89 3704 0044 0532 0138 00' }, 'account wrong_digit'],
  [{ account: 'DE89 3704 0044 0532 0130' }, 'account wrong_digit'],
  [{ account: 'my old one' }, 'account not_possible'],
  [{ customer: {} }, 'customer.id missing'],
  [{ customer: { id: 'c', mail: 'ada' } }, 'customer.mail not_possible'],
  [{ customer: 'c' }, 'customer wrong_kind'],
  [{ letters: [] }, 'letters too_short'],
  [{ letters: [{ text: 'a' }, { text: 'b' }, { text: 'c' }] }, 'letters too_long'],
  [{ letters: [{ text: 'a' }, { text: 'abcd' }] }, 'letters.1.text too_long'],
  [{ letters: [{ text: 'a' }, {}] }, 'letters.1.text missing'],
  [{ letters: [null] }, 'letters.0 missing'],
  [{ color: 'red' }, 'color unknown_field'],
])('%j: %s', (input, word) => {
  expect(of(input)).toEqual([word])
})

test('what is no input at all has a word too', () => {
  expect([codes(null), codes('x'), codes([])]).toEqual([[' missing'], [' wrong_kind'], [' wrong_kind']])
})
