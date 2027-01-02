import { describe, expect, test } from 'bun:test'
import type { JsonObject } from '../../contracts/index.ts'
import { type ActionNames, mayReach, reachedBy, writersIn } from '../reaches.ts'

const action = (id: string, more: Partial<ActionNames> = {}): ActionNames => ({ id, title: 'Do it', connection: 'shop', operation: { operation: id }, ...more })
const of = (names: ActionNames, input: JsonObject): string => {
  const { phones, isNearby, emails } = reachedBy(names, input)
  return [...phones, ...(isNearby ? ['nearby'] : []), ...emails].join(' ')
}

describe('whose telephone rings', () => {
  test.each<[string, ActionNames, JsonObject, string]>([
    ['a number in the field that says who gets it', action('send-text'), { to: '+49 170 1234567', text: 'Hello' }, '491701234567'],
    ['with two zeros, and as one dials it at home', action('send-text'), { to: '0049 (0)170 1234567' }, '491701234567'],
    ['as a service for text messages writes it', action('send-sms'), { recipients: [{ msisdn: 491701234567 }, { msisdn: 81312345678 }], message: 'Hello' }, '491701234567 81312345678'],
    ['Twilio for WhatsApp', action('create-message', { connection: 'twilio', operation: { method: 'POST', path: '/Messages.json' } }), { To: 'whatsapp:+14155550123', From: 'whatsapp:+49301234567', Body: 'Hello' }, '14155550123'],
    ['beside the word SMS', action('sms'), { phone: '+81 3 1234 5678', text: 'Hello' }, '81312345678'],
    ['by the title alone', action('tell-them', { title: 'Call the customer' }), { customer: { phoneNumber: '+81312345678' } }, '81312345678'],
    ['by the name of the connection', action('post', { connection: 'sms-gateway' }), { mobile: '+81312345678' }, '81312345678'],
    ['in German', action('benachrichtigen'), { Empfänger: '+49 170 1234567', Nachricht: 'Hallo' }, '491701234567'],
    ['with a word that says that somebody hears of it', action('notify'), { phone: '+49 170 1234567', message: 'Hello' }, '491701234567'],
    ['as people write it at home', action('send-text'), { to: '0170 1234567' }, 'nearby'],
    ['ten digits in the United States', action('send-sms'), { to: '(212) 555-0123' }, 'nearby'],
    ['a call', action('start-call', { title: 'Start a call' }), { callee: '+49 30 1234567', script: 'Hello' }, '49301234567'],
  ])('%s', (_, names, input, expected) => expect(of(names, input)).toBe(expected))

  test.each<[string, ActionNames, JsonObject]>([
    ['a customer whose number is saved', action('create-customer'), { name: 'Otto', phone: '+49 170 1234567', email: 'otto@northwind.test' }],
    ['a ticket with the number of whoever calls', action('create-ticket'), { phone: '+49 170 1234567', subject: 'No water', text: 'Since this morning' }],
    ['a call that is written down', action('log-call'), { phone: '+49 170 1234567', text: 'They want a refund' }],
    ['a text that is taken back', action('cancel-sms'), { to: '+49 170 1234567' }],
    ['the telephone from which it goes out', action('send-sms'), { from: '+49 170 1234567', text: 'Hello' }],
    ['the one to which somebody answers', action('send-message'), { to: 'otto@northwind.test', replyTo: '+49 170 1234567' }],
    ['a message from a form, with both', action('send-message'), { email: 'otto@northwind.test', phone: '+49 170 1234567', message: 'Hello' }],
    ['the number of a customer', action('send-letter'), { recipientId: '12345678', text: 'Hello' }],
    ['the number of an order', action('send-order'), { to: 'Otto', order: '4711000123' }],
    ['a number in the text', action('send-sms'), { channel: 'C024BE91L', text: 'Call +49 170 1234567' }],
    ['the number of a customer, filled up with zeros', action('send-letter'), { to: '0000047110' }],
    ['a date', action('send-text'), { to: '2027-01-04' }],
    ['money to an account', action('pay'), { to: 'DE02120300000000202051', amount: '12.50' }],
  ])('not: %s', (_, names, input) => expect(reachedBy(names, input).phones.length > 0 || reachedBy(names, input).isNearby).toBe(false))
})

test('emails, each once and in small letters', () => {
  expect(of(action('send-mail'), { to: ['Otto <Otto@Northwind.test>', 'otto@northwind.test'], cc: 'ada@acme.test', replyTo: 'shop@acme.test', body: 'write to x@y.test' })).toBe('otto@northwind.test ada@acme.test')
  expect(of(action('create-draft'), { to: 'otto@northwind.test' })).toBe('')
})

describe('ready connections for chat programs', () => {
  const ready = (app: string, id: string): ActionNames => action('tell', { app, connection: app, operation: { action: id } })
  test('one person in Telegram, and no group, and not without a sound', () => {
    expect(of(ready('telegram', 'send-message'), { chat: '4711000123', text: 'Hello' })).toBe('nearby')
    expect(of(ready('telegram', 'send-message'), { chat: '-1004711000123', text: 'Hello' })).toBe('')
    expect(of(ready('telegram', 'send-message'), { chat: '4711000123', text: 'Hello', quiet: true })).toBe('')
    expect(of(ready('telegram', 'delete-message'), { chat: '4711000123', message: '12' })).toBe('')
    expect(of(ready('x', 'write-message'), { to: 'kimexample', text: 'Hello' })).toBe('nearby')
  })

  // that the catalogue has these actions: `night-rest-catalogue.test.ts` of the Runtime's program
  test('before anybody has given an address', () => {
    expect(mayReach(ready('telegram', 'send-message'), {})).toBe('chat')
    expect(mayReach(ready('slack', 'message-person'), { properties: { person: { type: 'string' } } })).toBeNull()
    expect(mayReach(ready('jira', 'move-issue'), { properties: { to: { type: 'string' } } })).toBeNull()
    expect(mayReach(ready('gmail', 'send-mail'), { properties: { to: { type: 'array', items: { type: 'string', format: 'email' } } } })).toBe('email')
  })
})

test('who has just written is known again, however the number stands there', () => {
  const wrote = writersIn({ From: 'whatsapp:+491701234567', To: 'whatsapp:+49301234567', Body: 'Is it open today?', message: { chat: { id: 4711000123 }, text: 'x' } })
  expect([...wrote]).toEqual(['491701234567', '4711000123'])
  for (const to of ['+49 170 1234567', '0049 (0)170 1234567', '491701234567']) expect(reachedBy(action('send-sms'), { to, text: 'Yes' }).asWritten.every((one) => wrote.has(one))).toBe(true)
  expect(reachedBy(action('send-sms'), { to: '+81 3 1234 5678' }).asWritten.some((one) => wrote.has(one))).toBe(false)
  expect(reachedBy({ ...action('tell'), app: 'telegram', operation: { action: 'send-message' } }, { chat: '4711000123', text: 'Yes' }).asWritten).toEqual(['4711000123'])
  // a payment that is overdue has the number of a customer in it, and nobody has written
  expect(writersIn({ customer: { name: 'Otto', phone: '+49 170 1234567' } }).size).toBe(0)
})

test('what can be said of an action before it is done', () => {
  const text = { type: 'string' }
  const shape = (...names: string[]) => ({ properties: Object.fromEntries(names.map((name) => [name, text])) })
  expect(mayReach(action('send-sms'), shape('to', 'text'))).toBe('phone')
  expect(mayReach(action('notify'), shape('phone', 'message'))).toBe('phone')
  expect(mayReach(action('send-message'), shape('to', 'text'))).toBe('maybe')
  expect(mayReach(action('send-mail'), { properties: { to: { type: 'string', format: 'email' }, text } })).toBe('email')
  expect(mayReach(action('create-customer'), { properties: { name: text, email: { type: 'string', format: 'email' } } })).toBeNull()
  expect(mayReach(action('create-customer'), shape('name', 'phone'))).toBeNull()
  expect(mayReach(action('pay'), shape('amount', 'order'))).toBeNull()
  expect(mayReach(action('log-call'), shape('phone', 'text'))).toBeNull()
  expect(mayReach(action('send-sms'), { properties: { recipients: { type: 'array', items: { properties: { msisdn: { type: 'integer' } } } } } })).toBe('phone')
})
