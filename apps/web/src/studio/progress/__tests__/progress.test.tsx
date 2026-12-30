/** The five steps of a project (docs/agents/projects.md): what is said about how far it is, the bar in the header and the line in the list. */
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { STUDIO_STEPS, StudioProgress } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { PROJECT_VIEWS } from '../../paths'
import { AgentRow } from '../../start/AgentsHere'
import { ALSO_VIEWS, MENU_VIEWS, newerWords, nextStep, progressWords, STEP_VIEWS } from '../progress'
import { StepBar } from '../StepBar'

setupI18n()
const t = i18n.getFixedT('en')
const ID = '01a2a000-0000-7000-8000-000000000001'
const LENA = { id: '01a2a000-0000-7000-8000-000000000002', name: 'Lena Fischer' }
const made = (over: Partial<StudioProgress> = {}): StudioProgress => StudioProgress.parse({
  project: { id: ID, title: 'Refund a customer', version: 4, updatedAt: '2026-12-27T08:00:00.000Z' }, createdBy: LENA, updatedBy: LENA,
  done: ['procedure'], rules: { checked: 4, total: 7, waiting: 3 }, tries: 0, tests: 'none', release: null, places: [], ...over,
})
const release = (state: 'asked' | 'approved' | 'published' | 'taken_back', isNewest = true) => ({ id: ID, version: '1.2.0', state, isNewest })
const place = (area: string, isTest = false): StudioProgress['places'][number] => ({ runtime: { id: ID, name: 'Main' }, area, isTest, version: '1.2.0' })
const words = (over: Partial<StudioProgress>) => progressWords(t, made(over))
const RULES = ['procedure', 'rules'] as const

describe('how far a project is', () => {
  test('before the release: what a person does next', () => {
    expect([
      words({ done: [], rules: { checked: 0, total: 0, waiting: 0 } }), words({ done: [] }), words({}), words({ rules: { checked: 0, total: 1, waiting: 1 } }), words({ done: [...RULES] }), words({ done: [...RULES], rules: { checked: 0, total: 0, waiting: 0 } }), words({ done: [...RULES, 'try'], tries: 2 }),
      words({ done: [...RULES], tests: 'failed' }), words({ done: [...RULES], tests: 'too_old' }), words({ done: [...RULES, 'try', 'tests'], tests: 'passed' }),
    ]).toEqual([
      'Nothing is written yet', '4 of 7 rules checked', '4 of 7 rules checked', '0 of 1 rule checked', 'Every rule is checked, try it next', 'Nobody has tried it yet', 'Tried, the tests come next',
      'Some tests did not pass', 'The tests are old and have to run again', 'Tested, ready to ask for a release',
    ])
  })
  test('from the request on: who has to act, and then where it runs', () => {
    expect([release('asked'), release('approved'), release('published')].map((one) => words({ done: [...STUDIO_STEPS], tests: 'passed', release: one }))).toEqual([
      'Waits for the yes of a second person', 'Approved, only the signature is missing', 'Version 1.2.0 is released',
    ])
    expect([[place('Finance')], [place('Finance'), place('Shop')], [place('Finance'), place('Shop'), place('Trials', true), place('Law')], [place('Trials', true)], [place('Trials', true), place('More', true)]].map((places) => words({ places }))).toEqual([
      'At work in Finance', 'At work in Finance and one more place', 'At work in Finance and 2 more places', 'On trial in the area “Trials”', 'On trial in the area “Trials” and one more place',
    ])
    // a trial says less than a request that somebody has to answer
    expect(words({ release: release('asked'), places: [place('Trials', true)] })).toBe('Waits for the yes of a second person')
    expect(words({ release: release('asked'), places: [place('Finance')] })).toBe('At work in Finance')
  })
  test('a change after the release is said, and only then', () => {
    expect(newerWords(t, made({ release: release('published', false) }))).toBe('What changed after version 1.2.0 is not released yet')
    for (const one of [null, release('published'), release('asked', false), release('taken_back', false)]) expect(newerWords(t, made({ release: one }))).toBeNull()
  })
  test('the next step is the first that is not done', () => {
    expect([[], ['procedure'], ['procedure', 'try'], [...STUDIO_STEPS]].map((done) => nextStep({ done: done as StudioProgress['done'] }))).toEqual(['procedure', 'rules', 'rules', null])
  })
})

describe('the header', () => {
  const bar = (progress: StudioProgress | null, view: 'picture' | 'code' = 'picture') => renderToStaticMarkup(<I18nextProvider i18n={i18n}><StepBar orgSlug="acme-dev" projectId={ID} view={view} progress={progress} /></I18nextProvider>)
  test('every view has one place: a step, a link above the steps, or the menu', () => {
    expect([...Object.values(STEP_VIEWS), ...ALSO_VIEWS, ...MENU_VIEWS].toSorted()).toEqual([...PROJECT_VIEWS].toSorted())
  })
  test('a step says that it is done, the open one is marked, and the next one can be found', () => {
    const html = bar(made())
    expect([...html.matchAll(/data-way-step="(\w+)" data-done="(\w+)"( data-next="true")?/g)].map(([, step, isDone, next]) => [step, isDone, Boolean(next)])).toEqual([
      ['procedure', 'true', false], ['rules', 'false', true], ['try', 'false', false], ['tests', 'false', false], ['release', 'false', false],
    ])
    expect(html.match(/aria-current="page"/g)).toHaveLength(1)
    expect(html.match(/>Done</g)).toHaveLength(1)
    expect(html).toContain(`href="/o/acme-dev/studio/projects/${ID}/releases"`)
  })
  test('without an answer the steps lead on all the same', () => {
    const html = bar(null, 'code')
    expect(html.match(/<a /g)).toHaveLength(5)
    expect(html).not.toContain('aria-current')
    expect(html).not.toContain('data-next')
  })
})

test('a line of the list names the agent and who began it, and opens where it goes on', () => {
  const row = (over: Partial<StudioProgress>) => renderToStaticMarkup(<I18nextProvider i18n={i18n}><ul><AgentRow orgSlug="acme-dev" progress={made(over)} /></ul></I18nextProvider>)
  const html = row({ project: { id: ID, title: '<b>Refund</b> & more', version: 4, updatedAt: '2026-12-27T08:00:00.000Z' } })
  expect(html).toContain('&lt;b&gt;Refund&lt;/b&gt; &amp; more')
  expect(html).toContain('By Lena Fischer')
  expect(html.match(/<i data-done="true">/g)).toHaveLength(1)
  expect(html).toContain(`href="/o/acme-dev/studio/projects/${ID}/map"`)
  expect(row({ done: [...STUDIO_STEPS] })).toContain(`href="/o/acme-dev/studio/projects/${ID}"`)
  // whoever left the organisation has no name here
  expect(row({ createdBy: null })).not.toContain('By ')
})
