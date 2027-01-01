/** The first page of the company map (PRV-5): what is done, what is next, and who finds a button where. */
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { firstSteps, type StepFacts } from '../first-steps'
import { FourSteps, type FirstStepsProps } from '../FirstSteps'
import { readStepFacts } from '../use-step-facts'
import type { KnownSource } from '../sources'
import { WALKS } from '../walks'
import { madeUpMap, OLIVIA, ORG } from './server'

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
    const steps = html.split('data-first-example')[0]!.split('data-first-step="').slice(1)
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
    expect(hrefs(draw({ tabs: ALL }).html)).toEqual(['/guides/company-map', '/o/acme/map/sources', '/o/acme/map/drafts/new', '/o/acme/map/entries?state=open', '/o/acme/map/ask', '/o/acme/map/example'])
    expect(hrefs(draw({ tabs: ['graph'] }).html)).toEqual(['/guides/company-map', '/o/acme/settings/databases', '/o/acme/map/example'])
    expect(hrefs(draw({ tabs: ['graph', 'entries'] }).step('draft'))).toEqual(['/o/acme/map/entries?page=new'])
    expect(draw({ tabs: ['graph'] }).step('ask')).toContain('data-step-soon')
  })
  test('shows nobody a button that they may not press, and says who may', () => {
    const { step } = draw({ org: { slug: 'acme', role: 'editor' }, tabs: ALL })
    expect(step('sources')).toContain('data-step-not-you')
    expect(hrefs(step('sources'))).toEqual([])
    expect(hrefs(step('ask'))).toEqual(['/o/acme/map/ask'])
    const writes = draw({ may: { write: true, approve: false }, tabs: ALL })
    expect([hrefs(writes.step('draft')), hrefs(writes.step('decide'))]).toEqual([['/o/acme/map/drafts/new'], []])
    const viewer = draw({ org: { slug: 'acme', role: 'viewer' }, sources: null, may: { write: false, approve: false }, tabs: ALL })
    // the guide and the made-up company are for everybody
    expect(hrefs(viewer.html)).toEqual(['/guides/company-map', '/o/acme/map/example'])
    // whoever may ask no source is not told that there is none
    expect(viewer.step('sources')).not.toContain('data-step-there')
    // and nobody tells them that the map is empty, only that nothing of it is open for them
    expect([viewer, writes].map(({ html }) => html.includes('data-first-nothing'))).toEqual([true, false])
  })
  test('somebody with a right of an own role finds the button', () => {
    expect(hrefs(draw({ org: { slug: 'acme', role: 'editor', rights: ['data.manage'] }, tabs: ALL }).step('sources'))).toEqual(['/o/acme/map/sources'])
  })
  test('does not count a source whose database somebody has deleted', () => {
    const gone = [{ state: 'gone' as const }]
    const { step } = draw({ sources: [{ name: 'CRM', ways: gone }, { name: 'ERP', ways: [...gone, { state: 'ready' }] }, { name: 'Support', ways: [{ state: 'failing' }] }] })
    expect(step('sources').replace(/<[^>]+>/g, '|')).toContain('2 are connected: ERP and Support.')
    expect(draw({ sources: [{ name: 'CRM', ways: gone }, { name: 'ERP', ways: gone }] }).step('sources')).toMatch(/data-step-state="next"[\s\S]*None is connected yet\./)
  })
  test('a source of which nobody has said what may be seen is connected and not ready: the step is the next one, and says what to do', () => {
    const ways = (...states: NonNullable<KnownSource['ways']>[number]['state'][]) => states.map((state) => ({ state }))
    const both = draw({ sources: [{ name: 'CRM', ways: ways('choose') }, { name: 'ERP', ways: ways('gone', 'choose') }] }).step('sources')
    expect(both).toContain('data-step-state="next"')
    expect(both.replace(/<[^>]+>/g, '|')).toMatch(/2 are connected: CRM and ERP\.\|+Nobody has said yet what may be seen of: CRM and ERP\.\|+Choose what may be seen/)
    // one way that gives answers is enough, and a database that is away for a minute is a source all the same
    const ready = draw({ sources: [{ name: 'CRM', ways: ways('choose', 'ready') }, { name: 'ERP', ways: ways('failing') }] }).step('sources')
    expect([ready.includes('data-step-state="done"'), ready.includes('data-step-unchosen')]).toEqual([true, false])
  })
  test('names the sources that are there, and not all of many', () => {
    const named = (many: number) => draw({ sources: Array.from({ length: many }, (_, at) => ({ name: `Source ${at + 1}` })) }).step('sources').replace(/<[^>]+>/g, '|')
    expect(named(0)).toContain('None is connected yet.')
    // an editor sees only those that are open for them, and is not told that the company has none
    expect(draw({ org: { slug: 'acme', role: 'editor' }, sources: [] }).step('sources')).toContain('None is open for you yet.')
    expect(named(1)).toContain('1 is connected: Source 1.')
    expect(named(3)).toContain('3 are connected: Source 1, Source 2, and Source 3.')
    expect(named(9)).toContain('9 are connected: Source 1, Source 2, Source 3, and others.')
    expect(draw({ sources: [{ name: 'CRM' }, { name: 'ERP' }] }).step('sources')).toContain('data-step-state="done"')
  })
})

describe('the walk through everything', () => {
  const draw = () => renderToStaticMarkup(<I18nextProvider i18n={i18n}><FourSteps org={{ slug: 'acme', role: 'viewer' }} sources={null} /></I18nextProvider>).split('data-walks=""')[1]!
  const wordsOf = (html: string) => html.replace(/<[^>]+>/g, '|').split('|').filter((one) => one.trim() !== '')

  test('stands below the steps, and says of each walk who made it and how it ended', () => {
    const rows = draw().split('data-walk="').slice(1).map((row) => row.slice(0, row.indexOf('</tr>')))
    expect(rows.map((row) => row.slice(0, row.indexOf('"')))).toEqual(WALKS.map(({ id }) => id))
    expect(wordsOf(rows[0]!.slice(rows[0]!.indexOf('>') + 1))).toEqual(['From nothing to the first answer', 'Olivia, owner', 'A right number over CRM and ERP, in under 60 minutes', 'done'])
    for (const row of rows) expect(wordsOf(row.slice(row.indexOf('>') + 1))).toHaveLength(4)
  })
  test('counts them, and holds no raw key', () => {
    expect(wordsOf(draw())).toContain('6 of 6 done')
    expect(wordsOf(draw()).join(' ')).not.toMatch(/companyMap\.|\{\{/)
  })
})

describe('what the map says of the steps', () => {
  const factsOf = async (mayAsk: boolean, questions: () => Promise<unknown>) => {
    const map = madeUpMap()
    const said: Partial<StepFacts>[] = []
    const call = (id: string, ...rest: unknown[]) => (id === 'companyMap.ask.questions' ? questions() : (map.clientOf(OLIVIA).call as (...all: unknown[]) => Promise<unknown>)(id, ...rest))
    await readStepFacts({ call } as Parameters<typeof readStepFacts>[0], ORG, mayAsk, new AbortController().signal, (facts) => said.push(facts))
    return { map, facts: Object.assign({}, ...said) as Partial<StepFacts> }
  }

  test('counts what the map has, without what was taken out', async () => {
    const { map, facts } = await factsOf(true, () => Promise.resolve({ items: [{}], nextCursor: 'more' }))
    const there = [...map.rows.values()].filter(({ state }) => state !== 'removed')
    expect(facts).toEqual({ entries: there.length, waiting: there.filter(({ state }) => state !== 'approved').length, approved: there.filter(({ state }) => state === 'approved').length, asked: 1 })
  })

  test('says the rest when one of the two cannot be read', async () => {
    const { facts } = await factsOf(true, () => Promise.reject(new Error('The databases are off.')))
    expect(facts.entries).toBeGreaterThan(0)
    expect(facts.asked).toBeUndefined()
  })

  test('asks for no questions of somebody who may ask none', async () => {
    let isAsked = false
    const { facts } = await factsOf(false, () => { isAsked = true; return Promise.resolve({ items: [] }) })
    expect([isAsked, facts.asked]).toEqual([false, undefined])
  })
})
