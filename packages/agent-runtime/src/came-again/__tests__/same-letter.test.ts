import { expect, test } from 'bun:test'
import type { JsonObject } from '../../contracts/index.ts'
import { besideOf, letterIn, printOf, saysNothingMore } from '../same-letter.ts'

const TEXT = 'Hello,\n\nthe lamp that I have bought from you last week is broken. Please send me a new one.\n\nKind regards\nAnna Weber'
const FORM = { start: 'form', entry: undefined, from: null }

/** What a mailbox tells of a mail, and what the workflow begins with. */
const mail = (to: string, more: JsonObject = {}): Parameters<typeof letterIn>[0] => {
  const entry: JsonObject = { mail: `mail-17-${to.length}`, talk: `t-${to.length}`, from: 'Anna Weber <Anna@Kunde.test>', to: [to], cc: [], subject: 'Broken lamp', text: TEXT, older: [], isAutomatic: false, passesOn: false, files: [], at: '2027-03-01T09:00:00.000Z', isUnread: true, ...more }
  return { entry, input: { mail: entry.mail!, from: entry.from!, subject: entry.subject!, text: entry.text! }, from: 'anna@kunde.test', start: 'mail' }
}
/** Whether the second one is the letter of the first one, and came on another way. */
function isSame(first: Parameters<typeof letterIn>[0], second: Parameters<typeof letterIn>[0]): boolean {
  const [before, now] = [letterIn(first), letterIn(second)]
  if (!before || !now) return false
  const had = new Set(besideOf(before))
  return printOf(before) === printOf(now) && before.way !== now.way && saysNothingMore(now, (one) => had.has(one))
}
const info = 'info@lamps.test'
const service = 'service@lamps.test'

test('one letter to two of our addresses is one letter, and each comes on its own way', () => {
  expect(isSame(mail(service), mail(info))).toBe(true)
  expect(letterIn(mail(service))).toEqual({
    who: 'anna@kunde.test', words: 'hello the lamp that i have bought from you last week is broken please send me a new one kind regards anna weber', beside: ['["ours"]'],
    subject: { text: 'broken lamp', isSaid: true }, way: '["mail",["service@lamps.test"]]',
  })
  // the same address twice: a program that says the same each time writes so too
  expect(isSame(mail(service), mail(service, { mail: 'another' }))).toBe(false)
  // a workflow can take the number of the mail under any name. A number that the mailbox has not given to it is another thing
  const named = (to: string, number?: string): Parameters<typeof letterIn>[0] => { const one = mail(to); return { ...one, input: { ...one.input, reference: number ?? one.entry!.mail!, place: one.entry!.talk! } } }
  expect([isSame(named(service), named(info)), isSame(named(service, 'A-17'), named(info, 'A-18'))]).toEqual([true, false])
  // two mailboxes of the company, and both are in the head of the one letter
  const both = { to: [service, info] }
  expect(isSame({ ...mail(service, both), start: 'one' }, { ...mail(service, both), start: 'two' })).toBe(true)
})

test('whatever else the second one says makes it another letter', () => {
  const first = mail(service)
  const others: JsonObject[] = [
    { subject: 'Broken lamp, order 4711' }, { subject: 'Cancellation' }, { text: TEXT.replace('a new one', 'my money') }, { text: TEXT.replace('last week', 'last week?') }, { files: ['Receipt.pdf'] },
    { older: [{ from: 'you', text: 'Your offer 12' }] },
  ]
  for (const more of others) expect([more, isSame(first, mail(info, more))]).toEqual([more, false])
  for (const more of [{ files: [{ name: 'a.pdf', size: 10 }] }, { older: [{ text: 'Your offer 12' }], subject: 'Re: Your offer' }] as JsonObject[]) expect([more, isSame(mail(service, more), mail(info, more))]).toEqual([more, true])
  expect(isSame(mail(service, { files: [{ name: 'a.pdf', size: 10 }] }), mail(info, { files: [{ name: 'a.pdf', size: 11 }] }))).toBe(false)
  // two offers, and the same yes to each
  expect(isSame(mail(service, { older: 'Offer 12' }), mail(info, { older: 'Offer 13' }))).toBe(false)
  expect(isSame(mail(service, { subject: 'Re: Your offer' }), mail(info, { subject: 'Re: Your offer' }))).toBe(false)
  // somebody else writes the same
  expect(isSame(first, { ...mail(info), from: 'ben@kunde.test' })).toBe(false)
  // the second one says less
  expect(isSame(mail(service, { files: ['Receipt.pdf'] }), mail(info))).toBe(true)
  expect(isSame(first, mail(info, { subject: '' }))).toBe(true)
  expect(isSame(mail(service, { subject: null }), mail(info))).toBe(true)
  expect(isSame(mail(service, { subject: null }), mail(info, { subject: 'Urgent' }))).toBe(false)
})

test('the form of the website and a mail', () => {
  const form = (more: JsonObject = {}): Parameters<typeof letterIn>[0] => ({ ...FORM, input: { name: 'Anna Weber', email: 'anna@kunde.test', text: TEXT.replaceAll('\n', '\r\n'), language: 'en', ...more } })
  const [asMail, asForm] = [mail(service), form()]
  expect([isSame(asMail, asForm), isSame(asForm, asMail)]).toEqual([true, true])
  expect([isSame(asMail, form({ order: '4711' })), isSame(form({ order: '4711' }), asMail), isSame(form({ order: '4711' }), form({ order: '4712', to: info })), isSame(form({ wish: 'question' }), form({ wish: 'cancel', to: info }))]).toEqual([false, true, false, false])
  expect(isSame(form({ isUrgent: false }), form({ isUrgent: true, to: info }))).toBe(false)
  expect(isSame(form({ order: '4711', lines: [{ sku: 'A', count: 2 }] }), form({ order: '4711', lines: [{ sku: 'A', count: 2 }], to: info }))).toBe(true)
  expect(isSame(form({ order: '4711', lines: [{ sku: 'A', count: 2 }] }), form({ order: '4711', lines: [{ sku: 'A', count: 3 }], to: info }))).toBe(false)
  // what is written to us says more than what comes to us in copy
  const inCopy = { ...form({ to: info }), isOurs: false }
  expect([isSame(asForm, inCopy), isSame(inCopy, asForm)]).toEqual([true, false])
  // the package says that the number of a ticket says nothing
  const ticket = (number: string, more: JsonObject = {}) => ({ ...form({ ticket: number, ...more }), ignore: ['ticket'] })
  expect([isSame(ticket('T-1'), ticket('T-2', { to: info })), isSame(ticket('T-1'), ticket('T-2', { to: info, order: '4711' }))]).toEqual([true, false])
  // nobody knows who it is, or two can be
  expect([letterIn(form({ email: '' })), letterIn(form({ second: 'ben@kunde.test' }))]).toEqual([null, null])
  expect(letterIn(form({ to: service }))?.who).toBe('anna@kunde.test')
})

test('a few words, what a program writes, and what was cut off are no letter that anybody knows again', () => {
  for (const more of [{ text: 'Please call me back today.' }, { text: 'a b c d e f g h i j k' }, { isAutomatic: true }, { isCut: true }, { files: null, hasAttachments: true }, { files: 2 }, { files: [{ size: 3 }] }] as JsonObject[]) expect([more, letterIn(mail(service, more))]).toEqual([more, null])
  expect(letterIn({ ...mail(service), input: { mail: 'm-1' } })?.words).toStartWith('hello the lamp')
  expect(letterIn({ ...FORM, input: {} })).toBeNull()
  const many = Object.fromEntries(Array.from({ length: 61 }, (_, index) => [`field${index}`, `value ${index}`]))
  expect(letterIn({ ...FORM, input: { email: 'anna@kunde.test', text: TEXT, ...many } })).toBeNull()
})

test('signs that turn something round are told apart, and how a mail program writes is not', () => {
  const words = (text: string): string | undefined => letterIn({ ...FORM, input: { email: 'anna@kunde.test', text: `${TEXT} ${text}` } })?.words.slice(-12)
  expect(words('It costs 1,5')).not.toBe(words('It costs 15'))
  expect(words('It is -5')).not.toBe(words('It is 5'))
  expect(words('Can you?')).not.toBe(words('Can you.'))
  expect(words('“Anna’s”')).toBe(words('"Anna\'s"'))
  expect(words('*Anna*  Weber')).toBe(words('Anna\nWeber'))
})
