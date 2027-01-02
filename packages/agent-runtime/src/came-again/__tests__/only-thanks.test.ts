import { describe, expect, test } from 'bun:test'
import type { JsonObject } from '../../contracts/index.ts'
import { differences } from '../compare.ts'
import { beginsWithThanks, cameWithThanks, isLetterOfThanks } from '../only-thanks.ts'

const FIRST: JsonObject = { mail: '18c2f0a1b2c3d4e5', from: 'Anna Meier <anna@example.test>', subject: 'Invoice 4711', text: 'Please pay invoice 4711 back, 900 euros.', sentAt: '2027-01-03T10:02:00Z', invoice: '4711', amount: '900.00', files: ['file-01950000-0000-4000-8000-000000000001'] }
const THANKS: JsonObject = { mail: '18c2f0a1b2c3d4f6', from: 'anna@example.test', subject: 'Re: Invoice 4711', text: 'Thank you so much!\n\nAnna', sentAt: '2027-01-03T12:40:00Z', invoice: '4711', files: [] }
const is = (now: JsonObject, { before = FIRST, ignore = [] as string[] } = {}): boolean => cameWithThanks(now, differences(before, now, { ignore: new Set(ignore) }), new Set(ignore))

describe('what comes for a case says nothing but thanks', () => {
  test('a mail with a new number, a new time and the title of an answer', () => {
    expect(is(THANKS)).toBe(true)
  })

  test.each<[string, JsonObject]>([
    ['another amount', { amount: '90.00' }],
    ['a file', { files: ['file-01950000-0000-4000-8000-000000000002'] }],
    ['a file in the place of the mail', { mail: 'file-01950000-0000-4000-8000-000000000002' }],
    ['another title', { subject: 'Please cancel it' }],
    ['a title that asks', { subject: 'Re: what about the rest\nof it' }],
    ['more words', { text: 'Thank you! It is 90 euros, by the way.' }],
    ['a question', { text: 'Thank you! And when?' }],
    ['a yes', { text: 'Yes, thank you!' }],
    ['a word in another field', { note: 'Stop' }],
    ['a number', { pieces: 3 }],
    ['a tick', { isUrgent: true }],
    ['a day that somebody wishes', { deliveryDate: '2027-02-01' }],
    ['a day without a name', { date: '2027-02-01' }],
    ['another address for the answers', { email: 'new@example.test' }],
    ['a way', { to: 'Hamburg' }],
    ['a word where a number of the mail stands', { mail: 'cancelled' }],
    ['a message that is one word', { message: 'Stop' }],
  ])('not with %s', (_, more) => {
    expect(is({ ...THANKS, ...more })).toBe(false)
  })

  test('what the package leaves out counts here neither', () => {
    expect(is({ ...THANKS, round: 3 })).toBe(false)
    expect(is({ ...THANKS, round: 3 }, { ignore: ['round'] })).toBe(true)
  })

  test('without a word of thanks nothing is', () => {
    const { text: _, ...rest } = THANKS
    expect(is({ ...rest, text: FIRST.text! })).toBe(false)
    expect(is(FIRST)).toBe(false)
    expect(is({ ...FIRST, text: null })).toBe(false)
  })

  test('a yes that is a no now is something else', () => {
    expect(is({ ...THANKS, agrees: false }, { before: { ...FIRST, agrees: true } })).toBe(false)
    expect(is({ ...THANKS, agrees: false })).toBe(true)
  })
})

describe('below it stands the letter before', () => {
  const older = (...texts: string[]): JsonObject => ({ older: texts.map((text) => ({ head: 'On 3 January we wrote:', text })) })

  test('that only tells something', () => {
    expect(is({ ...THANKS, ...older('We have sent you the money. Questions? Write to us.', 'May I have it back?') })).toBe(true)
  })

  test('that asks: then it is an answer, whatever it means', () => {
    expect(is({ ...THANKS, ...older('Shall we send it to your old account?', 'Please pay it back.') })).toBe(false)
    expect(is({ ...THANKS, older: 'On 3 January we wrote:\nShall we send it to your old account?' })).toBe(false)
  })

  test('in a list of messages', () => {
    const wrote = (text: string): JsonObject => ({ from: 'shop@example.test', text, at: '2027-01-03T11:00:00Z' })
    const [asks, tells] = [wrote('Shall we send it to your old account?'), wrote('The money is on its way.')]
    const last: JsonObject = { from: 'anna@example.test', text: 'Merci beaucoup !', at: '2027-01-03T12:00:00Z' }
    expect(is({ messages: [tells, last] }, { before: { messages: [tells] } })).toBe(true)
    expect(is({ messages: [asks, last] }, { before: { messages: [asks] } })).toBe(false)
    // two came at once, and the second one is no thanks
    expect(is({ messages: [tells, last, { ...last, text: 'One more thing: it is 90 euros.' }] }, { before: { messages: [tells] } })).toBe(false)
  })
})

describe('a mail as a ready connection tells it', () => {
  const MAIL: JsonObject = {
    mail: '18c2f0a1b2c3d4f6', conversation: '18c2f0a1b2c3d4e5', from: 'anna@example.test', fromName: 'Anna Meier', to: ['help@shop.test'], cc: [], subject: 'Re: Your order A-17', at: '2027-01-03T12:40:00Z', isUnread: true,
    labels: ['INBOX', 'UNREAD'], sender: 'proven', text: 'Vielen Dank für die schnelle Hilfe!\n\nViele Grüße\nAnna Meier', older: [{ head: 'Am 3. Januar schrieben wir:', text: 'Die Lampe ist unterwegs.' }], passesOn: false, isAutomatic: false, files: [],
  }

  test('with a known title or none', () => {
    for (const subject of ['Re: Your order A-17', 'AW: Ihre Bestellung', '', null, 'Danke!']) expect(isLetterOfThanks({ ...MAIL, subject })).toBe(true)
  })

  test.each<[string, JsonObject]>([
    ['a file', { files: [{ file: 'f-1', name: 'damage.jpg' }] }],
    ['a file that only its system counts', { files: 2 }],
    ['a file of which its system only says that it is there', { hasFiles: true }],
    ['the letter of somebody else that is passed on', { passesOn: true }],
    ['a title that says what it wants', { subject: 'Please cancel order A-17' }],
    ['a question of ours below it', { older: [{ head: null, text: 'Shall we send it to your new address?' }] }],
    ['no words', { text: null }],
    ['other words', { text: 'Thank you. The lamp is broken.' }],
  ])('not with %s', (_, more) => {
    expect(isLetterOfThanks({ ...MAIL, ...more })).toBe(false)
  })

  const withSign = (text: string, below: string | null, more: JsonObject = {}): boolean => isLetterOfThanks({ ...MAIL, text, older: below === null ? [] : [{ head: 'shop@example.test wrote:', text: below }], ...more })
  test('only a sign, below a letter of ours that waits for nothing', () => {
    for (const sign of ['👍', '❤️', '🎉', '👍🏽\n\nAnna Meier']) expect([sign, withSign(sign, 'The lamp is on its way. If you have any questions, please write to us.')]).toEqual([sign, true])
    expect(withSign('👍', null, { text: 'Liked “The lamp is on its way.”' })).toBe(true)
  })
  test.each<[string, boolean]>([
    ['below a question', withSign('👍', 'Is Friday fine for you?')],
    ['below a letter that wants an answer without a question mark', withSign('👍', 'We come on Friday at 10. Please confirm it.')],
    ['below a letter that nobody knows', withSign('👍', null)],
    ['below one of which only the beginning came along', withSign('Liked “We come on Fri…”', null)],
    ['a thumb down', withSign('👎', 'The lamp is on its way.')],
    ['a question mark', withSign('Questioned “The lamp is on its way.”', null)],
    ['something else', withSign('😂', 'The lamp is on its way.')],
    ['one that was taken back', withSign('Removed a like from “The lamp is on its way.”', null)],
    ['a wish below it', withSign('👍\nPlease send two of them', 'The lamp is on its way.')],
    ['a file', withSign('👍', 'The lamp is on its way.', { files: [{ name: 'damage.jpg' }] })],
  ])('a sign %s is a letter like any other', (_, is) => expect(is).toBe(false))

  test('something else has happened there, such as a task that is done', () => {
    expect(isLetterOfThanks({ task: '12', title: 'Thank you cards', isDone: true })).toBe(false)
    expect(isLetterOfThanks({})).toBe(false)
  })
})

describe('what a run begins with', () => {
  const EVENT: JsonObject = { order: 'A-17', email: 'anna@example.test', name: 'Anna Meier', message: 'Merci !', pieces: 2 }

  test('a tick in a table is no sign that somebody has pressed', () => {
    expect(beginsWithThanks({ rows: [{ message: 'The lamp is on its way.' }, { paid: '✅' }] })).toBe(false)
    expect(beginsWithThanks({ comments: [{ text: 'The lamp is on its way.' }, { text: '✅' }] })).toBe(false)
  })
  test('may say who writes, and which order it is about', () => {
    expect(beginsWithThanks(EVENT)).toBe(true)
    expect(beginsWithThanks({ letter: { ...THANKS } })).toBe(true)
  })

  test.each<[string, JsonObject]>([
    ['a word that can be a wish', { topic: 'cancellation' }],
    ['a tick', { callMeBack: true }],
    ['a day', { visit: '2027-02-01' }],
    ['a day as people write it', { visit: '1.2.2027' }],
    ['a file', { photo: 'file-01950000-0000-4000-8000-000000000001' }],
    ['a second text', { reason: 'It does not fit.' }],
    ['no words of thanks', { message: '' }],
  ])('not with %s', (_, more) => {
    expect(beginsWithThanks({ ...EVENT, ...more })).toBe(false)
  })
})
