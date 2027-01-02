import { describe, expect, test } from 'bun:test'
import { holdsPromise, isLetter, textsOfLetter } from '../fits.ts'

const TODAY = '2027-01-04'
const promise = (what: 'answer' | 'money' | 'send' | 'do', dueOn = '2027-01-08') => ({ what, dueOn })
const done = (action: string, input: object = {}, more: object = {}) => ({ action, input: input as never, isLetter: false, isLater: false, ...more })

describe('what somebody outside reads', () => {
  test.each([
    ['send-mail', 'Send a mail', { to: 'anna@example.test', text: 'x' }], ['write-to-customer', 'Write to the customer', { text: 'x' }], ['replyToTicket', 'Reply', { ticket: 4 }], ['antwort-senden', 'Antwort', {}],
    ['create-ticket', 'Create a ticket', { recipient: 'anna@example.test', text: 'x' }],
  ])('%s', (id, title, input) => expect(isLetter({ id, title }, input)).toBe(true))
  test.each([
    ['create-ticket', 'Create a ticket', { title: 'We will call you on Friday' }], ['create-draft', 'Write a draft', { to: 'anna@example.test', text: 'x' }], ['add-internal-note', 'Write a note', { text: 'x' }], ['book-refund', 'Book a refund', { amount: '5' }],
    ['mail-entwurf', 'Entwurf', { to: 'anna@example.test' }],
  ])('not %s', (id, title, input) => expect(isLetter({ id, title }, input)).toBe(false))

  test('only its texts, and no template', () => {
    const schema = { type: 'object', properties: { to: { type: 'string', format: 'email' }, text: { type: 'string' }, footer: { type: 'string', description: 'A template' } } }
    expect(textsOfLetter({ id: 'send-mail', title: 'Send' }, schema, { to: 'a@example.test', text: 'We will call you on Friday.', footer: 'We will call {{name}} on Friday.' })).toEqual(['We will call you on Friday.'])
  })
})

describe('who has it', () => {
  test.each([
    ['the order for what is sent', done('create-order', { article: 'LAMP-2' }), promise('send')],
    ['a repair that is booked', done('book-repair'), promise('do')],
    ['a refund for the money', done('book-refund', { amount: '49.00' }), promise('money')],
    ['a credit note for the money', done('create-credit-note'), promise('money')],
    ['an amount that goes out for the money', done('book-entry', { refundAmount: '49.00' }), promise('money')],
    ['a call that stands in a calendar', done('add-to-calendar', { title: 'Call Anna', start: '2027-01-08T09:00:00+01:00' }), promise('answer')],
    ['a task that names the day in words', done('create-task', { text: 'Please call Anna on Friday.' }), promise('answer')],
    ['whatever is done later', done('write-to-customer', {}, { isLetter: true, isLater: true }), promise('answer')],
  ])('%s', (_, action, of) => expect(holdsPromise(action, of, TODAY)).toBe(true))

  test.each([
    ['a label', done('label-mail'), promise('send')], ['a mail that is put away', done('archiveMail', {}, { isLater: true }), promise('answer')], ['another letter beside it', done('send-mail', {}, { isLetter: true }), promise('do')],
    ['an order, when it is about money', done('create-order'), promise('money')], ['a ticket without the day, when somebody wants to hear something', done('create-ticket', { text: 'Anna is waiting' }), promise('answer')],
    ['a ticket with another day', done('create-ticket', { due: '2027-01-15', text: 'on Thursday' }), promise('answer')],
  ])('not %s', (_, action, of) => expect(holdsPromise(action, of, TODAY)).toBe(false))
})
