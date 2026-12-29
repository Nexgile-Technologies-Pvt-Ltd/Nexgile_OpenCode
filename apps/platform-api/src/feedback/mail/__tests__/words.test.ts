import { describe, expect, test } from 'bun:test'
import { FEEDBACK_LIMITS } from '@nexgile/platform-client'
import { withoutForwardHead, wordsOfMail } from '../words.ts'

const WORDS = 'My basket is empty after I sign in.\n\nI had three things in it.'

describe('the head of a forwarded message goes, whatever program wrote it', () => {
  test.each([
    ['Gmail', `---------- Forwarded message ---------\nFrom: Ann Shopper <ann@shop.test>\nDate: Mon, 21 Dec 2026 at 10:12\nSubject: Basket\nTo: <help@nordwind.test>\n\n\n${WORDS}`],
    ['Gmail, with a line that it broke', `---------- Forwarded message ---------\nFrom: Ann Shopper <ann@shop.test>\nDate: Mon, 21 Dec 2026 at 10:12\nSubject: Basket is empty and nothing\nhelps\nTo: Help <help@nordwind.test>, Sales\n<sales@nordwind.test>\n\n${WORDS}`],
    ['Outlook', `________________________________\nFrom: Ann Shopper <ann@shop.test>\nSent: Monday, December 21, 2026 10:12 AM\nTo: Help <help@nordwind.test>\nSubject: Basket\n\n${WORDS}`],
    ['Outlook without a line', `From: Ann Shopper\nSent: Monday, December 21, 2026 10:12 AM\nTo: Help\nSubject: Basket\n\n${WORDS}`],
    ['Outlook in German', `-----Ursprüngliche Nachricht-----\nVon: Ann Shopper <ann@shop.test>\nGesendet: Montag, 21. Dezember 2026 10:12\nAn: Hilfe\nBetreff: Warenkorb\n\n${WORDS}`],
    ['Apple Mail', `Begin forwarded message:\n\nFrom: Ann Shopper <ann@shop.test>\nSubject: Basket\nDate: 21 December 2026 at 10:12:00 CET\nTo: help@nordwind.test\n\n${WORDS}`],
    ['Apple Mail, quoted', `> Begin forwarded message:\n>\n> From: Ann Shopper <ann@shop.test>\n> Subject: Basket\n> Date: 21 December 2026\n>\n${WORDS}`.replace(/>\n/g, '\n')],
    ['Apple Mail in French', `Début du message transféré :\n\nDe: Ann Shopper\nObjet: Panier\nDate: 21 décembre 2026\n\n${WORDS}`],
    ['a page as Markdown', `**From:** Ann Shopper\n**Sent:** Monday\n**Subject:** Basket\n\n${WORDS}`],
  ])('%s', (_, text) => {
    expect(withoutForwardHead(text).trim()).toBe(WORDS)
    expect(wordsOfMail('Fwd: Basket', text)).toEqual({ title: 'Basket', body: WORDS })
  })

  test('a note above it stays', () => {
    expect(wordsOfMail('FW: Basket', `The third one this week.\n\n---------- Forwarded message ---------\nFrom: Ann <ann@shop.test>\nSubject: Basket\n\n${WORDS}`)?.body).toBe(`The third one this week.\n\n${WORDS}`)
  })

  test('only the first one: who spoke in a longer conversation can still be told apart', () => {
    const second = 'From: Ben\nSubject: Basket\n\nWe look at it.'
    expect(withoutForwardHead(`From: Ann\nSubject: Basket\n\n${WORDS}\n\n${second}`)).toBe(`${WORDS}\n\n${second}`)
  })

  test.each([
    ['an email that was written to us', WORDS],
    ['a list with colons and no subject', 'Steps: sign in\nThen: open the basket\n\nIt is empty.'],
    ['a word with a colon in a sentence', 'Subject to change: nothing.'],
    ['lines of a table', '----------\nA: 1\nB: 2\n----------\n\nThe sums are wrong.'],
  ])('%s stays as it is', (_, text) => {
    expect(withoutForwardHead(text)).toBe(text)
  })
})

describe('the title and the words', () => {
  test.each([
    ['Fwd: Basket', 'Basket'],
    ['WG: AW: Re: Basket', 'Basket'],
    ['RE[2]: Fw: Basket', 'Basket'],
    ['Return: the button does nothing', 'Return: the button does nothing'],
    ['Basket\r\n is empty', 'Basket is empty'],
    ['Write to ann@shop.test', 'Write to …@shop.test'],
  ])('%s', (subject, title) => {
    expect(wordsOfMail(subject, WORDS)?.title).toBe(title)
  })

  test('without a subject the first words are the title; without words the subject is what it says; with neither it says nothing', () => {
    expect(wordsOfMail('Fwd:', WORDS)).toEqual({ title: 'My basket is empty after I sign in.', body: WORDS })
    expect(wordsOfMail('Fwd: Basket is empty', ' \n\u200B\n ')).toEqual({ title: 'Basket is empty', body: 'Basket is empty' })
    expect(wordsOfMail('Fwd: ', '\u00A0\n')).toBeNull()
    expect(wordsOfMail('', '')).toBeNull()
  })

  test('addresses lose who they are of, controls and turned text go, and what is too long is cut', () => {
    const read = wordsOfMail('x', 'Call jane.doe@shop.test\u202E now\u0007.\r\nThanks')!
    expect(read.body).toBe('Call …@shop.test now .\nThanks')
    const long = wordsOfMail('s'.repeat(500), 'w '.repeat(20_000))!
    expect([[...long.title].length, [...long.body].length]).toEqual([FEEDBACK_LIMITS.titleChars, FEEDBACK_LIMITS.bodyChars])
    expect(wordsOfMail('x', '\uD800 broken')!.body.isWellFormed()).toBe(true)
  })

  test('a text made to be slow is read at once', () => {
    const started = performance.now()
    // a line of dashes with a letter behind it: three thousand of them took 23 seconds
    for (const text of ['-'.repeat(200_000), `${'-'.repeat(200_000)}x`, `* ${'- '.repeat(100_000)}x`, '_ '.repeat(100_000), `${'a: '.repeat(60_000)}`, '> '.repeat(100_000), 'From: x\n'.repeat(30_000), '\n \n'.repeat(60_000), `${'* '.repeat(50_000)}forwarded message`]) wordsOfMail('Re: '.repeat(20_000), text)
    expect(performance.now() - started).toBeLessThan(3000)
  })
})
