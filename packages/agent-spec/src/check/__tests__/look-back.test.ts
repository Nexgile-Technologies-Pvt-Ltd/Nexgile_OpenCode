/** CHECK_ASKS_NOTHING: whether the read that looks afterwards can be asked at all. */
import { expect, test } from 'bun:test'
import { swap, type Change } from '../examples/index.ts'
import { found } from './helpers.ts'

const BOOK = 'ontology/actions/book-refund.yaml'
const LOOK = 'ontology/reads/get-refund.yaml'
const said = (...changes: [Change, ...Change[]]) => found('refund', ...changes).filter(({ code }) => code === 'CHECK_ASKS_NOTHING').map(({ severity, message, fix }) => ({ severity, message, fix }))
const needs = (properties: string, required: string): [Change, Change] => [swap(LOOK, 'invoiceId: {', `${properties} {`), swap(LOOK, 'required: [invoiceId]', `required: [${required}]`)]
const given = (values: string) => swap(BOOK, 'check: { read: get-refund,', `check: { read: get-refund, with: ${values},`)

test('a field that the read needs and the action does not have is named, with what to write', () => {
  expect(said(...needs('invoice:', 'invoice'))).toEqual([{
    severity: 'warning',
    message: 'The read "get-refund" needs "invoice", and the action has no field of this name. So nobody can look whether it has happened.',
    fix: `Write "with" into "check" of ${BOOK}, such as invoice: "\${input.invoiceId}".`,
  }])
  expect(said(...needs('customer: { type: string }\n    invoice:', 'customer, invoice'))[0]!.message).toContain('needs "customer" and "invoice"')
})

test('nothing is said when the names are the same, when the field may stay away, and when "with" gives it', () => {
  expect(said(swap(LOOK, 'title: Read the refund of an invoice', 'title: Read a refund'))).toEqual([])
  expect(said(...needs('invoiceId: { type: string }\n    invoice:', 'invoiceId'))).toEqual([])
  expect(said(...needs('invoice:', 'invoice'), given('{ invoice: "${input.invoiceId}" }'))).toEqual([])
})

test('a field that is missing in "with" is said there, once', () => {
  const all = found('refund', ...needs('invoice:', 'invoice'), given('{}'))
  expect(all.filter(({ file }) => file === BOOK).map(({ code, path }) => [code, path])).toEqual([['missing', ['check', 'with']]])
})
