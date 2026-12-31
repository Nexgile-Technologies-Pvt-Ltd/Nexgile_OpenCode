import { expect, test } from 'bun:test'
import { textsOf } from '../../i18n/all.ts'
import type { Column } from '../asked.ts'
import { TIMES } from '../asked.ts'
import {
  besideIn, cellOf, changeOf, daysIn, groupedIn, isUsed, type Key, type Line, monthIn, monthsFor, nameOf, peopleInSeveral, shareIn, type Sums, timeIn, tokensIn, usdIn, weekOf,
} from '../report.ts'

const en = textsOf('en')
const de = textsOf('de')
const plain = (text: string | null): string | null => text?.replace(/[\u00a0\u202f\u2009]/g, ' ') ?? null
const sums = (more: Partial<Sums> = {}): Sums => ({
  runs: 8204, people: 212, costUsd: '288.1', calls: 1, callsWithoutPrice: 0, tokensIn: 28_000_000, tokensCached: 12_400_000, tokensOut: 3_000_000, tokensThinking: 4_512, tools: 0,
  ofRuns: { all: 9000, talks: 3110, failed: 99, waited: 810, worked: { runs: 1, middle: 3000, mean: 4100, p95: 92_000 }, savedMinutes: 38_400 }, firstWord: { runs: 1, middle: 640, mean: 700, p95: 900 }, score: { judged: 3, mean: 4.333 }, before: null, ...more,
})
const line = (about: Key, more: Partial<Sums> = {}): Line => ({ about, ...sums(more), lines: [], more: 0 })

test('a month, an amount and a number of tokens are written as in the language', () => {
  expect([monthIn('en', '2026-12'), monthIn('de', '2026-03')]).toEqual(['December 2026', 'März 2026'])
  expect(['212.4', '1234.5', '0', '0.0301', '0.00001234', '0.12345'].map((usd) => plain(usdIn('en', usd)))).toEqual(['212.40', '1,234.50', '0.00', '0.0301', '0.000012', '0.1235'])
  expect(plain(usdIn('de', '1234.5'))).toBe('1.234,50')
  expect([0, 4_512, 99_999, 100_000, 31_200_000, 2_000_000_000].map((tokens) => plain(tokensIn('en', tokens)))).toEqual(['0', '4,512', '99,999', '100K', '31.2M', '2B'])
  expect(plain(tokensIn('de', 31_200_000))).toBe('31,2 Mio.')
  // a few of very many are not none
  expect([[0, 9], [99, 9000], [1, 1], [3, 100_000], [1, 3]].map(([part, all]) => plain(shareIn('en', part!, all!)))).toEqual(['0%', '1.1%', '100%', '0.003%', '33.3%'])
})

test('each column says its number, and nothing where nobody knows it', () => {
  const said = (language: 'en' | 'de', of: Sums) => (column: Column) => plain(cellOf(language, column, of, sums({ costUsd: '329.8' })))
  const ALL: Column[] = ['runs', 'all_runs', 'talks', 'people', 'tokens', 'tokens_in', 'tokens_cached', 'tokens_out', 'tokens_thinking', 'cost', 'cost_per_run', 'cost_share', 'middle_time', 'average_time', 'p95_time', 'first_word', 'failed', 'waited', 'score', 'time_saved']
  expect(ALL.map(said('en', sums()))).toEqual(['8,204', '9,000', '3,110', '212', '31M', '28M', '12.4M', '3M', '4,512', '288.10', '0.0351', '87.4%', '3 s', '4.1 s', '1 min 32 s', '640 ms', '1.1%', '9%', '4.3', '640 h'])
  expect(ALL.map(said('de', sums()))).toEqual(['8.204', '9.000', '3.110', '212', '31 Mio.', '28 Mio.', '12,4 Mio.', '3 Mio.', '4.512', '288,10', '0,0351', '87,4 %', '3 s', '4,1 s', '1 Min. 32 s', '640 ms', '1,1 %', '9 %', '4,3', '640 Std.'])
  const unknown = sums({ runs: null, people: null, tokensThinking: null, ofRuns: null, firstWord: null, score: null })
  expect(ALL.filter((column) => said('en', unknown)(column) === null)).toEqual(['runs', 'all_runs', 'talks', 'people', 'tokens_thinking', 'cost_per_run', 'middle_time', 'average_time', 'p95_time', 'first_word', 'failed', 'waited', 'score', 'time_saved'])
  const never = sums({ runs: 0, ofRuns: { all: 0, talks: 0, failed: 0, waited: 0, worked: null, savedMinutes: 0 } })
  expect((['runs', 'talks', 'failed', 'middle_time', 'cost_per_run', 'time_saved'] as Column[]).map(said('en', never))).toEqual(['0', '0', null, null, null, '0 s'])
  expect([25, 60, 270, 6_000, 6_001].map((savedMinutes) => said('en', sums({ ofRuns: { ...sums().ofRuns!, savedMinutes } }))('time_saved'))).toEqual(['25 min', '1 h', '4.5 h', '100 h', '100 h'])
  expect(cellOf('en', 'cost_share', sums({ costUsd: '0' }), sums({ costUsd: '0' }))).toBeNull()
})

test('runs and cost say how much they changed, and only when something is known to stand beside them', () => {
  const change = (column: Column, more: Partial<Sums>, texts = en) => { const found = changeOf(texts, column, sums(more)); return found && [plain(found.said), plain(found.value)] }
  expect(change('runs', { before: { runs: 7325, costUsd: '277' } })).toEqual(['+12%', '7,325'])
  expect(change('cost', { before: { runs: 7325, costUsd: '313.2' } }, de)).toEqual(['−8 %', '313,20'])
  expect(change('cost', { before: { runs: 7325, costUsd: '288.1' } })).toEqual(['0%', '288.10'])
  expect(change('runs', { before: { runs: 0, costUsd: '0' } })).toEqual(['new', '0'])
  expect([change('runs', {}), change('runs', { before: { runs: null, costUsd: '1' } }), change('runs', { runs: 0, before: { runs: 0, costUsd: '0' } }), change('people', { before: { runs: 1, costUsd: '1' } })]).toEqual([null, null, null, null])
})

test('a line has the name of what it is about, and what that belongs to', () => {
  const names = (about: Key, texts = en) => { const { name, of } = nameOf(texts, about); return [plain(name), plain(of)] }
  const person = (kind: 'person' | 'key' | 'gone' | 'people' | 'nobody', name: string | null = null): Key => ({ by: 'person', kind, id: '41', name, email: null })
  expect([names(person('person', 'Mia')), names(person('person'))]).toEqual([['Mia', ''], ['41', '']])
  expect((['key', 'gone', 'people', 'nobody'] as const).map((kind) => names(person(kind, kind === 'key' ? 'Mailbox' : null))[0])).toEqual(['Mailbox (program)', 'Gone: person 41', 'All people', 'Times, events and tests'])
  expect(names(person('gone'), de)[0]).toBe('Nicht mehr da: Person 41')
  // a name with letters that nobody sees shows them
  expect(names(person('person', 'Mia\u202eevE'))[0]).not.toContain('\u202e')

  const agent = (title: string | null, id = 'refund-clerk'): Key => ({ by: 'agent', package: 'refund', agent: id, title })
  expect(nameOf(en, agent('Refund clerk'))).toEqual({ key: 'refund/refund-clerk', name: 'Refund clerk', of: 'refund', agent: { package: 'refund', id: 'refund-clerk' } })
  // one that no release has any more has no page
  expect(nameOf(en, agent(null))).toMatchObject({ name: 'refund-clerk', agent: null })
  expect(names(agent(null, ''))).toEqual(['Steps without an agent', 'refund'])
  expect(names({ by: 'workflow', package: 'refund', workflow: 'mail', title: 'Letters' })).toEqual(['Letters', 'refund'])
  expect([names({ by: 'release', package: 'refund', release: '0123456789', version: '1.2.0' }), names({ by: 'release', package: 'refund', release: '0123456789', version: null })]).toEqual([['1.2.0', 'refund'], ['01234567', 'refund']])
  expect([names({ by: 'model', connection: 'main', model: 'large-1' }), names({ by: 'model', connection: '', model: '' })]).toEqual([['large-1', 'main'], ['No model was asked', '']])
  expect([names({ by: 'package', package: 'new-offer', title: 'New offer' }), names({ by: 'package', package: 'new-offer', title: null })]).toEqual([['New offer', 'new-offer'], ['new-offer', '']])
  expect([['4711', 'Service'], ['99', null], ['', null]].map(([costCentre, title]) => names({ by: 'cost_centre', costCentre: costCentre!, title: title ?? null }))).toEqual([['4711 Service', ''], ['99', ''], ['No cost centre', '']])
  expect([names({ by: 'day', at: '2026-12-28' }), names({ by: 'week', at: '2026-12-28' }), names({ by: 'month', at: '2026-12' }), names({ by: 'week', at: '2026-12-28' }, de)]).toEqual([
    ['Mon, 28 Dec 2026', ''], ['Week 53', 'from 28 Dec 2026'], ['December 2026', ''], ['Woche 53', 'ab 28.12.2026'],
  ])
})

test('the number of a week is the one of the calendars, also in a year with 53 and over New Year', () => {
  expect(['2020-12-28', '2021-01-04', '2024-12-30', '2025-12-29', '2026-01-05', '2026-12-21', '2026-12-28', '2027-01-04', '2023-01-02'].map(weekOf)).toEqual([53, 1, 1, 1, 2, 52, 53, 1, 1])
})

test('what stands beside a time is named as it fits', () => {
  expect(TIMES.map((name) => besideIn(en, 'before', { name }))).toEqual([
    'the day before', 'the day before', 'the week before', 'the week before', 'the 7 days before', 'the 30 days before', 'the 90 days before', 'the month before', 'the month before', 'the quarter before', 'the quarter before',
    'the 6 months before', 'the 12 months before',
  ])
  expect([besideIn(de, 'before', { name: 'last_quarter' }), besideIn(en, 'before', { month: '2026-11' }), besideIn(en, 'before', { from: '2026-11-01', to: '2026-11-03' }), besideIn(en, 'year_ago', { name: 'today' }), besideIn(en, 'none', { name: 'today' })])
    .toEqual(['dem Quartal davor', 'the month before', 'the time before', 'a year ago', 'nothing'])
  expect([timeIn(en, { name: 'last_quarter' }), timeIn(de, { month: '2026-11' }), plain(timeIn(en, { from: '2026-11-01', to: '2026-12-03' })), timeIn(en, { from: '2026-11-01', to: '' })]).toEqual(['Last quarter', 'November 2026', '1 Nov – 3 Dec 2026', 'Two days…'])
  expect([plain(daysIn('de', { from: '2025-12-29', to: '2026-01-04' })), plain(daysIn('en', { from: '2026-12-30', to: '2026-12-30' }))]).toEqual(['29.12.2025 – 04.01.2026', '30 Dec 2026'])
  expect([groupedIn(en, { by: 'cost_centre', then: 'agent' }), groupedIn(de, { by: 'week', then: null })]).toEqual(['Cost centre, then Agent', 'Woche'])
})

test('the months to choose from are those that the area keeps, the newest first, and the one that is shown', () => {
  expect(monthsFor('2026-10-01', '2027-01-15', '2026-12')).toEqual(['2027-01', '2026-12', '2026-11', '2026-10'])
  expect(monthsFor('2026-12-01', '2026-12-30', '2025-01')).toEqual(['2026-12', '2025-01'])
  expect([monthsFor(undefined, undefined, '2026-12'), monthsFor(undefined, undefined, null)]).toEqual([['2026-12'], []])
})

test('a line that only used tools is left out, and one with a run that asked no model is not', () => {
  const nothing = { calls: 0, costUsd: '0', runs: 0, ofRuns: null }
  expect([isUsed(sums()), isUsed(sums(nothing)), isUsed(sums({ ...nothing, runs: null })), isUsed(sums({ ...nothing, ofRuns: { ...sums().ofRuns!, all: 1 } })), isUsed(sums({ ...nothing, calls: 1 }))]).toEqual([true, false, false, true, true])
})

test('people who stand in more than one line are counted where two lines say how many they are', () => {
  const centre = (costCentre: string, people: number | null) => line({ by: 'cost_centre', costCentre, title: null }, { people })
  const of = (total: number | null, ...people: Array<number | null>) => peopleInSeveral('cost_centre', { total: sums({ people: total }), lines: people.map((one, index) => centre(String(index), one)), more: 0 })
  expect([of(224, 212, 18), of(224, 212, 18, 0), of(224, 212, 18, 1), of(230, 212, 18), of(null, null, null)]).toEqual([{ count: 6 }, { count: 6 }, { count: null }, null, null])
  // what is not here could have more of them
  expect(peopleInSeveral('cost_centre', { total: sums({ people: 1 }), lines: [centre('1', 1), centre('2', 1)], more: 3 })).toBeNull()
  expect(peopleInSeveral('person', { total: sums({ people: 1 }), lines: [centre('1', 1), centre('2', 1)], more: 0 })).toBeNull()
})
