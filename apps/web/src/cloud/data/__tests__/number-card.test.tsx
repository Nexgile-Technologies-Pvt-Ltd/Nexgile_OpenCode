/** The card of a number below the plan of an answer (ACR-7): its formula as people wrote it, and why no row counts twice though what belongs to it lies in several sources. */
import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { NumberCard } from '../WorkedOut'

setupI18n()
const TURNOVER = { title: 'Turnover', href: '/o/acme/map/entries?entry=number%2Fturnover', formula: 'sum(net_amount)', where: 'state != "cancelled"', apart: ['Customer', 'Order'], isSeveral: false }
const html = (number: typeof TURNOVER | (Omit<typeof TURNOVER, 'where'> & { where: null })) => renderToStaticMarkup(<I18nextProvider i18n={i18n}><NumberCard {...number} /></I18nextProvider>)

test('a number says its formula, which rows count, and what lies apart', () => {
  const said = html(TURNOVER)
  expect(said).toContain('sum(net_amount)\nwhere state != &quot;cancelled&quot;</pre>')
  expect(said).toContain('Customer and Order lie in different sources. Each row is counted once.')
  expect(said).toContain('href="/o/acme/map/entries?entry=number%2Fturnover"')
})
test('one that is made of several sums says that each was worked out by itself', () => {
  const said = html({ ...TURNOVER, title: 'Claims for each 1,000 orders', formula: '1000 * claims / orders', where: null, apart: ['Claim', 'Order'], isSeveral: true })
  expect(said).toContain('1000 * claims / orders</pre>')
  expect(said).toContain('Claim and Order lie in different sources. Each sum was worked out where its rows lie, and only then were they put together.')
})
test('one source says nothing about several, and signs of a page are signs', () => {
  const said = html({ ...TURNOVER, title: 'A <b>bold</b> one', where: 'note != "<script>"', apart: [] })
  expect(said).not.toContain('different sources')
  expect(said).toContain('note != &quot;&lt;script&gt;&quot;')
  expect(said).toContain('A &lt;b&gt;bold&lt;/b&gt; one')
})
