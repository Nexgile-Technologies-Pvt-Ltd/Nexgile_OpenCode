/** What a copy from Word or a web page brings into a package: the sentences of other findings that would show two texts that look the same, and blanks of another width. */
import { expect, test } from 'bun:test'
import { parse } from 'yaml'
import { swap, type Change } from '../examples/index.ts'
import { draftOf, readDraft } from '../../tables/index.ts'
import { changed, found, text } from './helpers.ts'

const RULE = 'ontology/rules/refund-allowed.yaml'
const BOOK = 'ontology/actions/book-refund.yaml'

test('a sentence about two texts that look the same shows the difference', () => {
  const messages = (...changes: [Change, ...Change[]]) => found('refund', ...changes).filter(({ severity, code }) => severity === 'error' && code !== 'UNSEEN_SIGN').map(({ message }) => message)
  expect(messages(swap(RULE, 'status: [open, refunded]', 'status: ["open\\u200b", refunded]'))).toEqual(['This value is never "open[U+200B]". It is one of "open", "paid", "refunded".'])
  expect(messages(swap(RULE, 'enum: [open, paid, refunded]', 'enum: ["open\\u200b", paid, refunded]'), swap(RULE, 'status: [open, refunded]', 'status: ["open\\u200b", refunded]'))).toEqual(['"open" is not one of the possible values: "open[U+200B]", "paid", "refunded".'])
})

test('the table of Studio shows a sign that nobody sees at its cell, and whoever writes the text again takes it away', () => {
  const free = swap(RULE, 'status: { type: string, enum: [open, paid, refunded] }', 'status: { type: string }')
  const row = swap(RULE, 'status: [open, refunded]', 'status: ["open\\u200b", refunded]')
  // the package has one finding about it
  expect(found('refund', free, row).filter(({ code }) => code !== 'TABLE_CASE_WITHOUT_ROW').map(({ code, severity }) => [code, severity])).toEqual([['UNSEEN_SIGN', 'error']])
  const rule = parse(text(changed('refund', free, row, swap(RULE, 'reason: The invoice is paid.', 'reason: "The invoice is paid\\u00ad."')).get(RULE))) as Parameters<typeof draftOf>[0]
  const draft = draftOf(rule)
  const said = (code: string) => ({ severity: 'warning' as const, code: 'wrong' as const, message: `Here is a sign that nobody sees (${code}), and with it this is another text. Write it again with the keyboard.` })
  const { mistakes } = readDraft(rule, draft)
  expect(mistakes).toEqual([{ row: 0, column: draft.rows[0]!.cells.findIndex((cell) => cell.includes('The invoice')), ...said('U+00AD') }, { row: 2, column: 1, ...said('U+200B') }])
  const mended = readDraft(rule, { ...draft, rows: draft.rows.map((one) => ({ ...one, cells: one.cells.map((cell) => (cell.includes('\u200b') ? 'open\u200b, refunded' : cell.replace('\u00ad', ''))) })) })
  expect([mended.mistakes, mended.table!.rows[2]!.when.status, mended.table!.rows[0]!.then.reason]).toEqual([[], ['open', 'refunded'], 'The invoice is paid.'])
  // for all other cases there is a cell too
  const other = { ...rule, table: { ...rule.table!, rows: rule.table!.rows.slice(1, 2), otherwise: rule.table!.rows[0]!.then } }
  const otherwise = readDraft(other, draftOf(other))
  expect(otherwise.mistakes).toEqual([{ row: 'otherwise', column: mistakes[0]!.column, ...said('U+00AD') }])
  // in a variant it is said at the cell of its own table, where the row can have another number, and nowhere in the basis
  const clean = { ...rule.table!, rows: rule.table!.rows.map((one) => (one === rule.table!.rows[2] ? { ...one, when: { ...one.when, status: ['open', 'refunded'] } } : { ...one, then: { ...one.then, reason: 'Paid.' } })) }
  const last = rule.table!.rows[2]!
  const varied = { ...rule, table: { ...clean, variants: { by: 'status', of: [{ id: 'one', title: 'One', values: ['open'], state: 'draft' as const, without: [clean.rows[0]!.id], cells: { [last.id]: { when: { status: last.when.status! } } } }] } } }
  expect(readDraft(varied, draftOf(varied)).mistakes).toEqual([{ variant: 'one', row: 1, column: 1, ...said('U+200B') }])
})

test('a blank of Word inside a text that is compared, in a condition and in a row; other texts may have it', () => {
  const blanks = (...changes: [Change, ...Change[]]) => found('refund', ...changes).filter(({ code }) => code === 'odd_blank').map(({ severity, file, line, message, fix }) => [severity, `${file}:${line}`, message, fix])
  const words = (value: string, code: string) => `The text "${value}" has another blank than the one of the keyboard (${code}), and fits only a text that has it too. Write it again with the keyboard.`
  const when = (condition: string) => swap(BOOK, 'when: "decimal(${input.amount}) > 500"', `when: ${JSON.stringify(condition)}`)
  expect(blanks(when("${input.invoiceId} == 'INV\u00a07'"))).toEqual([['warning', `${BOOK}:23`, words('INV 7', 'U+00A0'), expect.stringContaining('rite it again with the keyboard')]])
  expect(blanks(when("one_of(${input.invoiceId}, 'INV 7', 'INV\u202f8')"))).toEqual([['warning', `${BOOK}:23`, words('INV 8', 'U+202F'), expect.any(String)]])
  const city = [swap(RULE, 'status: { type: string, enum: [open, paid, refunded] }', 'status: { type: string }'), swap(RULE, 'status: [open, refunded]', 'status: ["not\u00a0paid", refunded]')] as const
  expect(blanks(...city)).toEqual([['warning', `${RULE}:26`, words('not paid', 'U+00A0'), expect.any(String)]])
  expect(blanks(swap(BOOK, 'title: Book a refund', 'title: Book\u00a0a refund'), swap(RULE, 'reason: The invoice is paid.', 'reason: The\u00a0invoice is paid.'))).toEqual([])
})
