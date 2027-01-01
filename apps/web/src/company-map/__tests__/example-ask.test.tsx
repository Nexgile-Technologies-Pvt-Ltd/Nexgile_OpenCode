/** What the page Ask of the made-up company shows for each of its questions (PRV-5). */
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { ExampleAsk, valueWords } from '../example/ExampleAsk'
import { ExampleCompany, QUESTIONS } from '../example/lumina'
import { companyMap } from '../map'

setupI18n()
const begin = () => new ExampleCompany({ id: '00000000-0000-4000-8000-00000000000e', name: 'Mara Made-up' })
const draw = (company: ExampleCompany, ask?: string) => renderToStaticMarkup(<I18nextProvider i18n={i18n}><ExampleAsk company={company} search={ask ? `?ask=${ask}` : ''} hrefOf={(tab, search = '') => `/x/${tab}?${search}`} /></I18nextProvider>)
const words = (html: string) => html.slice(0, html.indexOf('<section aria-labelledby')).replace(/<[^>]+>/g, ' ').replaceAll('&quot;', '"').replace(/\s+/g, ' ')

describe('asking the made-up company', () => {
  test('every question has its page, with words and no raw key', () => {
    const company = begin()
    expect(words(draw(company))).toContain('Choose a question')
    for (const { id, question } of QUESTIONS) {
      const said = words(draw(company, id))
      expect(said).toContain(question)
      expect(said).not.toMatch(/companyMap\.|\{\{|undefined|NaN/)
    }
    // somebody typed another address
    expect(words(draw(company, 'nobody-asks-this'))).toContain('Choose a question')
  })
  test('a value, or a line for each of several', () => {
    expect(words(draw(begin(), 'turnover-november'))).toContain('€42,483,535.19 How it is counted The net amount of all orders')
    expect(draw(begin(), 'claims-2026-by-region').match(/<th scope="row"/g)).toHaveLength(5)
    expect(['EUR', '%', 'customers'].map((unit) => valueWords(1234.5, unit))).toEqual(['€1,234.50', '1,234.5%', '1,234.5 customers'])
  })
  test('no number while something is not approved, and the way to it', async () => {
    const company = begin()
    const before = draw(company, 'margin-third-quarter')
    expect(before).not.toContain('data-example-value')
    expect(before).toContain('href="/x/entries?entry=number%2Fmargin"')
    expect(words(before)).toContain('nobody has approved “Margin”')
    expect(words(draw(company, 'shipping-cost-of-turnover-third-quarter'))).toContain('“Shipping cost” does not count any more: The column COST')
    const calls = companyMap(company.client, company.orgId)
    const key = { kind: 'number', id: 'turnover' } as const
    const { revision } = await calls.get(key)
    await calls.decide(key, { decision: 'take_out', revision, note: '' }, 'a')
    expect(words(draw(company, 'turnover-november'))).toContain('somebody took “Turnover” out of the map')
  })
  test('asks back, or says no', () => {
    expect(words(draw(begin(), 'turnover-by-person-in-charge'))).toContain('The map asks back')
    const none = draw(begin(), 'salaries-2026')
    expect(words(none)).toContain('There is no answer: no source has anything about staff.')
    expect(none).not.toContain('data-example-rest')
  })
})
