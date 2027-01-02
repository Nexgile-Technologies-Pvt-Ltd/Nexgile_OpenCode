/** The form of a word (CMP-4): that it is the business year of the company, and when that begins, or which days are its working days (#2215). What its fields save is what the format takes. */
import { afterEach, describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { holidayCalendars } from '@nexgile/agent-spec/holidays'
import { MapWordSchema } from '@nexgile/agent-spec/schema'
import { i18n, setupI18n, SUPPORTED_LANGUAGE_CODES } from '@nexgile/shared/i18n'
import { WordFields, withDays, withYear } from '../write/WordFields'

setupI18n()
afterEach(async () => { await i18n.changeLanguage('en') })
const START = { title: 'Fiscal year', description: 'The twelve months by which we count.' }
const WHOLE = { id: 'fiscal-year', state: 'draft', source: { kind: 'person', ref: 'Somebody' }, owner: 'role:finance-head', valid: { from: '2027-01-01', until: null } }

describe('the month that somebody chose', () => {
  test('stands in the entry, and what the word stood for before is gone', () => {
    const made = withYear({ ...START, also: ['FY'], stands_for: { number: 'turnover' } }, 10)
    expect(made).toEqual({ ...START, also: ['FY'], business_year: { begins_in: 10 } })
    expect(MapWordSchema.safeParse({ ...WHOLE, ...made }).success).toBe(true)
    // both at once is no entry
    expect(MapWordSchema.safeParse({ ...WHOLE, ...made, stands_for: { number: 'turnover' } }).success).toBe(false)
  })
  test('keeps how the year is called, until it is the one of the calendar or none at all', () => {
    const entry = { ...START, business_year: { begins_in: 10, called_after: 'end' } }
    expect(withYear(entry, 4).business_year).toEqual({ begins_in: 4, called_after: 'end' })
    expect(withYear(entry, 1).business_year).toEqual({ begins_in: 1 })
    expect(withYear(entry, null)).toEqual(START)
  })
})

describe('the working days that somebody chose', () => {
  const DAYS = { week: ['mon', 'tue', 'wed', 'thu', 'fri'], holidays: 'de-be', days_off: ['2026-12-24'] }
  test('stand in the entry, and what the word stood for and its year are gone', () => {
    const made = withDays({ ...START, stands_for: { number: 'turnover' }, business_year: { begins_in: 10 } }, DAYS)
    expect(made).toEqual({ ...START, working_days: DAYS })
    expect(MapWordSchema.safeParse({ ...WHOLE, ...made }).error?.issues ?? []).toEqual([])
    expect(withDays(made, null)).toEqual(START)
  })
  test('a word that becomes the business year has none any more', () => expect(withYear({ ...START, working_days: DAYS }, 10)).toEqual({ ...START, business_year: { begins_in: 10 } }))
})

describe('the form', () => {
  const draw = (content: Record<string, unknown>): string => renderToStaticMarkup(
    <I18nextProvider i18n={i18n}><WordFields content={content} disabled={false} calls={{ list: () => Promise.reject(new Error('nobody asks here')) }} named={{ titleOf: () => null } as never} onPick={() => {}} onChange={() => {}} /></I18nextProvider>,
  )
  const chosen = (html: string, name: string): string | undefined => new RegExp(`<select[^>]*${name}=""[^>]*>.*?</select>`).exec(html)?.[0].match(/<option[^>]* selected=""[^>]*>([^<]*)</)?.[1]

  test('of any other word asks once whether it is the business year', () => {
    const html = draw({ ...START, stands_for: { number: 'turnover' } })
    expect(chosen(html, 'data-word-year')).toBe('No')
    expect(html).not.toContain('data-word-year-called')
    expect(html).toContain('data-change-group="stands_for"')
  })
  test('of the business year says when it begins and how it is called, and asks nothing that such a word cannot have', () => {
    const html = draw({ ...START, business_year: { begins_in: 10, called_after: 'end' } })
    expect([chosen(html, 'data-word-year'), chosen(html, 'data-word-year-called')]).toEqual(['Yes, it begins on October 1', 'The one that ends in 2026'])
    expect(html).not.toContain('data-change-group="stands_for"')
    expect(chosen(draw({ ...START, business_year: { begins_in: 4 } }), 'data-word-year-called')).toBe('We always write both years: 2025/26')
    expect(draw({ ...START, business_year: { begins_in: 1 } })).not.toContain('data-word-year-called')
  })
  test('has every month, in every language', async () => {
    for (const language of SUPPORTED_LANGUAGE_CODES) {
      await i18n.changeLanguage(language)
      const html = draw({ ...START, business_year: { begins_in: 10, called_after: 'start' } })
      const months = /<select[^>]*data-word-year=""[^>]*>(.*?)<\/select>/.exec(html)![1]!.match(/<option[^>]*>[^<]+</g)!
      expect([language, months.length, new Set(months).size]).toEqual([language, 13, 13])
      expect(html).not.toMatch(/companyMap\.|\{\{|Invalid/)
    }
  })
  test('of the working days has the week, the place and the days on which the company is closed, and asks for nothing else', () => {
    const html = draw({ ...START, working_days: { week: ['mon', 'tue', 'sat'], holidays: 'de-be', days_off: ['2026-12-24', '2026-12-31'] } })
    expect([chosen(html, 'data-word-has-days'), chosen(html, 'data-word-holidays')]).toEqual(['Yes', 'Germany, Berlin'])
    expect([...html.matchAll(/<input[^>]*type="checkbox"[^>]*>/g)].filter(([one]) => one.includes('checked=""')).map(([one]) => /aria-label="([^"]+)"/.exec(one)![1])).toEqual(['Monday', 'Tuesday', 'Saturday'])
    expect(html).toContain('2026-12-24, 2026-12-31')
    for (const other of ['data-word-year', 'data-change-group="stands_for"']) expect([other, html.includes(other)]).toEqual([other, false])
    // without a word about the week it is the usual one, and the last day of a week cannot be taken out
    expect([...draw({ ...START, working_days: {} }).matchAll(/checked=""/g)].length).toBe(5)
    expect(/<input[^>]*aria-label="Sunday"[^>]*>/.exec(draw({ ...START, working_days: { week: ['sun'] } }))![0]).toContain('disabled=""')
  })
  test('of any other word asks once whether it says the working days, and of the business year it does not ask', () => {
    expect(chosen(draw(START), 'data-word-has-days')).toBe('No')
    expect(draw(START)).not.toContain('data-word-holidays')
    expect(draw({ ...START, business_year: { begins_in: 10 } })).not.toContain('data-word-days')
  })
  test('has every country and region whose holidays are known once, in every language', async () => {
    const known = holidayCalendars().flatMap(({ id, regions }) => (regions.length > 0 ? regions.map((region) => region.id) : [id])).sort()
    for (const language of SUPPORTED_LANGUAGE_CODES) {
      await i18n.changeLanguage(language)
      const html = draw({ ...START, working_days: { holidays: 'at' } })
      const places = [.../<select[^>]*data-word-holidays=""[^>]*>(.*?)<\/select>/.exec(html)![1]!.matchAll(/<option[^>]* value="([^"]+)"[^>]*>([^<]*)</g)]
      expect([language, places.map(([, id]) => id).sort()]).toEqual([language, known])
      expect([language, places.filter(([, id, name]) => name === '' || name === id)]).toEqual([language, []])
      expect(html).not.toMatch(/companyMap\.|\{\{|Invalid|undefined/)
    }
  })
})
