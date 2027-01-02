/** The company map in the desktop app (USE-2): the way to it, its row in the settings, and the card of a question in every state, in the same words as the page Ask of the web app. */
import { describe, expect, it } from 'bun:test'
import type { ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import type { OwnMapAsked, OwnMapEnd, OwnMapWhere } from '@nexgile/shared/cloud/company-map'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { createMapWhere, mapInTheWeb } from '../desktop/company-map'
import { askedInTheWeb, AskedView, type Now } from '../desktop/company-map/AskedHere'
import { CompanyMapRow } from '../desktop/company-map/CompanyMapRow'

setupI18n()
const markup = (shown: ReactElement) => renderToStaticMarkup(<I18nextProvider i18n={i18n}>{shown}</I18nextProvider>)

const ID = '01980000-0000-7000-8000-00000000000a'
const ACME = { id: '01980000-0000-7000-8000-000000000001', slug: 'acme-dev', name: 'Acme' }
const CARD = {
  kind: 'number', question: 'What was the turnover in December?', change: null, rows: null, value: '48210.55', unit: 'EUR', check: { state: 'same', value: null, because: null }, points: null, why: null, period: null, dataUntil: null, tables: ['orders'], bytes: null, usd: null,
  askedAt: null, statement: 'SELECT 1', notes: [], look: null, connection: 'ERP', checkedNumber: 'turnover', counted: [{ kind: 'number', id: 'turnover', title: 'Turnover' }], asked: null, checked: null,
}
const ANSWER = { id: ID, question: CARD.question, follows: null, result: 'card', card: CARD, reasons: [], closest: [], which: null, no: null, connection: { id: 'c', name: 'ERP' }, startedAt: '' }
const asked = (end: unknown, more: Partial<OwnMapAsked> = {}): Now => ({ id: ID, state: 'over', isNew: true, asked: { id: ID, organisation: ACME, address: 'https://cloud.example', question: 'turnover of December', follows: null, end: end as OwnMapEnd, ...more } })
const nothing = () => undefined
const drawn = (now: Now) => markup(<AskedView now={now} onAsk={nothing} onAgain={nothing} onRule={nothing} onStopped={nothing} />).replaceAll('&quot;', '"').replaceAll('&#x27;', "'")

describe('the card of a question', () => {
  it('has the number, where it comes from, what counted and the way to the web app, and says it aloud once', () => {
    const html = drawn(asked({ answer: ANSWER }, { question: ANSWER.question }))
    for (const part of ['data-answer-number="48210.55"', 'data-asked-source="">ERP<', 'data-answer-checked-number="turnover"', 'Open in the browser', 'data-asked-organisation="">Acme<', 'The answer: €48,210.55']) expect(html).toContain(part)
    // there is no map to read here: an entry on the card is a name, and nothing to press
    expect(html).not.toContain('data-counted-open')
    const before = asked({ answer: ANSWER })
    expect(drawn({ ...before, isNew: false } as Now)).not.toContain('The answer:')
  })

  it('without an organisation that it knows there is no way to lead to', () => {
    expect(drawn(asked({ answer: ANSWER }, { organisation: null }))).not.toContain('data-asked-in-browser')
  })

  it('says that a chat keeps nothing, and counts again when somebody wants it', () => {
    const html = drawn({ id: ID, state: 'unknown' })
    expect(html).toContain('A chat keeps nothing of an answer.')
    expect(html).toContain('data-count-again')
    expect(html).not.toContain('data-answer-number')
  })

  it.each([
    ['one of several meanings', { answer: { ...ANSWER, result: 'which', card: null, which: { question: 'Active how?', options: ['bought lately', 'signed in lately'] } } }, ['Active how?', 'bought lately', 'signed in lately', 'data-asked-said="">Active how? You can choose: bought lately or signed in lately.']],
    ['none, with what fits', { answer: { ...ANSWER, result: 'none', card: null, reasons: [{ why: 'meaning', of: 'active' }], closest: [{ kind: 'term', text: 'net revenue', connection: 'c' }] } }, ['There is no answer to this here.', 'Nobody has said what “active” means here.', 'net revenue', 'data-asked-said="">There is no answer to this here. Nobody has said what “active” means here.']],
    ['a source that is away', { answer: { ...ANSWER, result: 'no', card: null, no: { why: 'away', message: 'ECONNREFUSED 10.0.0.1', source: 'ERP' } } }, ['“ERP” does not answer now.', 'data-try-again']],
    ['stopped', { stopped: true }, ['You stopped this question.', 'data-try-again']],
    ['refused by a rule', { refused: { ruled: 'refused', rules: ['Names'], contact: 'Olivia' } }, ['The rule “Names” does not let this go to a model', 'Whom to ask: Olivia']],
    ['rules that nobody could check', { refused: { ruled: 'refused', rules: [] } }, ['could not be checked just now', 'data-try-again']],
    ['nobody answers', { problem: { why: 'away' } }, ['Nobody answers just now. Your question is still here.', 'data-try-again']],
    ['signed out', { problem: { why: 'signed_out' } }, ['This computer is signed out of Nexgile Cloud.', 'Sign in']],
    ['a sign-in of before the map', { problem: { why: 'sign_in' } }, ['Sign in once more', 'Sign in']],
    ['too many', { problem: { why: 'limited_calls', seconds: 12 } }, ['12', 'data-try-again']],
    ['a budget', { problem: { why: 'budget', end: { limitKey: 'budget', scope: 'person', work: 'all', period: 'day', amountUsd: 25, resetsAt: '2027-01-02T00:00:00.000Z', timeZone: 'UTC' } } }, ['Your budget of 25 US dollars is used.', 'January 2']],
    ['somebody else’s', { problem: { why: 'gone' } }, ['This question is not here.', 'Ask it again']],
    ['switched off', { problem: { why: 'off' } }, ['This feature is turned off for now.']],
    ['a reason that this app does not know', { problem: { why: 'sunspots' } }, ['The AI provider did not finish its answer.', 'data-try-again']],
  ])('%s', (_, end, words) => {
    const html = drawn(asked(end))
    for (const word of words) expect(html).toContain(word)
    expect(html).not.toMatch(/companyMap\.|web\.data\.|dataAnswer\.|cloud\.cowork/)
  })

  it.each([['off'], ['access'], ['too_long'], ['before']])('%s: the same words would get the same answer, so there is nothing to try again', (why) => {
    expect(drawn(asked({ problem: { why } }))).not.toContain('data-try-again')
  })

  it('a name from outside is text, and what an address says of a source is not shown', () => {
    const html = drawn(asked({ answer: { ...ANSWER, result: 'no', card: null, no: { why: 'away', message: 'password=hunter2', source: '<img src=x onerror=alert(1)>' } } }, { question: '<b>x</b>' }))
    expect(html).not.toContain('<img')
    expect(html).not.toContain('<b>x')
    expect(html).not.toContain('hunter2')
  })
})

describe('the way to the map', () => {
  it('has no more in its address than the organisation, and of a question its id', () => {
    expect(mapInTheWeb('https://cloud.example/', 'acme dev')).toBe('https://cloud.example/o/acme%20dev/map')
    expect(askedInTheWeb('https://cloud.example', 'acme-dev', ID)).toBe(`https://cloud.example/o/acme-dev/map/ask?question=${ID}`)
  })

  it('is read once while somebody looks, again after each change of the sign-in, and not after the last one went', async () => {
    let change = nothing as () => void
    let reads = 0
    let where: OwnMapWhere = { state: 'none', address: null, places: [] }
    const store = createMapWhere({
      ownCompanyMap: (async () => { reads += 1; return where }) as never, openUrl: async () => undefined,
      onCloudSpecsChanged: (listener) => { change = () => listener(null); return () => { change = nothing } },
    })
    let heard = 0
    const ends = [store.subscribe(() => { heard += 1 }), store.subscribe(nothing)]
    await Bun.sleep(0)
    expect([reads, heard, store.snapshot()?.state]).toEqual([1, 1, 'none'])
    where = { state: 'there', address: 'https://cloud.example', places: [ACME] }
    change()
    change()
    await Bun.sleep(0)
    expect([heard, store.snapshot()]).toEqual([2, where])
    ends.forEach((end) => end())
    change()
    expect(reads).toBe(3)
  })

  const row = (where: OwnMapWhere | null) => markup(<CompanyMapRow where={where} open={nothing} />)
  it('the settings have a row where it can be asked, with one way for each organisation', () => {
    expect(row({ state: 'there', address: 'https://cloud.example', places: [ACME] })).toContain('Open the map<')
    const two = row({ state: 'there', address: 'https://cloud.example', places: [ACME, { ...ACME, id: 'b', name: 'Globex' }] })
    for (const name of ['Open the map of Acme', 'Open the map of Globex']) expect(two).toContain(name)
  })
  it('a sign-in of before the map is asked for once more, and elsewhere there is no row', () => {
    const html = row({ state: 'sign_in', address: 'https://cloud.example', places: [ACME] })
    expect(html).toContain('after one more sign-in')
    expect(html).not.toContain('company-map-open')
    for (const none of [null, { state: 'none', address: null, places: [] } as const]) expect(row(none)).toBe('')
  })
})
