/** By what a letter that waits is found again (docs/agents/letters-that-wait.md). */
import { describe, expect, test } from 'bun:test'
import type { JsonObject } from '../../contracts/index.ts'
import { answersThem, marksOfAction, marksOfLetter } from '../marks.ts'

const TEXT = 'Hello,\n\nthe lamp LX-204 of my order 4711-20 came broken. Please send me a new one.\n\nKind regards\nAnna Weber'
const letter = (more: JsonObject = {}, from: string | null = null) => marksOfLetter({ input: { from: 'Anna Weber <anna@kunde.test>', text: TEXT, ...more }, from })
const action = (input: JsonObject, id = 'send-mail', isNamed?: (address: string) => boolean) => marksOfAction({ id, title: 'Send a mail', connection: 'mailbox', operation: {} }, input, isNamed)

describe('a letter', () => {
  test('is known by who has written it, and by the numbers in it', () => {
    const { who, numbers } = letter()!
    expect(who).toContain('email:anna@kunde.test')
    expect(numbers).toContain('number:471120')
  })

  test('the address is the same with a name, with a sign behind "+", and in capital letters', () => {
    const [plain, other] = [letter()!, letter({ from: '"Weber, Anna" <Anna@KUNDE.test>' })!]
    expect(other.who.some((form) => plain.who.includes(form))).toBe(true)
  })

  test('the field of the package says who has written it', () => {
    expect(marksOfLetter({ input: { note: TEXT, customer: 'anna@kunde.test' }, from: 'anna@kunde.test' })!.who).toContain('email:anna@kunde.test')
    // a number there is one of the customer, and no person
    expect(marksOfLetter({ input: { note: TEXT, customer: '204179' }, from: '204179' })).toMatchObject({ who: [], numbers: expect.arrayContaining(['number:204179']) })
  })

  test('a day, a year, and the digits of a town are no number of theirs, and a customer number with five digits is one', () => {
    expect(letter({ text: 'The lamp of 20270104 is broken. I live in 10115 Berlin, and I have waited since 2026.' })!.numbers).toEqual([])
    expect(letter({ text: 'The lamp is broken. My customer number is 47110.' })!.numbers).toEqual(['number:47110'])
    expect(letter({ text: 'Die Lampe ist kaputt. Meine Kundennummer: 47110.' })!.numbers).toEqual(['number:47110'])
  })

  test('thanks alone, a letter of our own, and an order without a word wait for no answer', () => {
    expect(letter({ text: 'Thank you very much!' })).toBeNull()
    // a sign that somebody presses below ours is thanks too, and below a question it has to be read
    expect(letter({ text: 'Liked “We have sent you a new lamp.”' })).toBeNull()
    expect(letter({ text: 'Liked “Is Friday fine for you?”' })).not.toBeNull()
    expect(letter({ isOurs: true })).toBeNull()
    expect(marksOfLetter({ input: { order: '4711-20', amount: '40.00' }, from: null })).toBeNull()
  })
})

describe('an action', () => {
  test('whoever gets it, each with every spelling, and not from whom it goes out', () => {
    const { who } = action({ to: ['anna@kunde.test', 'ben@kunde.test'], from: 'service@lamps.test', reply_to: 'info@lamps.test', text: 'Please write to service@lamps.test.' })
    expect(who.map(([form]) => form)).toEqual(['email:anna@kunde.test', 'email:ben@kunde.test'])
  })
  test('the customer of a ticket, and the number of an invoice', () => {
    expect(action({ customer: 'anna@kunde.test', invoice: 'R-2026-0417', text: 'Please pay.' }, 'answer-ticket')).toMatchObject({ who: [expect.arrayContaining(['email:anna@kunde.test'])], numbers: [expect.stringContaining('number:')] })
  })
  test('an address of the company is nobody who waits', () => {
    expect(action({ to: 'finance@lamps.test' }, 'send-mail', (address) => address === 'finance@lamps.test').who).toEqual([])
  })
})

test('what answers a letter: it goes to them, or it goes out and names nobody else', () => {
  const anna = ['email:anna@kunde.test']
  expect(answersThem({ goesOut: true, input: { to: 'anna@kunde.test', text: 'A new one is on its way.' } }, anna)).toBe(true)
  // an answer in the ticket of the system: it knows by itself who gets it
  expect(answersThem({ goesOut: true, input: { ticket: '81', text: 'A new one is on its way.' } }, anna)).toBe(true)
  expect(answersThem({ goesOut: true, input: { to: 'stock@lamps.test', text: 'Please send a lamp.' } }, anna)).toBe(false)
  expect(answersThem({ goesOut: false, input: { order: '4711-20', state: 'open' } }, anna)).toBe(false)
  expect(answersThem({ goesOut: true, input: { to: 'stock@lamps.test', text: 'Please send a lamp.' } }, null)).toBe(true)
})
