/** How the words of an email are chosen, and how their values are written for the person who reads them (FLW-9). */
import { describe, expect, test } from 'bun:test'
import { checkTemplate, type ExprResult, type ExprType, type ExprTypes, type ExprValues } from '../../expr/index.ts'
import type { AskMail } from '../../schema/index.ts'
import { AROUND, deadlineFor, fillWords, languagesOf, MAIL_LANGUAGES, sayValue, untilWords, wordsFor, type Reader } from '../index.ts'

const words = (subject: string) => ({ subject, text: subject })
const EN: Reader = { language: 'en', timeZone: 'Europe/Berlin' }
const DE: Reader = { language: 'de', timeZone: 'Europe/Berlin' }
/** Node.js, Bun and browsers put different blanks into an amount. */
const plain = (text: string) => text.replace(/[\u00a0\u202f]/g, ' ')

describe('the language', () => {
  const both: AskMail = { texts: { de: words('Bitte'), en: words('Please') } }
  test('is the one of the reader when the package has it, and else the first', () => {
    expect(languagesOf(both)).toEqual(['en', 'de'])
    expect(wordsFor(both, 'de')).toEqual({ language: 'de', words: words('Bitte') })
    for (const other of [null, 'fr', '', 'DE', 'constructor']) expect(wordsFor(both, other).language).toBe('en')
    expect(wordsFor({ texts: { de: words('Bitte') } }, 'en')).toEqual({ language: 'de', words: words('Bitte') })
  })

  test('has every sentence around the words, and the name only where there is one', () => {
    for (const language of MAIL_LANGUAGES) {
      const around = AROUND[language]
      expect(around.greeting('Jonas Weber')).toContain('Jonas Weber,')
      expect(around.greeting(null)).toMatch(/^[A-Z][a-z]+( [A-Z][a-z]+)?,$/)
      expect(around.only('TOMORROW')).toContain('TOMORROW')
      expect([around.open, around.link, around.program].every((one) => one.length > 5)).toBe(true)
    }
  })
})

describe('a value is written as its reader says it', () => {
  const say = (value: string | number | boolean, type: ExprType, currency?: string) => {
    const result = { ok: true, value, type, ...(currency && { currency }) } as Extract<ExprResult, { ok: true }>
    return [plain(sayValue(result, EN)), plain(sayValue(result, DE))]
  }
  test.each([
    ['a day', '2027-01-05', { kind: 'date' }, undefined, ['5 January 2027', '5. Januar 2027']],
    ['a time, in the zone of the area', '2027-01-05T23:30:00Z', { kind: 'time' }, undefined, ['6 January 2027 at 00:30', '6. Januar 2027 um 00:30']],
    ['yes', true, { kind: 'boolean' }, undefined, ['yes', 'ja']],
    ['no', false, { kind: 'boolean' }, undefined, ['no', 'nein']],
    ['an amount', '8400', { kind: 'money', currency: 'EUR' }, 'EUR', ['€8,400.00', '8.400,00 €']],
    ['an amount with more digits than usual, which none loses', '0.125', { kind: 'money', currency: 'EUR' }, 'EUR', ['€0.125', '0,125 €']],
    ['a currency without a smaller one', '8400', { kind: 'money', currency: 'JPY' }, 'JPY', ['JP¥8,400', '8.400 ¥']],
    ['an amount below nothing', '-12.50', { kind: 'money', currency: 'EUR' }, 'EUR', ['-€12.50', '-12,50 €']],
    ['a year, which has no sign in it', 2027, { kind: 'whole' }, undefined, ['2027', '2027']],
    ['a large number', 1234567, { kind: 'whole' }, undefined, ['1,234,567', '1.234.567']],
    ['a number with its digits', '12.340', { kind: 'decimal' }, undefined, ['12.340', '12,340']],
    ['more digits than a computer usually counts', '123456789012345678.123456', { kind: 'decimal' }, undefined, ['123,456,789,012,345,678.123456', '123.456.789.012.345.678,123456']],
    ['a text, as it is', '<b>8,400 & more</b>', { kind: 'text' }, undefined, ['<b>8,400 & more</b>', '<b>8,400 & more</b>']],
  ] as const)('%s', (_, value, type, currency, both) => expect(say(value, type as ExprType, currency)).toEqual([...both]))

  test('the deadline is a day of the week and a time', () => {
    const at = new Date('2026-12-30T16:00:00Z')
    // one version of the calendar's words has a comma there, and the other none
    expect(deadlineFor(at, EN)).toEqual({ day: expect.stringMatching(/^Wednesday,? 30 December 2026$/), time: '30 December 2026 at 17:00' })
    expect(deadlineFor(at, DE)).toEqual({ day: 'Mittwoch, 30. Dezember 2026', time: '30. Dezember 2026 um 17:00' })
    expect(untilWords(at, 'en', 'Asia/Kolkata')).toBe('30 December 2026 at 21:30 GMT+5:30')
  })
})

describe('the words with their values', () => {
  const types: ExprTypes = { input: { kind: 'object', fields: { day: { type: { kind: 'date' } }, total: { type: { kind: 'money', currency: 'EUR' } }, note: { type: { kind: 'text' }, optional: true } } }, hasDeadline: true }
  const fill = (text: string, values: ExprValues) => {
    const { template, errors } = checkTemplate(text, types)
    expect(errors).toEqual([])
    return fillWords(template!, values, EN)
  }
  test('keep their lines and their signs', () => {
    const filled = fill('Until ${deadline.day}:\n"${input.day}" & ${input.total}', { input: { day: '2027-01-05', total: '12.5' }, deadline: { day: 'Monday', time: '17:00' } })
    expect(filled).toEqual({ ok: true, text: 'Until Monday:\n"5 January 2027" & €12.50' })
  })
  test('say which value is missing, and never guess it', () => {
    expect(fill('Note: ${input.note}', { input: { day: '2027-01-05', total: '12.5' } })).toMatchObject({ ok: false, problem: { code: expect.any(String), message: expect.stringContaining('input.note') } })
  })
  test('know the deadline only in an email', () => {
    expect(checkTemplate('${deadline.day}', { input: types.input! }).errors).toHaveLength(1)
    expect(checkTemplate('${deadline.week}', types).errors).toHaveLength(1)
  })
})
