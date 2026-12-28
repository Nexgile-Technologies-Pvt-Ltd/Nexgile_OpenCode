/** Tests that hold what the systems answered in a real case (QUA-3): what the form takes, and what does not fit the package. */
import { describe, expect, test } from 'bun:test'
import { PACKAGE_LIMITS, readPart, RecordedSchema, TestSchema } from '../../schema/index.ts'
import { type Change, swap, write } from '../examples/index.ts'
import { codes, found } from './helpers.ts'

const FILE = 'tests/real-case.yaml'
const realCase = (recorded: string, more = ''): Change => write(FILE, `id: real-case
title: A real case
workflow: refund
input: { invoiceId: INV-1, letter: The lamp arrived broken. }
${more}recorded:
${recorded}expect: { result: booked }
`)
const INVOICE = '  - { read: get-invoice, with: { invoiceId: INV-1 }, gave: { invoiceId: INV-1, amount: "120.00", status: paid } }\n'

describe('the form of a recorded answer', () => {
  const problems = (value: unknown): string[] => {
    const read = readPart(RecordedSchema, value)
    return read.ok ? [] : read.problems.map(({ message }) => message)
  }
  test.each([
    ['a read', { read: 'get-invoice', with: { invoiceId: 'INV-1' }, gave: { amount: '1.00' } }],
    ['nothing found is an answer', { read: 'get-invoice', gave: null }],
    ['a list, a number and a text', { read: 'get-invoice', gave: [1, 'a', { b: true }] }],
    ['a no of the system', { read: 'get-invoice', refused: { code: 'not_found', message: 'There is no such invoice.' } }],
    ['an action whose system answers nothing', { action: 'book-refund' }],
    ['a function, after three hours', { function: 'acme.check', gave: 4, after: '3h' }],
  ])('%s', (_, value) => expect(problems(value)).toEqual([]))
  test.each([
    ['nothing was asked', { gave: 1 }, 'Say what was asked: exactly one of "read", "action" and "function".'],
    ['two were asked', { read: 'a', action: 'b' }, 'Say what was asked: exactly one of "read", "action" and "function".'],
    ['yes and no', { read: 'a', gave: 1, refused: { code: 'x', message: 'y' } }, 'The system either gave something or said no: write "gave" or "refused".'],
    ['a read without an answer', { read: 'a' }, 'Say what came back: "gave", or "refused" when the system said no.'],
    ['a function without an answer', { function: 'a' }, 'Say what came back: "gave", or "refused" when the system said no.'],
  ])('%s', (_, value, message) => expect(problems(value)).toEqual([message]))

  test('a test has at least one and at most 2,000 of them, and no faults beside them', () => {
    const one = { read: 'get-invoice', gave: null }
    const base = { id: 'a', title: 'A', workflow: 'refund', input: {}, expect: { state: 'done' } }
    const read = (more: object) => readPart(TestSchema, { ...base, ...more })
    expect(read({ recorded: Array.from({ length: PACKAGE_LIMITS.recorded }, () => one) }).ok).toBe(true)
    expect(read({ recorded: Array.from({ length: PACKAGE_LIMITS.recorded + 1 }, () => one) }).ok).toBe(false)
    expect(read({ recorded: [] }).ok).toBe(false)
    const both = read({ recorded: [one], faults: [{ connection: 'ledgerly', fault: 'late' }] })
    expect(both.ok ? [] : both.problems).toEqual([expect.objectContaining({ path: ['faults'], message: expect.stringContaining('A test with recorded answers reaches no system') })])
  })
})

describe('whether it fits the package', () => {
  test('a good one, also with an amount that another field holds as text', () => {
    expect(codes('refund', realCase(`${INVOICE}  - { action: book-refund, gave: { refundId: RF-1 } }\n  - { function: acme.check, gave: 4 }\n`))).toEqual([])
    // a field that the read does not name is left out, as it is when the system itself gives it
    expect(codes('refund', realCase(INVOICE.replace('status: paid', 'status: paid, colour: red')))).toEqual([])
  })
  test('names that are not there', () => {
    expect(codes('refund', realCase('  - { read: get-invoices, gave: null }\n  - { action: book, gave: null }\n'))).toEqual([`UNKNOWN_NAME ${FILE} recorded[0].read`, `UNKNOWN_NAME ${FILE} recorded[1].action`])
  })
  test('a field that the read is never asked with, and a value that it never takes', () => {
    const [field] = found('refund', realCase(INVOICE.replace('with: { invoiceId', 'with: { number')))
    expect(field).toMatchObject({ code: 'RECORDED_DOES_NOT_FIT', severity: 'warning', path: ['recorded', 0, 'with', 'number'], message: 'The read "get-invoice" is never asked with this "number": its input has no such field.' })
    expect(codes('refund', realCase(INVOICE.replace('with: { invoiceId: INV-1 }', 'with: { invoiceId: 7 }')))).toEqual([`RECORDED_DOES_NOT_FIT ${FILE} recorded[0].with.invoiceId`])
  })
  test('an answer that the read or the action refuses today', () => {
    expect(codes('refund', realCase(INVOICE.replace('status: paid', 'status: sold')))).toEqual([`RECORDED_DOES_NOT_FIT ${FILE} recorded[0].gave.status`])
    expect(codes('refund', realCase(INVOICE.replace(/gave: \{.*?\}/, 'gave: null')))).toEqual([`RECORDED_DOES_NOT_FIT ${FILE} recorded[0].gave`])
    expect(codes('refund', realCase('  - { action: book-refund, gave: { number: RF-1 } }\n'))).toEqual([`RECORDED_DOES_NOT_FIT ${FILE} recorded[0].gave.refundId`])
  })
  test('nothing stands in "start" but documents, and nobody records these', () => {
    const start = 'start: { ledgerly: { invoices: [] } }\n'
    expect(codes('refund', realCase(INVOICE, start))).toEqual([`WRONG_CONNECTION ${FILE} start.ledgerly`])
    const shelf = swap('connections.yaml', 'connections:\n', 'connections:\n  handbook: { kind: sharepoint, title: The handbook, access: itself }\n')
    const find = write('ontology/reads/find-rule.yaml', `id: find-rule
title: Find a rule
connection: handbook
call: { search: "\${input.question}", limit: 5 }
input: { type: object, properties: { question: { type: string } }, required: [question] }
output: { type: object, properties: { documents: { type: array, items: { type: object, properties: { title: { type: string } } } } } }
state: approved
source: { kind: service, ref: handbook }
owner: role:finance-head
valid: { from: 2027-01-01, until: null }
`)
    const agent = swap('agents/letter-reader.yaml', 'tools:\n', 'tools:\n  - read:find-rule\n')
    const wrong = found('refund', shelf, find, agent, realCase(`${INVOICE}  - { read: find-rule, gave: { documents: [] } }\n`)).filter(({ file }) => file === FILE)
    expect(wrong).toEqual([expect.objectContaining({ code: 'WRONG_CONNECTION', path: ['recorded', 1, 'read'], fix: 'Take this answer out, and write the documents under "handbook" in "start".' })])
    expect(found('refund', shelf, find, agent, realCase(INVOICE, 'start: { handbook: [] }\n')).filter(({ file }) => file === FILE)).toEqual([])
  })
})
