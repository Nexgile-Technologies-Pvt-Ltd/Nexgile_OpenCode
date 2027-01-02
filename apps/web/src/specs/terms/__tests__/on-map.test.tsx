/** USE-5 in the web app: the words of the company map beside those of the project, what each row of the terms says of the map, and the value of a number in words. Pressed in `e2e/specs/specs-company-map.e2e.ts`. */
import { afterEach, describe, expect, setSystemTime, test } from 'bun:test'
import { type CompanyMapNumberValue, type OnCompanyMap, PlatformApiError, type SpecMapWord } from '@nexgile/platform-client'
import { en, ORG_ID, PROJECT_ID, render, textOf } from '../../__tests__/fixtures'
import { entryPath } from '../../../company-map/paths'
import { mapEntryPath } from '../../paths'
import { type ProjectMapWords, withMapWords, wordOfTerm } from '../map-words'
import { amountWords, askNumber, daysWords, lastFull, reached, valueProblem } from '../number-today'
import { agreedTerms, forgetProjectTerms, projectMapWords } from '../project-terms'
import { type BesideMap, TermBesideMap } from '../TermBesideMap'
import { termProblem } from '../terms-model'
import { specTerm } from './fixtures'

afterEach(() => setSystemTime())
const word = (entry: string, title: string, more: Partial<SpecMapWord> = {}): SpecMapWord => ({ entry, title, also: [], avoid: [], meaning: `What ${title} means.`, sources: [], responsible: null, asks: false, ...more })
const MAP: ProjectMapWords = { items: [word('word/active-customer', 'Active customer'), word('number/turnover', 'Turnover', { also: ['Umsatz'] }), word('thing/customer', 'Customer')], language: 'en', opens: true }
const on = (state: OnCompanyMap['state'], more: Partial<OnCompanyMap> = {}): OnCompanyMap => ({ state, entry: 'word/active-customer', title: 'Active customer', text: 'An order in the last 90 days.', responsible: null, ...more })
const refusal = (status: number, code: string, details: Record<string, unknown> = {}) => new PlatformApiError({ status, code: code as never, message: 'no', details })

describe('the words of the map in a document', () => {
  test('lead to the address that the map itself gives an entry', () => {
    expect(mapEntryPath('acme & co', 'word/active-customer')).toBe(entryPath('acme & co', { kind: 'word', id: 'active-customer' }))
  })
  test('stand behind the project’s own, and a word that the project defines is not the map’s there', () => {
    const own = agreedTerms([specTerm({ term: 'customer', meaning: 'Whoever pays.' })])
    const all = withMapWords(own, MAP)
    expect(all.map(({ term }) => term)).toEqual(['customer', 'Turnover', 'Active customer'])
    expect(all.map((term) => wordOfTerm(term, MAP)?.entry ?? null)).toEqual([null, 'number/turnover', 'word/active-customer'])
    expect(withMapWords(own, { ...MAP, items: [] })).toBe(own)
  })
  test('an own term that says what the map says has its entry, and one that says something else has none', () => {
    const [same, taken, other] = agreedTerms([specTerm({ term: 'a', map: on('same') }), specTerm({ term: 'b', map: on('taken_over') }), specTerm({ term: 'c', map: on('differs') })]).sort((a, b) => a.term.localeCompare(b.term))
    expect([same, taken, other].map((term) => wordOfTerm(term!, MAP)?.entry ?? null)).toEqual(['word/active-customer', 'word/active-customer', null])
  })
  test('are asked for only where the list of terms says that there are some, and a refusal is an empty list', async () => {
    const asked: string[] = []
    const read = async (terms: object, words: () => Promise<unknown> = async () => MAP) => {
      forgetProjectTerms()
      asked.length = 0
      const api = { call: (id: string) => { asked.push(id); return id === 'specs.terms.list' ? Promise.resolve({ items: [], ...terms }) : words() } } as never
      return { items: (await projectMapWords(api, ORG_ID, PROJECT_ID)).items.length, asked: [...asked] }
    }
    expect(await read({ enabled: true, mapWords: true })).toEqual({ items: 3, asked: ['specs.terms.list', 'specs.mapWords.list'] })
    // the map is off, or a guest's project does not show it: nothing that would be refused is asked
    expect(await read({ enabled: true })).toEqual({ items: 0, asked: ['specs.terms.list'] })
    expect(await read({ enabled: false })).toEqual({ items: 0, asked: ['specs.terms.list'] })
    expect((await read({ enabled: true, mapWords: true }, () => Promise.reject(refusal(403, 'feature_disabled')))).items).toBe(0)
  })
})

describe('a term beside the map', () => {
  const MAY: BesideMap = { opens: true, take: true, propose: true }
  const row = (map: OnCompanyMap | undefined, may: Partial<BesideMap> = {}, more = {}) => render(<TermBesideMap term={specTerm({ term: 'active customer', ...(map && { map }), ...more })} may={{ ...MAY, ...may }} orgSlug="acme" busy={false} onAsk={() => undefined} />)
  test('the same, something else, not there yet, and what waits', () => {
    expect(textOf(row(on('same')))).toContain('the same as Active customer')
    expect(row(on('same'))).toContain('href="/o/acme/map/entries?entry=word%2Factive-customer"')
    const differs = row(on('differs', { by: '90 days' }))
    expect(textOf(differs)).toContain('the map says 90 days')
    expect(textOf(differs)).toContain('An order in the last 90 days.')
    expect(differs).toContain('data-term-take')
    expect(textOf(row(on('differs')))).toContain('the map says something else')
    expect(textOf(row(undefined))).toMatch(/not there yet.*Propose for the map/)
    expect(textOf(row(on('proposed')))).toContain('waits for approval in the map')
    expect(row(on('proposed'))).not.toContain('<button')
  })
  test('nobody is offered what they may not do, and a term that nobody agreed is not offered to the map', () => {
    expect(row(on('differs'), { take: false })).not.toContain('<button')
    expect(row(undefined, { propose: false })).not.toContain('<button')
    expect(row(undefined, {}, { state: 'proposed' })).not.toContain('<button')
    expect(row(undefined, {}, { meaning: ' ' })).not.toContain('<button')
    expect(row(on('same'), { opens: false })).not.toContain('<a ')
  })
  test('a map that changed meanwhile is told, and the list is read again', () => {
    for (const [reason, says] of [['not_on_map', 'no entry for this word'], ['on_map', 'has this word already'], ['not_taken', 'cannot take this word']] as const) {
      const problem = termProblem(refusal(409, 'conflict', { reason }))
      expect(problem.stale).toBe(true)
      expect(en(problem.key)).toContain(says)
    }
  })
})

describe('the value of a number', () => {
  const value = (amount: string | null, unit: string | null): CompanyMapNumberValue => ({ number: { id: 'returns-on-time', title: 'Returns paid on time', unit }, from: null, to: null, by: [], value: amount, lines: null, sources: [], cameFrom: [], missing: [], notCounted: [], notes: [], version: null, askedAt: '2027-01-01T00:00:00.000Z' })
  test('of the last month that is over, also in January and after the 29th', () => {
    const at = (day: string) => lastFull('month', new Date(`${day}T12:00:00`).getTime())
    expect(at('2027-01-01')).toEqual({ per: 'month', from: '2026-12-01', to: '2026-12-31' })
    expect(at('2027-03-31')).toEqual({ per: 'month', from: '2027-02-01', to: '2027-02-28' })
    expect(at('2028-03-01').to).toBe('2028-02-29')
  })
  test('of the last day, week, quarter or year that is over, in the words of the language', () => {
    const at = (per: Parameters<typeof lastFull>[0], day: string) => { const { from, to } = lastFull(per, new Date(`${day}T12:00:00`).getTime()); return `${from} ${to}` }
    expect([at('day', '2027-01-01'), at('year', '2027-01-01'), at('year', '2027-12-31')]).toEqual(['2026-12-31 2026-12-31', '2026-01-01 2026-12-31', '2026-01-01 2026-12-31'])
    expect(['2027-01-01', '2027-03-31', '2027-04-01', '2027-12-31'].map((day) => at('quarter', day))).toEqual(['2026-10-01 2026-12-31', '2026-10-01 2026-12-31', '2027-01-01 2027-03-31', '2027-07-01 2027-09-30'])
    // a Friday, a Sunday, a Monday
    expect(['2027-01-01', '2027-01-03', '2027-01-04'].map((day) => at('week', day))).toEqual(['2026-12-21 2026-12-27', '2026-12-21 2026-12-27', '2026-12-28 2027-01-03'])
    const words = (per: Parameters<typeof lastFull>[0], locale: string) => daysWords(lastFull(per, new Date('2027-01-01T12:00:00').getTime()), locale).replace(/\s/gu, ' ')
    expect([words('year', 'en'), words('quarter', 'en'), words('month', 'en'), words('day', 'en'), words('quarter', 'de')]).toEqual(['2026', 'October – December 2026', 'December 2026', 'Dec 31, 2026', 'Oktober–Dezember 2026'])
    expect(words('week', 'en')).toMatch(/^Dec 21 . 27, 2026$/)
  })
  test('with all the digits that the answer has, in the language of the page', () => {
    expect(amountWords(value('91.4', '%'), 'en')).toBe('91.4\u00a0%')
    expect(amountWords(value('91.4', '%'), 'de')).toBe('91,4\u00a0%')
    expect(amountWords(value('12345678901234567.25', 'EUR'), 'en')).toBe('12,345,678,901,234,567.25\u00a0EUR')
    expect(amountWords(value('41', null), 'en')).toBe('41')
    expect(amountWords(value(null, '%'), 'en')).toBeNull()
  })
  test('beside the target of a sentence', () => {
    const target = { is: 'above', value: 95, unit: '%', text: 'above 95 %' } as const
    const now = (amount: string | null, unit: string, per?: 'month' | 'year') => ({ answer: value(amount, unit), days: per ? { per, from: '2026-01-01', to: '2026-12-31' } : null })
    expect([reached(target, now('91.4', '%')), reached(target, now('95.1', '%', 'month')), reached(target, now('95.1', 'EUR')), reached(target, now(null, '%'))]).toEqual([false, true, null, null])
    // what is wanted of a year says nothing of a number that has no days, nor of one month
    const ofYear = { is: 'above', value: 1_000_000, unit: 'EUR', text: 'above 1,000,000 EUR a year' } as const
    expect([reached(ofYear, now('1200000', 'EUR', 'year')), reached(ofYear, now('1200000', 'EUR', 'month')), reached(ofYear, now('1200000', 'EUR'))]).toEqual([true, null, null])
  })
  test('is asked with the days of the last full month, and without days when the number has none', async () => {
    const calls: unknown[] = []
    const api = (noDays: string | null) => ({ call: async (id: string, input: unknown) => { calls.push([id, input]); return id === 'companyMapNumbers.list' ? { numbers: [{ id: 'returns', noDays: null }, { id: 'returns-on-time', noDays }], next: null, total: 2 } : value('91.4', '%') } }) as never
    const now = new Date('2027-01-01T12:00:00').getTime()
    expect((await askNumber(api(null), ORG_ID, 'returns-on-time', now)).days).toEqual({ per: 'month', from: '2026-12-01', to: '2026-12-31' })
    expect((await askNumber(api('It has none.'), ORG_ID, 'returns-on-time', now)).days).toBeNull()
    expect(calls.filter((call) => (call as [string])[0] === 'companyMapNumbers.value')).toEqual([
      ['companyMapNumbers.value', { params: { orgId: ORG_ID, numberId: 'returns-on-time' }, query: { from: '2026-12-01', to: '2026-12-31' } }], ['companyMapNumbers.value', { params: { orgId: ORG_ID, numberId: 'returns-on-time' }, query: {} }],
    ])
  })
  test('every refusal has a sentence, and asking again is offered only where it can help', () => {
    const said = (error: unknown) => { const { key, values, again } = valueProblem(error); return [en(key, values), again === true] }
    expect(said(refusal(403, 'forbidden'))).toEqual(['You may not ask the sources of this number.', false])
    expect(said(refusal(404, 'not_found', { reason: 'not_there' }))[1]).toBe(false)
    expect(said(refusal(409, 'conflict', { reason: 'closed' }))[1]).toBe(false)
    expect(said(refusal(503, 'unavailable', { reason: 'away' }))).toEqual(['The sources did not answer.', true])
    expect(said(refusal(409, 'conflict', { reason: 'changed' }))[1]).toBe(true)
    expect(said(refusal(500, 'internal'))[1]).toBe(true)
  })
})
