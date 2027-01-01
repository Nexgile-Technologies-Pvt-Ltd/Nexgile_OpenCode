/** The first page of the company map (PRV-5): what is done, what is next, and who finds a button where. */
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { firstSteps, type StepFacts } from '../first-steps'
import { FourSteps, type FirstStepsProps } from '../FirstSteps'

setupI18n()

const NOTHING: StepFacts = { sources: 0, entries: 0, waiting: 0, approved: 0, asked: 0 }
const states = (facts: Partial<StepFacts>) => firstSteps({ ...NOTHING, ...facts }).map(({ state }) => state).join(' ')

describe('the four steps', () => {
  test('begin with the first one', () => {
    expect(states({})).toBe('next later later later')
    expect(states({ sources: 1 })).toBe('next later later later')
    expect(states({ sources: 2 })).toBe('done next later later')
    expect(states({ sources: 5, entries: 3, waiting: 3 })).toBe('done done next later')
    expect(states({ sources: 2, entries: 3, approved: 1 })).toBe('done done done next')
    expect(states({ sources: 2, entries: 3, approved: 1, asked: 1 })).toBe('done done done done')
  })
  test('can be done in another order, and nothing that nobody knows is done', () => {
    expect(states({ entries: 4, waiting: 4 })).toBe('next done later later')
    expect(firstSteps({ sources: null, entries: null, waiting: null, approved: null, asked: null }).map(({ state }) => state)).toEqual(['next', 'later', 'later', 'later'])
  })
})

describe('the page', () => {
  const draw = (props: Partial<FirstStepsProps>) => {
    const html = renderToStaticMarkup(<I18nextProvider i18n={i18n}><FourSteps org={{ slug: 'acme', role: 'owner' }} sources={[]} {...props} /></I18nextProvider>)
    const steps = html.split('data-first-step="').slice(1)
    return { html, step: (id: string) => steps.find((one) => one.startsWith(id))! }
  }
  const hrefs = (html: string) => [...html.matchAll(/href="([^"]+)"/g)].map(([, href]) => href!.replaceAll('&amp;', '&'))
  const ALL = ['graph', 'entries', 'sources', 'ask', 'drafts']

  test('says what the map is for, and no raw key', () => {
    const { html } = draw({})
    expect(html).toContain('One meaning for your company’s data')
    expect(html.replace(/<[^>]+>/g, ' ')).not.toMatch(/companyMap\.|\{\{/)
  })
  test('leads an owner to the page of each step, and to the settings while the map has no page of its sources', () => {
    expect(hrefs(draw({ tabs: ALL }).html)).toEqual(['/o/acme/map/sources', '/o/acme/map/drafts', '/o/acme/map/entries?state=open', '/o/acme/map/ask'])
    expect(hrefs(draw({ tabs: ['graph'] }).html)).toEqual(['/o/acme/settings/databases'])
    expect(hrefs(draw({ tabs: ['graph', 'entries'] }).step('draft'))).toEqual(['/o/acme/map/entries?page=new'])
    expect(draw({ tabs: ['graph'] }).step('ask')).toContain('data-step-soon')
  })
  test('shows nobody a button that they may not press, and says who may', () => {
    const { step } = draw({ org: { slug: 'acme', role: 'editor' }, tabs: ALL })
    expect(step('sources')).toContain('data-step-not-you')
    expect(hrefs(step('sources'))).toEqual([])
    expect(hrefs(step('ask'))).toEqual(['/o/acme/map/ask'])
    const writes = draw({ may: { write: true, approve: false }, tabs: ALL })
    expect([hrefs(writes.step('draft')), hrefs(writes.step('decide'))]).toEqual([['/o/acme/map/drafts'], []])
    const viewer = draw({ org: { slug: 'acme', role: 'viewer' }, sources: null, may: { write: false, approve: false }, tabs: ALL })
    expect(hrefs(viewer.html)).toEqual([])
    // whoever may ask no source is not told that there is none
    expect(viewer.step('sources')).not.toContain('data-step-there')
  })
  test('somebody with a right of an own role finds the button', () => {
    expect(hrefs(draw({ org: { slug: 'acme', role: 'editor', rights: ['data.manage'] }, tabs: ALL }).step('sources'))).toEqual(['/o/acme/map/sources'])
  })
  test('names the sources that are there, and not all of many', () => {
    const named = (many: number) => draw({ sources: Array.from({ length: many }, (_, at) => ({ name: `Source ${at + 1}` })) }).step('sources').replace(/<[^>]+>/g, '|')
    expect(named(0)).toContain('None is connected yet.')
    expect(named(1)).toContain('1 is connected: Source 1.')
    expect(named(3)).toContain('3 are connected: Source 1, Source 2, and Source 3.')
    expect(named(9)).toContain('9 are connected: Source 1, Source 2, Source 3, and others.')
    expect(draw({ sources: [{ name: 'CRM' }, { name: 'ERP' }] }).step('sources')).toContain('data-step-state="done"')
  })
})
