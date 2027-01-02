import { describe, expect, test } from 'bun:test'
import { placeAfter, sameSender, senderOfMail } from '../senders.ts'

describe('who has sent it', () => {
  test('is the same however it is written', () => {
    for (const written of ['mia@example.org', 'Mia@Example.ORG', ' mia@example.org\n', 'Mia Lang <mia@example.org>', '"Lang, Mia" <MIA@example.org> ']) expect([written, sameSender(written)]).toEqual([written, 'mia@example.org'])
    // a number of a customer is no address, and is what it is
    expect(sameSender('K-4711')).toBe('k-4711')
    // the name in front is chosen by whoever sends it
    expect(sameSender('anna@example.org <mia@example.org>')).toBe('mia@example.org')
    for (const nobody of ['', '  ', '\n']) expect(sameSender(nobody)).toBeNull()
  })

  test('is known of an email only: elsewhere "from" is a list or a state', () => {
    expect(senderOfMail({ mail: 'm-1', from: 'mia@example.org' })).toBe('mia@example.org')
    expect(senderOfMail({ card: 'c-1', from: 'To do' })).toBeNull()
    expect(senderOfMail({ mail: 'm-1', from: null })).toBeNull()
    expect(senderOfMail({ mail: 'm-1' })).toBeNull()
  })

  test('is whoever has written the letter that a colleague has passed on, and the colleague where nobody knows that they are one', () => {
    const passed = { mail: 'm-1', from: 'eddie@shop.test', subject: 'FW: My lamp', text: 'Please answer.\n\nFrom: anna@example.org\nSent: Monday, 30 November 2026 09:12\nTo: eddie@shop.test\nSubject: My lamp\n\nIt is broken.' }
    expect([senderOfMail({ ...passed, to: ['service@shop.test'] }), senderOfMail(passed), senderOfMail(passed, (address) => address === 'eddie@shop.test')]).toEqual(['anna@example.org', 'eddie@shop.test', 'anna@example.org'])
  })

  test('is whoever has filled in the form, and the form itself where nobody knows that', () => {
    const form = { mail: 'm-1', from: 'noreply@shop.test', to: ['service@shop.test'] }
    expect(senderOfMail({ ...form, text: 'E-Mail: anna@example.org' })).toBe('anna@example.org')
    expect(senderOfMail({ ...form, answersTo: ['anna@example.org'] })).toBe('anna@example.org')
    expect(senderOfMail({ ...form, text: 'My lamp is broken.' })).toBe('noreply@shop.test')
  })
})

test('the next one of a sender stands an hour behind the last one that waits, and never in front of where it came', () => {
  const at = new Date('2027-01-02T07:00:00Z')
  expect(placeAfter(null, at)).toBeUndefined()
  expect(placeAfter(new Date('2027-01-02T06:59:00Z'), at)).toEqual(new Date('2027-01-02T07:59:00Z'))
  expect(placeAfter(new Date('2027-01-02T03:00:00Z'), at)).toBeUndefined()
  expect(placeAfter(new Date('2027-01-03T03:00:00Z'), at)).toEqual(new Date('2027-01-03T04:00:00Z'))
})
