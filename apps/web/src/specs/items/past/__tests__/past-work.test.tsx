/**
 * PAS-2, the page of the work that is already done: what an item was written from in one line, its months, how far the reading is, what is
 * asked for with each number beside the phases, how a refused correction is said, and the parts of the page as a person sees them.
 */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, type PastWork, type PastWorkItem, type PastWorkPhase, type PastWorkSource, type PastWorkYears } from '@nexgile/platform-client'
import { PAST_WORK_LEFT_OUT, PAST_WORK_PAUSES, PAST_WORK_STATES } from '@nexgile/platform-client'
import { en, i18n, PROJECT_ID, render, textOf } from '../../../__tests__/fixtures'
import { budgetOffered, countOf, everyYear, isAtWork, LEFT_OUT_KEYS, mayCorrect, mayStartFirst, monthsOf, PAST_SHOWS, pastWorkProblem, PAUSE_KEYS, queryOf, seenOf, sourceBrief, sourceWords, stateWords, toTakeOver, type PastShow, type Reading } from '../model'
import { FeatureOptions, featureValue } from '../FeatureCell'
import { PhaseSection } from '../PhaseSection'
import { nextOfPast } from '../use-past-next'
import type { ItemsPlace } from '../PastItems'
import { ReadingState } from '../ReadingState'
import { SidePanels } from '../SidePanels'

const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const source = (kind: PastWorkSource['kind'], name: string): PastWorkSource => ({ id: id(name.length), kind, name, title: `The work ${name}`, at: '2024-03-02T10:00:00.000Z', url: null, repositoryId: null, repository: null })
const item = (more: Partial<PastWorkItem> = {}): PastWorkItem => ({
  id: id(1), phaseId: id(900), title: 'Customers pay by card', feature: { id: id(800), name: 'Checkout', slug: 'checkout' }, requirement: null, from: '2024-03-01T10:00:00.000Z', to: '2024-03-02T10:00:00.000Z',
  certainty: 'pull_request', sources: [source('pull_request', '#118')], sourcesTotal: 1, version: 3, workItem: null, takenOut: false, ...more,
})
const reading = (more: Partial<Reading> = {}): Reading => ({ state: 'done', pause: null, error: null, since: null, budgetUsd: 3, spentUsd: 1.25, estimate: null, startedAt: '2026-12-30T10:00:00.000Z', startedBy: { id: id(7), name: 'Eddie Editor' }, endedAt: null, truncated: false, ...more })
const phase = (n: number, more: Partial<PastWorkPhase> = {}): PastWorkPhase => ({ id: id(900 + n), name: `Phase ${n}`, from: '2024-02-03T10:00:00.000Z', to: '2024-06-20T10:00:00.000Z', items: 12, version: 1, phaseId: null, ...more })
const repository = { id: id(50), fullName: 'acme/shop', state: 'read', error: null, works: 140, from: null, to: null, commitSha: null, withoutRequests: false, readAt: null } as const
const past = (more: Partial<PastWork> = {}): PastWork => ({
  reading: reading(), repositories: [], hiddenRepositories: 0, works: { all: 140, told: 120, leftOut: 20, waiting: 0, takenOut: 0 }, leftOut: [{ reason: 'versions', works: 15 }, { reason: 'typo', works: 5 }],
  items: { all: 40, pull_request: 30, commits: 8, ticket: 2, withoutFeature: 3, withoutPhase: 0, takenOver: 0, takenOut: 1 }, phases: [phase(1), phase(2)], changedSince: 0, approvers: ['Eddie Editor'], enabled: true, allowed: ['start', 'correct', 'takeOver', 'takeBack'], ...more,
})
const t = i18n.getFixedT('en')

describe('what an item was written from', () => {
  const said = (sources: PastWorkSource[], sourcesTotal = sources.length) => sourceWords({ sources, sourcesTotal }, t, 'en')
  test('its best sources by name, without the sign before a number, and how many more there are', () => {
    expect(said([source('pull_request', '#118')])).toBe('pull request 118')
    expect(said([source('pull_request', '#118'), source('pull_request', '!12')])).toBe('pull requests 118 and 12')
    expect(said([source('commit', 'a1f09c2')])).toBe('commit a1f09c2')
    expect(said([source('ticket', 'SHP-77')])).toBe('ticket SHP-77')
    expect(said([1, 2, 3].map((n) => source('pull_request', `#${n}`)), 31)).toBe('pull request 1 and 30 more')
    expect(said([source('pull_request', '#118'), source('commit', 'a1f09c2')])).toBe('pull request 118 and 1 more')
    expect(said([])).toBe('')
    const brief = (sources: PastWorkSource[], sourcesTotal = sources.length) => sourceBrief({ sources, sourcesTotal }, t, 'en')
    expect([brief([source('pull_request', '#118')]), brief([source('commit', 'a1f09c2')], 1_201), brief([])]).toEqual(['pull request 118', 'commit a1f09c2 +1,200', ''])
  })

  test('its months are those of the person who looks', () => {
    const plain = (value: string) => value.replace(/[\u2009\u202f\u00a0]/g, ' ')
    expect(plain(monthsOf({ from: '2023-02-03T10:00:00.000Z', to: '2023-06-20T10:00:00.000Z' }, 'en', 'UTC'))).toBe('Feb – Jun 2023')
    expect(plain(monthsOf({ from: '2023-02-03T10:00:00.000Z', to: '2023-02-20T10:00:00.000Z' }, 'en', 'UTC'))).toBe('Feb 2023')
    // the last evening of October in London is November in Tokyo
    const evening = { from: '2023-10-31T20:00:00.000Z', to: '2023-10-31T20:00:00.000Z' }
    expect([monthsOf(evening, 'en', 'Europe/London'), monthsOf(evening, 'en', 'Asia/Tokyo')]).toEqual(['Oct 2023', 'Nov 2023'])
  })

  test('the days on which the clocks change stay in their month', () => {
    const month = (at: string, timeZone: string) => monthsOf({ from: at, to: at }, 'en', timeZone)
    // in New York the clocks went back on 1 November 2026: its first hour is four hours behind UTC, its last one five
    expect(['2026-11-01T03:59:00.000Z', '2026-11-01T04:00:00.000Z', '2026-12-01T04:59:00.000Z', '2026-12-01T05:00:00.000Z'].map((at) => month(at, 'America/New_York'))).toEqual(['Oct 2026', 'Nov 2026', 'Nov 2026', 'Dec 2026'])
    // in Berlin they went forward on 29 March 2026: the month ends two hours before UTC's and began one before
    expect(['2026-02-28T22:59:00.000Z', '2026-02-28T23:00:00.000Z', '2026-03-31T21:59:00.000Z', '2026-03-31T22:00:00.000Z'].map((at) => month(at, 'Europe/Berlin'))).toEqual(['Feb 2026', 'Mar 2026', 'Mar 2026', 'Apr 2026'])
  })
})

describe('what a page that leads there says of it', () => {
  const allowed = (...a: PastWork['allowed']) => a
  test('offered until somebody had it read, and only to who may; then that it goes on, that it waits, how many items wait, or nothing', () => {
    const never = { reading: null, repositories: [repository], allowed: allowed('start') }
    expect([nextOfPast(past(never)), nextOfPast(past({ ...never, allowed: [] })), nextOfPast(past({ ...never, repositories: [] }))]).toEqual([{ is: 'offer' }, null, null])
    for (const state of ['collecting', 'reading', 'phases'] as const) expect(nextOfPast(past({ reading: reading({ state }), allowed: allowed('stop') }))).toEqual({ is: 'reading' })
    // it goes on by itself the next day; for every other pause a person has to say so
    expect(PAST_WORK_PAUSES.map((pause) => [pause, nextOfPast(past({ reading: reading({ state: 'paused', pause }), allowed: allowed('start', 'takeOver') }))?.is])).toEqual([['budget', 'paused'], ['daily_limit', 'reading'], ['failures', 'paused'], ['agent_unavailable', 'paused']])
    const items = { ...past().items, all: 40, takenOver: 3 }
    for (const state of ['done', 'stopped'] as const) expect(nextOfPast(past({ reading: reading({ state }), items, allowed: allowed('start', 'correct', 'takeOver') }))).toEqual({ is: 'items', count: 37 })
    // all of them are work items, or this person may not take them over
    expect(nextOfPast(past({ items, allowed: allowed('start') }))).toEqual({ is: 'read' })
  })
})

describe('how far the reading is', () => {
  test('every state and every reason to wait has a sentence', () => {
    for (const state of PAST_WORK_STATES) {
      for (const pause of state === 'paused' ? PAST_WORK_PAUSES : [null]) {
        const { key, values } = stateWords(past({ reading: reading({ state, pause }) }), 'en')
        expect(en(key, values), `${state} ${pause}`).not.toMatch(/specs\.|\{\{/)
      }
    }
    for (const key of [...Object.values(PAUSE_KEYS), ...Object.values(LEFT_OUT_KEYS)]) expect(en(key), key).not.toStartWith('specs.')
    expect(Object.keys(LEFT_OUT_KEYS)).toEqual([...PAST_WORK_LEFT_OUT])
  })

  test('it says how much was read, and what is still missing', () => {
    const words = (more: Partial<PastWork>) => {
      const { key, values } = stateWords(past(more), 'en')
      return en(key, values)
    }
    expect(words({ reading: reading({ state: 'reading' }), works: { all: 2_400, told: 900, leftOut: 100, waiting: 1_400, takenOut: 0 } })).toContain('1,000 of 2,400')
    expect(words({ works: { all: 10, told: 9, leftOut: 0, waiting: 1, takenOut: 0 } })).toBe('The history was read, but for 1 piece of work.')
    expect([isAtWork(null), ...PAST_WORK_STATES.map((state) => isAtWork({ state }))]).toEqual([false, true, true, true, false, false, false])
  })

  test('more is offered than what is spent, and never more than there is', () => {
    expect(budgetOffered(null)).toBe(3)
    expect(budgetOffered({ budgetUsd: 3, spentUsd: 3, estimate: { lowUsd: 1, highUsd: 2.4 } })).toBe(6)
    expect(budgetOffered({ budgetUsd: 20, spentUsd: 3, estimate: null })).toBe(20)
    expect(budgetOffered({ budgetUsd: 990, spentUsd: 995, estimate: { lowUsd: 10, highUsd: 40 } })).toBe(1_000)
  })
})

describe('what is shown, and corrected', () => {
  test('each number beside the phases asks for exactly what it counts', () => {
    const shows = PAST_SHOWS.filter((s): s is Exclude<PastShow, ''> => s !== '')
    expect(shows.map((s) => countOf(s, past()))).toEqual([30, 8, 2, 3, 1])
    expect(shows.map(queryOf)).toEqual([{ certainty: 'pull_request' }, { certainty: 'commits' }, { certainty: 'ticket' }, { feature: 'none' }, { state: 'taken_out' }])
  })

  test('what is a work item, or was taken out, is not corrected here', () => {
    expect(mayCorrect(item())).toBe(true)
    expect(mayCorrect(item({ workItem: { id: id(5), key: 'SHOP-5' } }))).toBe(false)
    expect(mayCorrect(item({ takenOut: true }))).toBe(false)
    expect(seenOf(item())).toEqual({ id: id(1), version: 3 })
    expect(toTakeOver(past({ items: { ...past().items, takenOver: 38 } }))).toBe(2)
  })

  const refused = (reason: string, details: Record<string, unknown> = {}) => pastWorkProblem(new PlatformApiError({ status: 409, code: 'conflict', message: 'no', details: { reason, ...details } }))
  test('a refusal is said in words, and reads the page again when it is out of date', () => {
    const words = (reason: string, details?: Record<string, unknown>) => {
      const { key, values } = refused(reason, details)
      return en(key, values)
    }
    expect(words('changed', { names: ['Customers pay by card'] })).toBe('Somebody changed “Customers pay by card” meanwhile. The page shows it as it is now.')
    expect(words('changed', { names: ['A', 'B', 'C', 'D'] })).toContain('4 of them meanwhile, such as A, B, and C')
    expect(words('changed')).toBe(en('specs.pastWork.refused.changed'))
    for (const reason of ['changed', 'taken_over', 'name_taken', 'no_repository', 'reading_state', 'one_left']) expect(words(reason), reason).not.toStartWith('specs.')
    expect(['changed', 'taken_over', 'reading_state', 'name_taken'].map((r) => refused(r).stale ?? false)).toEqual([true, true, true, false])
    expect(refused('name_taken').field).toBe('name')
  })
})

describe('the parts of the page', () => {
  const place = { canCorrect: true } as ItemsPlace
  const nothing = () => {}

  test('a phase: its number, name, how many items and when; its menu is there for whoever may correct it, and until it is a phase of the project', () => {
    const draw = (of: PastWorkPhase, canCorrect = true) => render(<PhaseSection phase={of} index={2} isOpen={false} canJoin onToggle={nothing} onRename={nothing} onJoin={nothing} place={{ ...place, canCorrect }} />)
    const markup = draw(phase(2, { name: 'Pay & <b>ship</b>' }))
    expect(textOf(markup)).toStartWith('2 Pay & <b>ship</b> 12 items')
    expect(markup).toContain('aria-expanded="false"')
    expect(markup).toContain('aria-haspopup="menu"')
    expect(draw(phase(2), false)).not.toContain('aria-haspopup="menu"')
    expect(draw(phase(2, { phaseId: id(77) }))).not.toContain('aria-haspopup="menu"')
  })

  const side = (of: PastWork, criteria = 0, canMake = true, years: PastWorkYears['years'] = []) =>
    render(<SidePanels past={of} show="commits" onShow={nothing} years={{ status: 'ready', data: { years } } as never} left={{ status: 'ready', data: { criteria, requirements: 1, items: criteria ? [{ id: id(3), name: 'CHK-1', text: 'Pay', feature: { id: id(800), name: 'Checkout' }, criteria: 4, without: 2 }] : [] } } as never} canMake={canMake} onMake={nothing} />)
  test('beside them: how sure it is, what is left to build and what is not told; a number that is shown is pressed', () => {
    const markup = side(past(), 2)
    expect([...markup.matchAll(/data-past-panel="([^"]+)"/g)].map(([, name]) => name)).toEqual(['gives', 'sure', 'left', 'not-told'])
    expect(markup.match(/aria-pressed="true"[^>]*data-past-show="([^"]+)"/)?.[1]).toBe('commits')
    expect([...markup.matchAll(/data-past-not-told="([^"]+)"/g)].map(([, name]) => name)).toEqual(['versions', 'typo'])
    expect(textOf(markup)).toContain('2 criteria have no code behind them. Make 1 new item')
    expect(side(past(), 2, false)).not.toContain('data-past-make')
    expect(side(past())).not.toContain('data-past-panel="left"')
    expect(side(past({ works: { ...past().works, leftOut: 0 } }))).not.toContain('data-past-panel="not-told"')
  })

  test('the features by year: a bar for each year, the most fills the room, and its number is said in words', () => {
    const draw = (years: PastWorkYears['years']) => side(past(), 0, true, years)
    const markup = draw([{ year: 2021, features: 1 }, { year: 2022, features: 1_200 }, { year: 2024, features: 300 }])
    expect([...markup.matchAll(/data-past-year="(\d+)"/g)].map(([, year]) => year)).toEqual(['2021', '2022', '2023', '2024'])
    expect([...markup.matchAll(/past-year-bar" style="width:([\d.]+)%"/g)].map(([, width]) => Math.round(Number(width)))).toEqual([0, 100, 25])
    expect([...markup.matchAll(/<span class="sr-only">(\d[^<]*)</g)].map(([, words]) => words)).toEqual(['2021: 1 feature', '2022: 1,200 features', '2023: 0 features', '2024: 300 features'])
    expect(textOf(markup)).toContain('From the code’s history.')
    // one year is no chart, and a history without a feature has none
    const one = draw([{ year: 2024, features: 9 }])
    expect(textOf(one)).toContain('9 features, all from 2024.')
    expect(one).not.toContain('past-year-bar')
    expect(draw([])).not.toContain('data-past-panel="years"')
  })

  test('years between that brought nothing stand among them; a commit from 1970 draws no fifty empty lines and more', () => {
    expect(everyYear([])).toEqual([])
    expect(everyYear([{ year: 2020, features: 2 }, { year: 2023, features: 5 }])).toEqual([{ year: 2020, features: 2 }, { year: 2021, features: 0 }, { year: 2022, features: 0 }, { year: 2023, features: 5 }])
    const far = [{ year: 1901, features: 1 }, { year: 2024, features: 5 }]
    expect(everyYear(far)).toEqual(far)
  })

  const state = (of: PastWork) => render(<ReadingState past={of} projectId={PROJECT_ID} orgSlug="acme" projectKey="SHOP" busy={false} onStart={nothing} onStop={nothing} />)
  test('never read: connect code, begin, or wait for somebody who may', () => {
    const never = past({ reading: null, phases: [] })
    expect(state(never)).toContain('data-past-connect')
    expect(state({ ...never, repositories: [repository] })).toContain('data-past-start')
    const viewer = state({ ...never, repositories: [repository], allowed: [] })
    expect(viewer).not.toContain('data-past-start')
    expect(textOf(viewer)).toContain(en('specs.pastWork.never.who'))
    // there is code, but not for this person: nothing to connect and nothing to begin
    const closed = state({ ...never, hiddenRepositories: 1 })
    expect(closed).not.toMatch(/data-past-(connect|start)/)
    expect(textOf(closed)).toContain('1 repository of this project is closed to you.')
  })

  test('a first reading is offered to whoever may start it, and only while there is something to read', () => {
    const never = past({ reading: null, phases: [], repositories: [repository], allowed: ['start'] })
    expect(mayStartFirst(never)).toBe(true)
    expect(mayStartFirst({ ...never, repositories: [] })).toBe(false)
    expect(mayStartFirst({ ...never, allowed: [] })).toBe(false)
    expect(mayStartFirst({ ...never, reading: reading() })).toBe(false)
  })

  test('done and complete says nothing; a pause says why, with the way on', () => {
    expect(state(past({ repositories: [repository] }))).toBe('')
    const paused = state(past({ repositories: [repository], reading: reading({ state: 'paused', pause: 'budget' }), works: { all: 140, told: 20, leftOut: 0, waiting: 120, takenOut: 0 } }))
    expect(textOf(paused)).toContain(en('specs.pastWork.pause.budget', { budget: '$3.00' }))
    expect(paused).toContain('data-past-continue')
    const running = state(past({ repositories: [repository], reading: reading({ state: 'reading' }), allowed: ['stop'] }))
    expect(running).toContain('<progress')
    expect(running).toContain('data-past-stop')
    expect(running).not.toContain('data-past-continue')
  })
})

test('features that could not be read are no empty list: the choice says so, and keeps the one that is there', () => {
  const now = item().feature
  const options = (features: Parameters<typeof FeatureOptions>[0]['features']) => textOf(render(<select><FeatureOptions features={features} now={now} /></select>))
  expect(options('notRead')).toContain(en('specs.project.notRead.features'))
  expect(options('notRead')).toContain('Checkout')
  expect(options(null)).toContain(en('specs.pastWork.feature.loading'))
  expect(options([{ id: id(801), title: 'Basket', level: 1 }])).not.toContain(en('specs.project.notRead.features'))
  expect([featureValue(now, 'notRead'), featureValue(now, null), featureValue(null, 'notRead')]).toEqual(['now', 'now', 'none'])
})
