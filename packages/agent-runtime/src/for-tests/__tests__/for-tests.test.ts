import { describe, expect, test } from 'bun:test'
import { MAIL_LANGUAGES } from '@nexgile/agent-spec/mails'
import { type Line, mailText, wordsOfMail } from '../../people/mail/texts.ts'
import { codeMail, outsideMail, type OutsideMail } from '../../people/outside/words.ts'
import { codeForVisitor } from '../../public-agents/words.ts'
import { letterOf } from '../../usage/letter.ts'
import type { Json } from '../../contracts/index.ts'
import { areaInWords, isForTests } from '../index.ts'

const ZONE = 'Europe/Berlin'
const UNTIL = new Date('2027-01-08T11:00:00Z')
const LINK = 'https://agents.example.com/areas/finance/inbox/a1'
const line = (more: Partial<Line> = {}): Line => ({ about: 'approval', kind: 'asked', until: UNTIL, link: LINK, ...more })

/** Each email that leaves an area, out of the same things, for real work and for tests. */
const inside = (isTest?: boolean, lines: Line[] = [line()], hasMore = false) => {
  const input = { area: { name: 'Finance', timeZone: ZONE, ...(isTest !== undefined && { isForTests: isTest }) }, lines, hasMore, inbox: 'https://agents.example.com/areas/finance/inbox' }
  return { ...mailText(input), designed: wordsOfMail(input) }
}
const outside = (isTest?: boolean, more: Partial<OutsideMail> = {}) =>
  outsideMail({
    kind: 'asked', language: 'en', name: 'Mia Muster', until: UNTIL, from: 'Annual accounts', words: { subject: 'Is this your address?', text: 'please say whether it is right.' },
    area: { name: 'Finance', timeZone: ZONE, ...(isTest !== undefined && { isForTests: isTest }) }, ...more,
  }, 'https://agents.example.com/answer/finance#a.1.b')
const report = (isTest?: boolean, language: 'en' | 'de' = 'en') =>
  letterOf({
    language, area: 'Finance', ...(isTest !== undefined && { isForTests: isTest }), title: null, what: { by: 'package' }, each: 'monday', at: '07:00', days: { from: '2026-12-21', to: '2026-12-27' }, beside: null,
    total: { runs: 3, people: null, costUsd: '1.2', ofRuns: null, before: null } as unknown as Parameters<typeof letterOf>[0]['total'], file: 'csv', link: LINK, isTest: false, replyTo: null,
  })

describe('what leaves an area for tests says so', () => {
  test('an email to somebody who works there: in the subject, and before everything else', () => {
    const { subject, text, designed } = inside(true)
    expect(subject).toBe('Test: Finance: an approval waits')
    expect(text).toStartWith('This comes from an area for tests, not from the real work.\n\nAn approval waits for you.')
    expect(designed.title).toBe(subject)
    expect(designed.paragraphs[0]).toBe('This comes from an area for tests, not from the real work.')
    expect(inside(true, [line(), line({ about: 'question' })]).subject).toBe('Test: Finance: 2 things wait')
    expect(inside(true, [line(), line({ about: 'question' })]).designed.paragraphs[0]).toBe('This comes from an area for tests, not from the real work.')
    expect(inside(true, [line()], true).subject).toBe('Test: Finance: more than 1 things wait')
  })

  test('also where a package has its own words, which know of no area', () => {
    const { subject, text } = inside(true, [line({ own: { subject: 'Refund of 300 EUR', text: 'Ada wants her money back.' } })])
    expect(subject).toBe('Test: Refund of 300 EUR')
    expect(text).toStartWith('This comes from an area for tests, not from the real work.\n\nAda wants her money back.')
  })

  test('a text that can hurt somebody is urgent there too: nothing in its subject says that it can wait', () => {
    const { subject, text, designed } = inside(true, [line({ about: 'harm', until: null })])
    expect(subject).toBe('Finance: look at a text now, somebody may need help')
    expect(text).toStartWith('It came into an area for tests. Look at it all the same: whoever wrote it may mean it.\n\n')
    expect(`${text}${designed.paragraphs.join()}`).not.toContain('not from the real work')
  })

  test('an email to somebody outside, who knows of no areas: before the greeting, because that goes on in the same sentence', () => {
    const { subject, text, html } = outside(true)
    expect(subject).toBe('Test: Is this your address?')
    expect(text).toStartWith('This is a test. It is about nothing real.\n\n')
    expect(html).toContain('<title>Test: Is this your address?</title>')
    expect(html.indexOf('This is a test.')).toBeLessThan(html.indexOf('Mia Muster'))
  })

  test.each(['remind', 'again', 'taken_back', 'settled'] as const)('so does the one after it: %s', (kind) => {
    for (const language of MAIL_LANGUAGES) {
      const [real, tried] = [outside(false, { kind, language }), outside(true, { kind, language })]
      expect(tried.subject).toBe(`Test: ${real.subject}`)
      expect(tried.text).toMatch(language === 'de' ? /^Das ist ein Test\. Es geht um nichts Echtes\.\n\n/ : /^This is a test\. It is about nothing real\.\n\n/)
      expect(tried.text).toEndWith(real.text)
    }
  })

  test('the emails with a code', () => {
    for (const isForTests of [true, false]) {
      const mails = MAIL_LANGUAGES.flatMap((language) => [codeMail({ language, code: '123456', minutes: 10, area: { name: 'Finance', isForTests } }), codeForVisitor({ language, code: '123456', minutes: 10, name: 'Help', id: 'm1', isForTests, replyTo: null }, null)])
      for (const { subject, text } of mails) expect([subject.startsWith('Test: '), /^(This is a test|Das ist ein Test)\./.test(text)]).toEqual([isForTests, isForTests])
    }
  })

  test('a planned report', () => {
    expect(report(true).subject).toBe('Test: Use by package: 21 December 2026 to 27 December 2026')
    expect(report(true).text).toContain('the area Finance (test area), ')
    expect(report(true, 'de').text).toContain('des Bereichs Finance (Testbereich), ')
  })

  test('a name in a sentence', () => {
    expect([areaInWords('Finance', true), areaInWords('Finanzen', true, 'de'), areaInWords('Finance', false), areaInWords('Finance', undefined, 'de')]).toEqual(['Finance (test area)', 'Finanzen (Testbereich)', 'Finance', 'Finance'])
  })
})

test('nothing from an area for real work has a word of it, whatever else the settings hold', () => {
  for (const settings of [null, {}, { forTests: false }, { forTests: 'true' }, { development: true }, []] as Json[]) expect(isForTests({ settings })).toBe(false)
  expect(isForTests({ settings: { forTests: true } })).toBe(true)
  for (const made of [inside, outside, report] as Array<(isTest?: boolean) => object>) {
    expect(made(false)).toEqual(made())
    expect(JSON.stringify(made())).not.toMatch(/\btest|nothing real|not from the real work/i)
  }
})
