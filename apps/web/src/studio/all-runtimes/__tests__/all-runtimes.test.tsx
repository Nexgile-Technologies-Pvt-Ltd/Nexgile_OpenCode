/** The page over all Runtimes (OBS-5) as HTML, for each kind of answer, and its small sums. In the browser: apps/web/e2e/studio/all-runtimes.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import type { ComponentProps, ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { StudioAllRuntimes, StudioAreaLine } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { errorAnswer, fakeFetch, IDS } from '../../../shell/__tests__/fake-fetch'
import { createWebPlatformClient } from '../../../shell/platform'
import { AllRuntimesView, askedOf, askedPath } from '../AllRuntimesPage'
import { changeOf, hasManyFailed, isPoor, linesWith, percentWords, pointsOf } from '../words'

setupI18n()
const plain = (shown: string) => shown.replaceAll(/<[^>]+>/g, ' ').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&#x27;', "'").replaceAll(/\s+/g, ' ')
/** Every text of the page is a text, and none is the name of one. */
const whole = (node: ReactNode) => {
  const shown = renderToStaticMarkup(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>)
  expect(plain(shown)).not.toMatch(/\{\{|studio\.|undefined|\[object|NaN/)
  return shown
}
const { fetch } = fakeFetch(() => errorAnswer(500, 'internal'))
const client = createWebPlatformClient({ onUnauthorized: () => {}, fetch })

const NOW = Date.parse('2027-01-04T10:00:00.000Z')
const no = (why: 'not_known' | 'kept_back' | null = null) => ({ value: null, why })
const is = <T,>(value: T) => ({ value, why: null })
const line = (name: string, area: string | null, more: object = {}): StudioAreaLine => StudioAreaLine.parse({
  runtime: { id: IDS.acme, name, state: 'connected', console: null }, heardAt: '2027-01-04T09:59:00.000Z', isClockWrong: false, unit: null, area, isTest: false, isGone: false, agents: is(2), newAgents: 0, runs: is(100),
  failed: is(1), costUsd: is('4'), quality: { ...is('4.6'), judged: 12 }, waiting: is({ runs: 0, since: null }), budget: no(), owners: [], moreOwners: 0, ...more,
})
const day = { from: '2026-12-28', to: '2027-01-03' }
const page = (lines: StudioAreaLine[], more: object = {}, sums: object = {}) => StudioAllRuntimes.parse({
  from: '2026-12-29', to: '2027-01-04', lines, moreLines: 0, nobody: [], moreNobody: 0, behind: [], moreBehind: 0, rulesBehind: null, reading: 0,
  sums: {
    runtimes: 1, notReached: 0, notConnected: 0, agents: { value: 2, without: 0 }, newAgents: 0, runs: { value: 100, without: 0 }, failed: { value: 1, without: 0 }, costUsd: { value: '4', without: 0 }, budgets: [],
    compared: { now: { ...day, runs: 112, failed: 1, costUsd: '4' }, before: { from: '2026-12-21', to: '2026-12-27', runs: 100, failed: 2, costUsd: '5' } }, ...sums,
  },
  ...more,
})
const view = (more: Partial<ComponentProps<typeof AllRuntimesView>> = {}) => whole(
  <AllRuntimesView client={client} orgId={IDS.acme} orgSlug="acme" seesAll asked={{ days: 7, search: '' }} onAsked={() => {}} page={page([line('Berlin', 'finance')])} isOther={false} error={null} reading={false} now={NOW} onRetry={() => {}} {...more} />,
)

describe('the page', () => {
  test('whoever does not see everything reads that something can be missing, and the same words where nothing is', () => {
    const none = { nobody: [], moreNobody: 0, behind: [], moreBehind: 0, rulesBehind: null }
    const [all, some] = [true, false].map((seesAll) => view({ seesAll, page: { ...page([line('Berlin', 'finance')]), ...none } })) as [string, string]
    for (const words of ['Somebody answers for every agent that works.', 'Every place has the newest release.']) (expect(all).toContain(words), expect(some).not.toContain(words))
    for (const words of ['Only what belongs to projects that you see counts here.', 'Somebody answers for every agent that you see here.', 'Every place has the newest release of the projects that you see.']) (expect(some).toContain(words), expect(all).not.toContain(words))
  })
  test('while no agent is at work, it does not say that somebody answers for each of them', () => {
    const [nobody, unknown] = [0, 1].map((without) => plain(view({ page: page([line('Berlin', 'finance')], {}, { agents: { value: 0, without } }) }))) as [string, string]
    expect(nobody).toContain('No agent is at work yet.')
    expect(nobody).not.toContain('Somebody answers')
    // a Runtime that has not told its agents can have some
    expect(unknown).not.toContain('No agent is at work yet.')
  })
  test('says each number, how it went against before, and what is marked with words', () => {
    const shown = view({ page: page([line('Berlin', 'finance'), line('Kiel', 'service', { failed: is(6), quality: { ...is('2.9'), judged: 1 }, waiting: is({ runs: 38, since: '2027-01-04T08:00:00.000Z' }) })]) })
    for (const words of ['Runs for tests are not counted here.', 'its cost counts, and it is no run of its own', '+12% against before', '−1.1 points against before', '−20% against before', 'Many runs fail', 'Low quality', '38, the oldest came', 'All of them are heard']) {
      expect(plain(shown).replaceAll('-', '−')).toContain(words)
    }
    expect(shown.match(/data-marked/g)).toHaveLength(2)
    expect(shown).toContain('data-ready="7"')
  })
  test('a number that is not told has its reason in its place, never a 0', () => {
    const shown = view({ page: page([line('Austin', 'sales', { runs: no('not_known'), failed: no('not_known'), costUsd: no('kept_back'), quality: { ...no('kept_back'), judged: 0 }, waiting: no('not_known'), agents: no('not_known') })], {}, { runs: { value: null, without: 1 }, costUsd: { value: null, without: 1 } }) })
    expect(shown.match(/data-why="not_known"/g)).toHaveLength(4)
    expect(shown.match(/data-why="kept_back"/g)).toHaveLength(2)
    expect(plain(shown)).toContain('Not known: this Runtime was not heard, or its version does not tell this number yet.')
    expect(plain(shown)).toContain('without 1 line that does not tell it')
    // a judge that scored nothing is no gap: nothing to say, and no note about it
    const quiet = view({ page: page([line('Berlin', 'finance', { quality: { ...no(), judged: 0 } })]) })
    expect(plain(quiet)).toContain('Nothing to say')
    expect(quiet).not.toContain('data-note="not_known"')
  })
  test('other days are read: the old numbers are there and dimmed; they could not be read: only the choice of the days is', () => {
    expect(view({ asked: { days: 30, search: '' }, isOther: true, reading: true })).toMatch(/aria-busy="true"[^>]*data-all-runtimes-numbers/)
    const failed = view({ asked: { days: 30, search: '' }, isOther: true, error: new Error('away') })
    expect(failed).not.toContain('data-line=')
    expect(failed).toContain('data-days')
    expect(failed).not.toContain('data-ready')
    // the same days, read again without an answer: what was read stays
    expect(view({ error: new Error('away') })).toContain('data-line=')
  })
  test('nothing yet says what to do first, and offers no days, no file and no email', () => {
    const shown = view({ page: page([], {}, { runtimes: 0 }) })
    expect(shown).toContain('href="/o/acme/studio/runtimes"')
    for (const part of ['data-days', 'data-all-runtimes-csv', 'data-monday-email', 'data-sums']) expect(shown).not.toContain(part)
  })
  test('a name stands as it was written, and hidden signs of it are seen', () => {
    const shown = view({ page: page([line('<b>Köln</b>', 'a\u202eb'), line('Kiel', null, { runtime: { id: IDS.user, name: 'Kiel', state: 'waiting', console: null } })]) })
    expect(shown).not.toContain('<b>')
    expect(plain(shown)).not.toContain('\u202e')
    expect(plain(shown)).toContain('It has told of no area yet')
  })
  test('each number opens the runs behind it in the Console of its Runtime, when the Runtime says where that is', () => {
    const at = (more: object = {}, console: string | null = 'https://agents.example.com/console/') => line('Berlin', 'fin/ance', { runtime: { id: IDS.acme, name: 'Berlin', state: 'connected', console }, failed: is(6), waiting: is({ runs: 2, since: '2027-01-04T08:00:00.000Z' }), ...more })
    const opened = (shown: string) => [...shown.matchAll(/<a href="([^"]+)" target="_blank" rel="noopener noreferrer"[^>]*data-in-console/g)].map(([, href]) => href!.replaceAll('&amp;', '&'))
    const shown = view({ page: page([at()]) })
    const area = 'https://agents.example.com/console/areas/fin%2Fance'
    expect(opened(shown)).toEqual([`${area}/agents`, `${area}/runs?from=2026-12-29`, `${area}/runs?from=2026-12-29&state=failed`, `${area}/runs?state=waiting`, `${area}/cost?days=7`])
    expect(plain(shown)).toContain('A number that is a link opens what is behind it in the Console of that Runtime.')
    // the Console adds up at most three months of days
    expect(opened(view({ asked: { days: 365, search: '' }, page: page([at()]) })).at(-1)).toBe(`${area}/cost`)
    // a number that is not told opens nothing, nor does 0, nor an area that is gone, nor a Runtime that does not say where its Console is
    expect(opened(view({ page: page([at({ runs: no('kept_back'), costUsd: no('not_known') })]) }))).toHaveLength(3)
    expect(opened(view({ page: page([at({ agents: is(0), failed: is(0), waiting: is({ runs: 0, since: null }), costUsd: is('0.000000') })]) }))).toEqual([`${area}/runs?from=2026-12-29`])
    for (const other of [at({ isGone: true }), at({}, null)]) expect(opened(view({ page: page([other]) }))).toEqual([])
    expect(view({ page: page([at({}, null)]) })).not.toContain('data-lines-console')
  })
  test('an agent of nobody: of a project with a link to it, and of a package from outside Studio with whom to ask', () => {
    const at = { places: [{ runtime: { id: IDS.acme, name: 'Berlin' }, area: 'finance' }], morePlaces: 0, lastRelease: null }
    const shown = view({ page: page([line('Berlin', 'finance')], { nobody: [{ project: { id: IDS.user, title: 'Letters' }, package: 'letters', id: 'reader', title: 'The reader', ...at }, { project: null, package: 'returns', id: 'sorter', title: null, ...at }] }) })
    for (const words of ['The reader', 'Letters', 'Its release is not known in Studio', 'sorter', 'returns', 'Works in Berlin / finance', 'Its package was not released in Studio. Ask who looks after this Runtime.']) expect(plain(shown)).toContain(words)
    expect(shown.match(/<a [^>]*>sorter/)).toBeNull()
    expect(plain(shown)).not.toContain('Somebody answers for every agent')
  })
  test('content rules that are behind: with their number, and one that has none', () => {
    const shown = view({ page: page([line('Berlin', 'finance')], { rulesBehind: { newest: 4, runtimes: [{ id: IDS.acme, name: 'Berlin', number: 3 }, { id: IDS.user, name: 'Austin', number: null }], more: 2 } }) })
    for (const words of ['Newest is number 4', 'Berlin still has number 3', 'Austin has none yet']) expect(plain(shown)).toContain(words)
  })
})

describe('small sums', () => {
  test('against before: nothing before is no comparison, and what rounds to nothing went nowhere', () => {
    expect([changeOf(112, 100)?.way, changeOf(90, 100)?.way, changeOf(100_001, 100_000)?.way]).toEqual(['more', 'less', 'same'])
    expect([changeOf(5, 0), changeOf(5, undefined)]).toEqual([null, null])
    expect(pointsOf({ runs: 1_000, failed: 14 }, { runs: 1_000, failed: 17 })?.way).toBe('less')
    expect([pointsOf({ runs: 0, failed: 0 }, { runs: 10, failed: 1 }), pointsOf({ runs: 10, failed: 1 }, null)]).toEqual([null, null])
    expect(percentWords(1.44)).toBe('1.4%')
  })
  test('marked: over 5 of 100 failed, under 4 of 5; not at the limit, and not without a number', () => {
    expect([is(6), is(5), no('not_known')].map((failed) => hasManyFailed({ runs: is(100), failed }))).toEqual([true, false, false])
    expect(hasManyFailed({ runs: is(0), failed: is(0) })).toBe(false)
    expect([is('3.99'), is('4'), no()].map((quality) => isPoor({ quality: { ...quality, judged: 1 } }))).toEqual([true, false, false])
  })
  test('the search finds every word anywhere in the names, without the marks of letters', () => {
    const lines = [line('Köln', 'finance'), line('Kiel', 'finance', { unit: { id: IDS.user, name: 'North', may: 'look' } })]
    const found = (words: string) => linesWith(lines, words).map(({ runtime }) => runtime.name)
    expect([found('KOLN'), found('finance'), found('north fin'), found('  '), found('köln north')]).toEqual([['Köln'], ['Köln', 'Kiel'], ['Kiel'], ['Köln', 'Kiel'], []])
  })
  test('the address keeps the days and the search; days that nobody offers are the usual ones', () => {
    expect([askedOf('days=30&search=a+b'), askedOf('days=12'), askedOf('days=x&search='), askedOf('')]).toEqual([{ days: 30, search: 'a b' }, ...Array.from({ length: 3 }, () => ({ days: 7, search: '' }))])
    for (const asked of [{ days: 7, search: '' }, { days: 90, search: '<b> & ü' }]) expect(askedOf(new URL(askedPath('acme', asked), 'http://x.test').search)).toEqual(asked)
  })
})
