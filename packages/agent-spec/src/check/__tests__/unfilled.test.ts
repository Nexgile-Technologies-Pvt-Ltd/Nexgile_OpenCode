/** NOT_FILLED_IN: references in texts in which nothing is filled in, and the texts in which they are. And the currency field of an object. */
import { describe, expect, test } from 'bun:test'
import { filesWith, swap, type Change } from '../examples/index.ts'
import { checkPackage } from '../index.ts'
import { codes, found, good } from './helpers.ts'

const BOOK = 'ontology/actions/book-refund.yaml'
const REFUND = 'workflows/refund.yaml'
const READER = 'agents/letter-reader.yaml'
const INVOICE = 'ontology/objects/invoice.yaml'
const title = (text: string) => swap(BOOK, 'title: Book a refund', `title: ${JSON.stringify(text)}`)
const told = (text: string) => swap(READER, 'instructions: |\n', `instructions: |\n  ${text}\n`)
const says = (change: Change) => found('refund', change).map(({ code, severity, file, path, message, fix }) => [code, severity, file, path.join('.'), message, fix])

describe('a text in which nothing is filled in', () => {
  test('a title', () => {
    expect(says(title('Pay ${input.amount} euros back'))).toEqual([[
      'NOT_FILLED_IN', 'warning', BOOK, 'title', 'Nothing is filled into "title": everybody reads "${input.amount}" as it stands here.',
      `Take it out in line 2 of ${BOOK}. Values are filled into a "question", a "message", the "key" and the values of "with" and "call".`,
    ]])
  })

  test('what an agent is told: the field is there, and only its name is wanted', () => {
    expect(says(told('This is the letter: ${input.letter}'))).toEqual([[
      'NOT_FILLED_IN', 'warning', READER, 'instructions', 'Nothing is filled into "instructions": the model reads "${input.letter}" as it stands here.',
      `Write the name of the field without the brackets in line 4 of ${READER}. An agent gets its whole input beside the instructions.`,
    ]])
  })

  test.each(['${input.amount}', '${ input.amount }', '${run.caseId}', '${steps.read.output.x}', '{{input.amount}}', '{input.amount}', '$input.amount', '{amount}', '{{ amount }}', '${amount}', '{{invoiceId}}'])('%s is found', (reference) => {
    expect(codes('refund', title(`Pay ${reference} back`))).toEqual([`NOT_FILLED_IN ${BOOK} title`])
  })
  test.each(['{sum}', '{{customer.name}}', '${AMOUNT}', '$5', 'input.amount', '{ "amount": 5 }', '{"amount"}', '{}', '${}'])('%s is only a text', (words) => {
    expect(codes('refund', title(`Pay ${words} back`))).toEqual([])
  })

  test('is found once, wherever it stands: in a step, a branch, a form, a shape and an object', () => {
    const places: Array<[Change, string]> = [
      [swap(REFUND, 'title: Refund a customer', 'title: "Refund ${input.invoiceId} and ${input.letter}"'), `${REFUND} title`],
      [swap(REFUND, 'title: Read the letter', 'title: "Read {{input.letter}}"'), `${REFUND} steps[0].title`],
      [swap(REFUND, 'title: The refund is allowed', 'title: "${input.invoiceId} is allowed"'), `${REFUND} steps[3].branches[0].title`],
      [swap(REFUND, 'title: No refund', 'title: "No refund for {invoiceId}"'), `${REFUND} steps[3].otherwise.steps[0].title`],
      [swap(READER, 'title: Reads the letter of the customer', 'title: "Reads ${input.letter}"'), `${READER} title`],
      [swap(INVOICE, 'title: Number of the invoice', 'title: "Number ${input.invoiceId}"'), `${INVOICE} fields.invoiceId.title`],
    ]
    for (const [change, place] of places) expect(codes('refund', change)).toEqual([`NOT_FILLED_IN ${place}`])
  })
})

describe('a text in which references are filled in', () => {
  test('a question, a message, what a step hands on and what a call sends, also under the name "title"', () => {
    const body = swap(BOOK, 'path: /refunds }', 'path: /refunds, body: { title: "Refund ${input.invoiceId}", description: "${input.amount}" } }')
    expect(codes('refund', body)).toEqual([])
    const files = filesWith(good('everything'), { code: 'a package', name: 'of a test' }, [])
    expect(checkPackage(files).findings.filter(({ code }) => code === 'NOT_FILLED_IN' || code === 'other_notation')).toEqual([])
  })

  test('there, another notation is said with the reference that belongs there, and only once', () => {
    const body = swap(BOOK, 'path: /refunds }', 'path: /refunds, body: { invoiceId: "{input.invoiceId}", amount: "${input.amount}" } }')
    expect(found('refund', body).filter(({ code }) => code !== 'INPUT_NOT_SENT').map(({ code, severity, path, line, fix }) => [code, severity, path.join('.'), line, fix])).toEqual([
      ['other_notation', 'warning', 'call.body.invoiceId', 5, `At "call.body.invoiceId" in ${BOOK}: write "\${input.invoiceId}".`],
    ])
    expect(codes('refund', swap(REFUND, 'letter: ${input.letter}', 'letter: input.letter'))).toEqual([`other_notation ${REFUND} steps[0].with.letter`])
    expect(found('refund', swap(REFUND, 'letter: ${input.letter}', 'letter: trim(${input.letter})')).map(({ code, fix }) => [code, fix])).toEqual([
      ['other_notation', `At "steps[0].with.letter" in ${REFUND}: write it into a step of the kind "data" before this one, and use its result.`],
    ])
  })
})

describe('the currency field of a business object', () => {
  const amount = (more: string) => swap(INVOICE, 'amount: { type: string, format: decimal, currency: EUR }', `amount: { type: string, format: decimal, ${more} }\n  currency: { type: string, enum: [EUR, USD] }\n  number: { type: integer }`)
  const said = (more: string) => found('refund', amount(more)).filter(({ file }) => file === INVOICE).map(({ code, severity, path, message, fix }) => [code, severity, path.join('.'), message, fix])

  test('is a field of the type "string" that is there', () => {
    expect(said('currency_field: currency')).toEqual([])
    expect(said('currency: EUR')).toEqual([])
  })
  test('that is not there is an error, as in the shape of a read', () => {
    expect(said('currency_field: curency')).toEqual([['UNKNOWN_OBJECT_FIELD', 'error', 'fields.amount.currency_field', 'The object "invoice" has no field "curency". Did you mean "currency"?', `Write "currency" in line 8 of ${INVOICE}, or add "curency" to "fields" in ${INVOICE}.`]])
  })
  test('may stand in another table, a thing or an object, which has to be there', () => {
    const fix = 'Write the name of the table, with "_" in place of "-", and the one of its field that holds the currency, such as order.currency.'
    const errors = (more: string) => said(more).map(([code, , path, message, fix]) => [code, path, message, fix])
    expect(errors('currency_field: invoice.currency')).toEqual([])
    expect(errors('currency_field: invoice.number')).toEqual([['UNKNOWN_OBJECT_FIELD', 'fields.amount.currency_field', 'The field "invoice.number" cannot hold the currency of "amount": it is no text.', fix]])
    expect(errors('currency_field: invoice.curency')).toEqual([['UNKNOWN_OBJECT_FIELD', 'fields.amount.currency_field', '"invoice" has no field "curency".', fix]])
    expect(errors('currency_field: nowhere.currency')).toEqual([['UNKNOWN_OBJECT_FIELD', 'fields.amount.currency_field', 'There is no thing and no object "nowhere" in this package, so nobody knows the currency of "amount".', fix]])
  })
  test('that is no text, or the amount itself, is one too', () => {
    const fix = `Write the name of another field of the type "string" in line 8 of ${INVOICE}, or write "currency" with the currency itself.`
    expect(said('currency_field: number')).toEqual([['UNKNOWN_OBJECT_FIELD', 'error', 'fields.amount.currency_field', 'The field "number" cannot hold the currency of "amount": it is no text.', fix]])
    expect(said('currency_field: amount')).toEqual([['UNKNOWN_OBJECT_FIELD', 'error', 'fields.amount.currency_field', 'The field "amount" cannot hold the currency of "amount": it is the amount itself.', fix]])
  })
  test('and so is the one with the unit of a number', () => {
    const errors = (type: string, holder: string) => found('refund', swap(INVOICE, 'amount: { type: string, format: decimal, currency: EUR }', `amount: { type: string, format: decimal, currency: EUR }\n  pieces: { ${type}, unit_field: ${holder} }\n  uom: { type: string }`))
      .filter(({ file }) => file === INVOICE).map(({ code, path, message, fix }) => [code, path.join('.'), message, fix])
    for (const type of ['type: integer', 'type: string, format: decimal']) {
      expect(errors(type, 'uom')).toEqual([])
      expect(errors(type, 'pieces')).toEqual([['UNKNOWN_OBJECT_FIELD', 'fields.pieces.unit_field', 'The field "pieces" cannot hold the unit of "pieces": it is the number itself.', `Write the name of another field of the type "string" in line 9 of ${INVOICE}, or write "unit" with the unit itself.`]])
      expect(errors(type, 'nowhere.uom')).toEqual([['UNKNOWN_OBJECT_FIELD', 'fields.pieces.unit_field', 'There is no thing and no object "nowhere" in this package, so nobody knows the unit of "pieces".', 'Write the name of the table, with "_" in place of "-", and the one of its field that holds the unit, such as material.unit.']])
    }
  })
})
