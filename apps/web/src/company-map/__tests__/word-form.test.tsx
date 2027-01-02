/** The form of a word (CMP-4): that it is the business year of the company, and when that begins (#2215). What its two fields save is what the format takes. */
import { afterEach, describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { MapWordSchema } from '@nexgile/agent-spec/schema'
import { i18n, setupI18n, SUPPORTED_LANGUAGE_CODES } from '@nexgile/shared/i18n'
import { WordFields, withYear } from '../write/WordFields'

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
})
