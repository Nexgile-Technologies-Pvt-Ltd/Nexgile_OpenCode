/** The reports for any days over all Runtimes (SEE-4): what stands in the address, the words of a cell, and the page for each kind of answer. In the browser: apps/web/e2e/studio/use-of-all.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import type { ComponentProps, ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { USE_BESIDE, USE_TIMES } from '@nexgile/agent-spec/use-times'
import { STUDIO_USE_APART, STUDIO_USE_BESIDE, STUDIO_USE_BY, STUDIO_USE_COLUMNS, STUDIO_USE_TIMES, STUDIO_USUAL_USE_COLUMNS, StudioUseReport, type StudioUseKey, type StudioUseSums } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { errorAnswer, fakeFetch, IDS } from '../../../shell/__tests__/fake-fetch'
import { createWebPlatformClient } from '../../../shell/platform'
import { askedOf, askedPath, COLUMNS, columnsOf, inOrder, isDay, questionOf, thenOf, USUAL } from '../use/asked'
import { UseView } from '../use/UsePage'
import { cellWords, changeWords, lengthWords, nameOf, shareWords, tokenWords } from '../use/words'
import { linesWith, weekOf } from '../../report/words'

setupI18n()
const t = i18n.getFixedT('en')
const plain = (shown: string) => shown.replaceAll(/<[^>]+>/g, ' ').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&#x27;', "'").replaceAll(/\s+/g, ' ')
/** Every text of the page is a text, and none is the name of one. */
const whole = (node: ReactNode): string => {
  const shown = renderToStaticMarkup(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>)
  expect(plain(shown)).not.toMatch(/\{\{|studio\.|undefined|\[object|NaN|Infinity/)
  return shown
}
const client = createWebPlatformClient({ onUnauthorized: () => {}, fetch: fakeFetch(() => errorAnswer(500, 'internal')).fetch })

const NOTHING: StudioUseSums = {
  runs: null, allRuns: null, talks: null, people: null, failed: null, waited: null, worked: null, firstWord: null, savedMinutes: null, costUsd: null, calls: null, callsWithoutPrice: null, tokensIn: null, tokensCached: null, tokensOut: null,
  tokensThinking: null, score: null, before: null,
}
const sums = (more: Partial<StudioUseSums> = {}): StudioUseSums => ({
  ...NOTHING, runs: 1_980, allRuns: 2_000, talks: 310, people: 42, failed: 14, waited: 700, worked: { runs: 1_980, middle: 48_000, mean: 61_000, p95: 200_000 }, firstWord: { runs: 300, middle: 1_240, mean: 1_300, p95: 4_000 },
  savedMinutes: '9000', costUsd: '412.5', calls: 9_000, callsWithoutPrice: 0, tokensIn: 30_000_000, tokensCached: 9_000_000, tokensOut: 1_200_000, tokensThinking: 0, score: { judged: 20, mean: 4.45 }, ...more,
})
const area = (runtime: string, name: string): StudioUseKey => ({ by: 'area', runtime: { id: IDS.acme, name: runtime }, area: name })
const report = (more: object = {}) => StudioUseReport.parse({
  days: { from: '2026-10-01', to: '2026-12-31' }, beside: null, by: 'area', then: null, total: sums(), lines: [{ key: area('Berlin', 'finance'), sums: sums(), lines: [], moreLines: 0 }], moreLines: 0, hasRuntimes: true, holes: [], tellsLess: [],
  moreTellsLess: 0, seesPeople: true, ...more,
})
const view = (more: Partial<ComponentProps<typeof UseView>> = {}): string => whole(
  <UseView client={client} orgId={IDS.acme} orgSlug="acme" seesAll asked={{ ...USUAL, by: 'area' }} onAsked={() => {}} report={report()} isOther={false} error={null} reading={false} onRetry={() => {}} {...more} />,
)

describe('the address', () => {
  test('has the same names of times as a Runtime, so that both mean the same days', () => {
    expect([...STUDIO_USE_TIMES]).toEqual([...USE_TIMES])
    expect([...STUDIO_USE_BESIDE] as string[]).toEqual([...USE_BESIDE, 'nothing'])
  })
  test('is read back as it was written, for every time and every two groupings that go together', () => {
    let seen = 0
    for (const time of [...STUDIO_USE_TIMES.map((name) => ({ name })), { from: '2026-12-28', to: '2027-01-03' }]) for (const by of STUDIO_USE_BY) for (const then of [null, ...thenOf(by)]) {
      const asked = { time, beside: STUDIO_USE_BESIDE[seen % 3]!, by, then, columns: seen % 2 ? (['runs', 'p95_time'] as const) : null }
      const path = askedPath('acme', asked)
      expect(askedOf(path.split('?')[1] ?? '')).toEqual(asked)
      expect(path.startsWith('/o/acme/studio/all-runtimes/use')).toBe(true)
      seen += 1
    }
    expect(seen).toBeGreaterThan(1_500)
    expect(askedPath('acme', USUAL)).toBe('/o/acme/studio/all-runtimes/use')
  })
  test('what cannot be read is as if it were not there', () => {
    for (const query of ['', 'time=never&by=dogs&then=cats&beside=me&columns=x,y', 'then=runtime', 'time=%00&columns=']) expect(askedOf(query)).toEqual(USUAL)
    // two of these never go together
    for (const by of STUDIO_USE_APART) for (const then of STUDIO_USE_APART) expect(askedOf(`by=${by}&then=${then}`)).toEqual({ ...USUAL, by, then: null })
    expect(askedOf('time=days&from=2026-02-30&to=2026-03-01').time).toEqual({ from: '', to: '2026-03-01' })
    expect(questionOf(askedOf('time=days&from=2026-02-30&to=2026-03-01'))).toBeNull()
    // whoever names the last day first means the same days
    expect(askedOf('time=days&from=2026-12-31&to=2026-12-01').time).toEqual({ from: '2026-12-01', to: '2026-12-31' })
    expect(inOrder({ from: '2026-12-31', to: '' })).toEqual({ from: '2026-12-31', to: '' })
    expect(['2028-02-29', '2027-02-29', '2027-1-1', 'today'].map(isDay)).toEqual([true, false, false, false])
  })
  test('the columns keep the order of the table, and each one can be chosen', () => {
    expect([...COLUMNS].toSorted()).toEqual([...STUDIO_USE_COLUMNS].toSorted())
    expect(columnsOf('failed,runs,dogs,runs')).toEqual(['runs', 'failed'])
    expect(columnsOf('dogs')).toBeNull()
  })
})

describe('the words', () => {
  test('of times have the two parts that say something', () => {
    expect([0, 940, 4_200, 9_949, 9_950, 48_400, 59_600, 760_000, 3_600_000, 11_100_000].map(lengthWords)).toEqual(['0 sec', '0.9 sec', '4.2 sec', '9.9 sec', '10 sec', '48 sec', '1 min', '12 min 40 sec', '1 hr', '3 hr 5 min'])
  })
  test('of a share say that a few of very many are not none', () => {
    expect([[14, 2_000], [0, 2_000], [3, 10_000], [1, 3], [2_000, 2_000]].map(([part, all]) => shareWords(part!, all!))).toEqual(['0.7%', '0%', '0.03%', '33.3%', '100%'])
    expect([950, 99_999, 31_200_000].map(tokenWords)).toEqual(['950', '99,999', '31.2M'])
  })
  test('of a cell: each column says its number, and nothing that nobody told', () => {
    expect(COLUMNS.map((column) => cellWords(column, sums(), sums({ costUsd: '1650' })))).toEqual([
      '1,980', '2,000', '310', '42', '31.2M', '30M', '9M', '1.2M', '0', '$412.50', '$0.2083', '25%', '48 sec', '1 min 1 sec', '3 min 20 sec', '1.2 sec', '0.7%', '35%', '4.5', '150 hr',
    ])
    expect(COLUMNS.map((column) => cellWords(column, NOTHING, NOTHING))).toEqual(COLUMNS.map(() => null))
    // no run is no share of runs, and nothing was paid for one
    expect(['failed', 'waited', 'cost_per_run', 'cost_share'].map((column) => cellWords(column as 'failed', sums({ allRuns: 0, runs: 0, failed: 0, waited: 0, costUsd: '0' }), sums({ costUsd: '0' })))).toEqual([null, null, null, null])
  })
  test('of what stands beside it', () => {
    const beside = (now: Partial<StudioUseSums>, before: StudioUseSums['before']) => (['runs', 'cost', 'failed'] as const).map((column) => changeWords(t, column, sums({ ...now, before }))?.said ?? null)
    expect(beside({ runs: 112, costUsd: '80' }, { runs: 100, costUsd: '100' })).toEqual(['+12%', '−20%', null])
    expect(beside({ runs: 5, costUsd: '0' }, { runs: 0, costUsd: '0.00' })).toEqual(['new', null, null])
    expect(beside({ runs: 0 }, { runs: 10, costUsd: null })).toEqual(['−100%', null, null])
    expect(beside({}, null)).toEqual([null, null, null])
  })
  test('of weeks: a year can have 53 of them, and the week over New Year belongs to one year', () => {
    expect(['2026-12-28', '2027-01-04', '2020-12-28', '2021-01-04', '2024-12-30', '2026-01-05'].map(weekOf)).toEqual([53, 1, 53, 1, 1, 2])
  })
  test('of every kind of line: what is not told, what is none, and names of any kind', () => {
    const says = (key: StudioUseKey): string => {
      const { name, of } = nameOf(t, key)
      return of === '' ? name : `${name} · ${of}`
    }
    const ORIGIN = { package: 'refund' }
    expect(([
      { by: 'runtime', id: IDS.acme, name: '<b>Berlin</b>' }, area('Berlin', 'finance'), { by: 'unit', unit: null }, { by: 'unit', unit: { id: IDS.acme, name: 'Service' } }, { by: 'package', ...ORIGIN }, { by: 'agent', ...ORIGIN, agent: 'reader' },
      { by: 'agent', ...ORIGIN, agent: '' }, { by: 'agent', ...ORIGIN, agent: null }, { by: 'workflow', ...ORIGIN, workflow: 'refund' }, { by: 'release', ...ORIGIN, version: '1.2.0' }, { by: 'model', model: 'm-1' }, { by: 'model', model: '' }, { by: 'model', model: null },
      { by: 'cost_centre', costCentre: '4711' }, { by: 'cost_centre', costCentre: '' }, { by: 'cost_centre', costCentre: null }, { by: 'day', at: '2026-12-31' }, { by: 'week', at: '2026-12-28' }, { by: 'month', at: '2026-12' },
    ] satisfies StudioUseKey[]).map(says)).toEqual([
      '<b>Berlin</b>', 'finance · Berlin', 'No unit', 'Service', 'refund', 'reader · refund', 'Steps without an agent · refund', 'Not told · refund', 'refund · refund', '1.2.0 · refund', 'm-1', 'No model was asked', 'Not told', '4711', 'No cost centre', 'Not told',
      expect.stringMatching(/Thu.*Dec.*2026/), expect.stringMatching(/^Week 53 · from /), 'December 2026',
    ])
    const person = (kind: 'person' | 'key' | 'gone' | 'people' | 'nobody' | 'not_told', name: string | null = null, email: string | null = null): string => says({ by: 'person', kind, name, email })
    expect([person('person', 'Mia', 'mia@acme.test'), person('person', null, 'mia@acme.test'), person('person'), person('key', 'Nightly'), person('key'), person('gone'), person('people'), person('nobody'), person('not_told')])
      .toEqual(['Mia · mia@acme.test', 'mia@acme.test', 'Person', 'Program Nightly', 'Program', 'Somebody who has left', 'All people of an area that names nobody', 'Times, events and tests', 'Not told'])
  })
  test('a search finds a line by what is in it, also without the dots of its letters', () => {
    const inner = (agent: string) => ({ key: { by: 'agent' as const, package: 'refund', agent }, sums: sums() })
    const lines = report({ then: 'agent', lines: [{ key: area('Nürnberg', 'finance'), sums: sums(), lines: [inner('reader'), inner('writer')], moreLines: 0 }, { key: area('Kiel', 'service'), sums: sums(), lines: [inner('caller')], moreLines: 3 }] }).lines
    const found = (search: string) => linesWith(lines, search, (key) => nameOf(t, key)).map((line) => [nameOf(t, line.key).name, line.lines.length])
    expect(found('')).toEqual([['finance · Nürnberg', 2], ['service · Kiel', 1]])
    expect(found(' NURNBERG ')).toEqual([['finance · Nürnberg', 2]])
    expect(found('writer')).toEqual([['finance · Nürnberg', 1]])
    expect(found('nobody')).toEqual([])
  })
})

describe('the page', () => {
  test('has a name for each column, each choice, and says nothing twice', () => {
    const shown = view({ asked: { ...USUAL, by: 'area', columns: COLUMNS } })
    for (const heading of shown.matchAll(/role="columnheader"[^>]*>([^<]+)</g)) expect(heading[1]!.length).toBeGreaterThan(2)
    expect([...shown.matchAll(/role="columnheader"/g)]).toHaveLength(COLUMNS.length + 1)
    for (const choice of ['time', 'beside', 'by', 'then']) expect(shown).toContain(`data-use-choice="${choice}"`)
    expect(plain(shown)).toContain(`Columns ${COLUMNS.length} of ${COLUMNS.length}`)
    expect(plain(view())).toContain(`Columns ${STUDIO_USUAL_USE_COLUMNS.length} of ${COLUMNS.length}`)
  })
  test('names each Runtime whose numbers are missing, and those that will not come', () => {
    const [one, two] = [{ runtime: { id: IDS.acme, name: 'Kiel <i>' }, heardAt: '2026-12-20T10:00:00.000Z', isTakenBack: false, from: '2026-12-20' }, { runtime: { id: IDS.beta, name: 'Old' }, heardAt: '2026-11-20T10:00:00.000Z', isTakenBack: true, from: '2026-11-20' }]
    const shown = plain(view({ report: report({ holes: [one, two] }) }))
    expect(shown).toContain('Numbers are missing here')
    expect(shown).toMatch(/Kiel <i>: last heard .*2026.* What it did since .*20.* comes as soon as it is back\./)
    expect(shown).toMatch(/Old: its key was taken back\. What it did since .*20.* is not known\./)
    expect(plain(view())).not.toContain('Numbers are missing here')
    // also where no line is left: a Runtime that is silent is no reason to say that nobody worked, without naming it
    expect(plain(view({ report: report({ lines: [], total: NOTHING, holes: [one] }) }))).toContain('Kiel')
  })
  test('says which areas tell less, a few by name and the others by number', () => {
    const less = (tells: string, count: number, keepsBack: string[] = []) => Array.from({ length: count }, (_, at) => ({ runtime: { id: IDS.acme, name: 'Berlin' }, area: `${tells}-${at}`, tells, keepsBack }))
    const shown = plain(view({ report: report({ tellsLess: [...less('no', 7), ...less('old', 1), ...less('numbers', 2, ['cost', 'agents'])], moreTellsLess: 100 }) }))
    expect(shown).toContain('Only runs, failed runs, cost and score: no-0 of Berlin, no-1 of Berlin, no-2 of Berlin, no-3 of Berlin, no-4 of Berlin, and 102 more areas')
    expect(shown).toContain('Their Runtime is older than these reports: old-0 of Berlin')
    expect(shown).toContain('numbers-0 of Berlin keeps back: cost and tokens and the names of agents')
    expect(view()).not.toContain('data-use-less')
  })
  test('what single people used is for an Owner or an Admin, and nobody else is offered it', () => {
    const asked = { ...USUAL, by: 'person' as const }
    const closed = view({ seesAll: false, asked, report: null })
    expect(plain(closed)).toContain('Only an Owner or an Admin sees what single people have used.')
    expect(closed).not.toContain('data-use-lines')
    expect(view({ seesAll: false })).not.toContain('value="person"')
    expect(view()).toContain('value="person"')
    // whoever may not see it cannot save it either
    expect([...closed.matchAll(/<button[^>]*disabled=""[^>]*data-use-file/g)]).toHaveLength(2)
  })
  test('without numbers it says what to do first, and has nothing to save', () => {
    for (const [hasRuntimes, words] of [[true, 'No agent worked in these days'], [false, 'No Runtime is connected yet']] as const) {
      const shown = view({ report: report({ lines: [], total: NOTHING, hasRuntimes }) })
      expect(plain(shown)).toContain(words)
      expect([...shown.matchAll(/<button[^>]*disabled=""[^>]*data-use-file/g)]).toHaveLength(2)
      expect(shown.includes('/o/acme/studio/runtimes')).toBe(!hasRuntimes)
    }
    expect(plain(view({ asked: { ...USUAL, time: { from: '', to: '2026-12-31' } }, report: null }))).toContain('Choose the first and the last day of the report.')
  })
  test('while it reads and when it cannot be read', () => {
    expect(plain(view({ report: null, reading: true }))).toContain('Loading the report…')
    const failed = view({ report: null, error: new Error('gone') })
    expect(plain(failed)).toContain('Try again')
    // the numbers of another choice do not stand under an error as if they were these
    expect(view({ isOther: true, error: new Error('gone') })).not.toContain('data-use-lines')
    expect(view({ isOther: false, error: new Error('gone') })).toContain('data-use-lines')
  })
  test('says that runs for tests count, and of which areas they do not', () => {
    const withTests = 'Runs for tests and runs that another run started count too.'
    const without = 'Areas that do not tell all numbers are in here without their runs for tests: see “What some areas do not tell”.'
    const tells = (how: string | null): string => plain(view({ report: report(how === null ? {} : { tellsLess: [{ runtime: { id: IDS.acme, name: 'Berlin' }, area: 'finance', tells: how, keepsBack: [] }] }) }))
    for (const how of ['no', 'old', 'numbers', null]) {
      const shown = tells(how)
      expect(shown).toContain(withTests)
      if (how === 'no' || how === 'old') expect(shown).toContain(without)
      else expect(shown).not.toContain(without)
    }
    expect(tells('no')).toContain('without runs for tests, and a run that another run started counts with its cost only')
  })
  test('the notes say what is not in the cost, what is only in the file, and what counts for whom', () => {
    const shown = plain(view({ seesAll: false, asked: { ...USUAL, by: 'model' }, report: report({ by: 'model', lines: [{ key: { by: 'model', model: 'm-1' }, sums: sums(), lines: [], moreLines: 0 }], moreLines: 12, total: sums({ callsWithoutPrice: 1 }) }) }))
    for (const words of ['1 call has no price', '12 more lines are only in the file.', 'A run with two agents, or with two models, stands in the lines of both, and once in the sum.', 'Only what belongs to projects that you see counts here.']) expect(shown).toContain(words)
  })
})
