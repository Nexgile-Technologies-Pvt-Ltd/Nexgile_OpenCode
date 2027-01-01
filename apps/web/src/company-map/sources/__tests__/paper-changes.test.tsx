/** The card of a document of Knowledge that changed (DRF-3), without a browser: what each change says, to whom, and with which button. In the browser: apps/web/e2e/company-map-papers.e2e.ts. */
import { afterAll, describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { COMPANY_MAP_PAPER_CHANGE_CODES, CompanyMapPaperChanges, type CompanyMapPaperChange, type MySetupHandover } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { HandedOrg } from '../../../shell/OrgRoute'
import { whatThePaperSays } from '../changes'
import { PaperCard } from '../PaperChangesCard'

setupI18n()
await i18n.changeLanguage('en')
afterAll(async () => { await i18n.changeLanguage('en') })
const FILE = '019c2b0a-0000-7000-8000-0000000000f1'
const HANDOVER = { orgId: '019c2b0a-0000-7000-8000-0000000000d1', orgName: 'Acme', step: 'x' } as unknown as MySetupHandover
const change = (over: Partial<CompanyMapPaperChange> = {}): CompanyMapPaperChange => ({
  id: 'a', code: 'words', was: 'Paid within the last 24 months.', is: 'Paid within the last 12 months.', state: 'asked', until: '2027-01-08T09:00:00.000Z',
  hits: { entries: [{ kind: 'word', id: 'active-customer', title: 'Active customer' }], total: 1, others: 0, kinds: [{ kind: 'word', count: 1 }], uses: [], byHand: 0 }, answers: ['right'], ...over,
})
const paper = (changes: CompanyMapPaperChange[], over: Partial<CompanyMapPaperChanges> = {}) =>
  CompanyMapPaperChanges.parse({ paper: 'p', file: FILE, name: 'Sales handbook.docx', foundAt: '2026-12-30T09:00:00.000Z', changes, total: changes.length, mark: 'm', ...over })
const html = (of: CompanyMapPaperChanges) => renderToStaticMarkup(<I18nextProvider i18n={i18n}><HandedOrg handover={HANDOVER}><PaperCard changes={of} onDone={() => {}} onOld={() => {}} /></HandedOrg></I18nextProvider>)
const textOf = (markup: string) => markup.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim()
const buttons = (markup: string) => [...markup.matchAll(/data-answer="([a-z]+)"/g)].map(([, answer]) => answer)
/** A key instead of its words, or a value that is none. */
const RAW = /companyMap\.[a-zA-Z.]+|\{\{|\}\}|undefined|\[object|NaN/

describe('a document that changed', () => {
  test('shows the sentence as it was and as it is, what it hits, and one button', () => {
    const markup = html(paper([change()]))
    expect(textOf(markup)).toMatch(/^Sales handbook\.docx changed on [^.]+30[^.]* What What it hits What to do A sentence says something else now Before Paid within the last 24 months\. Now Paid within the last 12 months\. Active customer Stays in use until .+ It is right as it is Look$/)
    expect(buttons(markup)).toEqual(['right'])
  })
  test('has words for everything that can become of a sentence and of its document', () => {
    for (const code of COMPANY_MAP_PAPER_CHANGE_CODES) for (const state of ['asked', 'stopped', 'back'] as const) {
      const text = textOf(html(paper([change({ code, state, is: null, until: state === 'asked' ? '2027-01-08T09:00:00.000Z' : null, answers: [state === 'back' ? 'again' : 'right'] })])))
      expect([code, state, RAW.exec(text)?.[0] ?? null]).toEqual([code, state, null])
      expect(text).toContain(i18n.t(whatThePaperSays({ code, state })))
      expect(text).toContain(state === 'back' ? 'Use it again' : 'It is right as it is')
    }
  })
  test('tells somebody who may not open it that it changed, and that others decide', () => {
    const markup = html(paper([change({ was: null, is: null, answers: [] })], { file: null, name: null }))
    expect(textOf(markup)).toMatch(/^A document that you may not open changed on .*30/)
    expect(textOf(markup)).toContain('Somebody who may approve and who may open the document decides.')
    expect([buttons(markup), markup.includes('data-open-paper'), markup.includes('data-said')]).toEqual([[], false, false])
  })
  test('offers one press for all only when the document says everything again as it did', () => {
    const back = (id: string) => change({ id, state: 'back', until: null, answers: ['again'] })
    expect(html(paper([back('a'), back('b')]))).toContain('data-all-again')
    expect(html(paper([change({ id: 'a' }), change({ id: 'b' })]))).not.toContain('data-all-again')
    expect(html(paper([back('a')]))).not.toContain('data-all-again')
  })
  test('shows five changes first, and says how many there are', () => {
    const many = Array.from({ length: 9 }, (_, at) => change({ id: String(at) }))
    const markup = html(paper(many, { total: 120 }))
    expect([markup.match(/data-change="/g)?.length, textOf(markup).includes('Show all (120)')]).toEqual([5, true])
  })
  test('a sentence of a document is text, whatever stands in it', () => {
    const markup = html(paper([change({ was: '<img src=x onerror=alert(1)>', is: '**bold** [a](https://example.test)' })]))
    expect([markup.includes('<img'), markup.includes('<strong'), markup.includes('href="https://example.test')]).toEqual([false, false, false])
  })
})
