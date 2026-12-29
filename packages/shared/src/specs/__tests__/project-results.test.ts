/** SHL-5: the calendar of Results, and what is said of each number, in the words of the strings file. */
import { describe, expect, test } from 'bun:test'
import { createInstance } from 'i18next'
import en from '../../i18n/locales/en.json'
import {
  resultDays,
  resultMoney,
  resultPeriodAt,
  resultPeriodFrom,
  resultPeriodName,
  resultPeriodStep,
  resultPeriodWords,
  resultPoints,
  resultShare,
  sayResult,
  type ResultNumberName,
  type ResultNumberOf,
  type ResultWords,
} from '../project-results.ts'

const i18n = createInstance()
await i18n.init({ lng: 'en', keySeparator: false, nsSeparator: false, resources: { en: { translation: en } }, interpolation: { escapeValue: false } })
const words: ResultWords = { t: (key, values) => i18n.t(key, values ?? {}), locale: 'en-US' }

const counted = (over: Partial<ResultNumberOf> = {}): ResultNumberOf => ({ state: 'counted', value: 1, from: 8, part: null, leftOut: 0, totalUsd: null, before: null, ...over })
const none = (state: string, over: Partial<ResultNumberOf> = {}): ResultNumberOf => counted({ state, value: null, from: 0, ...over })
const said = (name: ResultNumberName, n: ResultNumberOf) => {
  const { value, change, tone, from } = sayResult(name, n, words)
  return [value, change, tone, from]
}
const NAMES: ResultNumberName[] = ['agreed', 'merged', 'sentBack', 'tested', 'differences', 'cost']

describe('the calendar', () => {
  const at = new Date('2026-12-31T23:59:59.999Z')
  const span = (p: { start: Date; end: Date } | null) => p && [p.start.toISOString(), p.end.toISOString()]

  test('the month, the quarter and the year that a moment is in, in UTC', () => {
    expect(span(resultPeriodAt('month', at))).toEqual(['2026-12-01T00:00:00.000Z', '2027-01-01T00:00:00.000Z'])
    expect(span(resultPeriodAt('quarter', at))).toEqual(['2026-10-01T00:00:00.000Z', '2027-01-01T00:00:00.000Z'])
    expect(span(resultPeriodAt('year', at))).toEqual(['2026-01-01T00:00:00.000Z', '2027-01-01T00:00:00.000Z'])
    expect(resultPeriodName(resultPeriodAt('quarter', new Date('2027-01-01T00:00:00.000Z')))).toBe('2027-01')
  })

  test('a leap day is in its February, and the February before it had none', () => {
    expect(span(resultPeriodAt('month', new Date('2028-02-29T12:00:00Z')))).toEqual(['2028-02-01T00:00:00.000Z', '2028-03-01T00:00:00.000Z'])
    expect(span(resultPeriodStep(resultPeriodFrom('year', '2028-01')!, -1))).toEqual(['2027-01-01T00:00:00.000Z', '2028-01-01T00:00:00.000Z'])
  })

  test('a period begins where one of its kind does, else it is none', () => {
    expect(span(resultPeriodFrom('quarter', '2026-07'))).toEqual(['2026-07-01T00:00:00.000Z', '2026-10-01T00:00:00.000Z'])
    for (const [kind, month] of [['quarter', '2026-08'], ['year', '2026-02'], ['month', '2026-13'], ['month', '2026-00'], ['month', '2026-1'], ['month', '26-01'], ['month', '2026-01-01'], ['month', '']] as const)
      expect([kind, month, resultPeriodFrom(kind, month)]).toEqual([kind, month, null])
  })

  test('a step goes over the turn of the year, there and back', () => {
    const p = resultPeriodFrom('quarter', '2026-10')!
    expect(resultPeriodName(resultPeriodStep(p, 1))).toBe('2027-01')
    expect(resultPeriodName(resultPeriodStep(p, -4))).toBe('2025-10')
    expect(resultPeriodStep(resultPeriodStep(p, 7), -7)).toEqual(p)
  })

  test('the small line has twelve points of the same length, each a month later; the last is the period', () => {
    for (const [kind, month] of [['month', '2026-02'], ['quarter', '2026-01'], ['year', '2026-01']] as const) {
      const p = resultPeriodFrom(kind, month)!
      const points = resultPoints(p)
      expect(points).toHaveLength(12)
      expect(points.at(-1)).toEqual(p)
      expect(new Set(points.map((x) => (x.end.getUTCFullYear() - x.start.getUTCFullYear()) * 12 + x.end.getUTCMonth() - x.start.getUTCMonth()))).toEqual(new Set([{ month: 1, quarter: 3, year: 12 }[kind]]))
      for (const [n, x] of points.slice(1).entries()) expect((x.start.getUTCFullYear() - points[n]!.start.getUTCFullYear()) * 12 + x.start.getUTCMonth() - points[n]!.start.getUTCMonth()).toBe(1)
    }
  })

  test('what a period is called', () => {
    expect(resultPeriodWords('month', '2026-10-01', words)).toBe('October 2026')
    expect(resultPeriodWords('quarter', '2026-10-01', words)).toBe('October to December 2026')
    expect(resultPeriodWords('quarter', '2025-11-01', words)).toBe('November 2025 to January 2026')
    expect(resultPeriodWords('year', '2026-01-01', words)).toBe('2026')
  })
})

describe('the words', () => {
  test('times: hours below a day, tenths below ten days, whole days from there', () => {
    const day = (hours: number) => resultDays(hours / 24, words)
    expect([0, 0.4, 0.6, 5, 23.4, 23.6, 24, 60, 24 * 9.94, 24 * 9.97, 24 * 12.4, 24 * 1200].map(day)).toEqual([
      'less than an hour', 'less than an hour', '1 hour', '5 hours', '23 hours', '1 day', '1 day', '2.5 days', '9.9 days', '10 days', '12 days', '1,200 days',
    ])
  })

  test('shares and money', () => {
    expect([0, 0.004, 0.226, 1].map((n) => resultShare(n, words))).toEqual(['0%', '0%', '23%', '100%'])
    expect([0, 0.001, 0.0049, 0.005, 1.166, 1234.5].map((n) => resultMoney(n, words))).toEqual(['$0.00', 'less than $0.01', 'less than $0.01', '$0.01', '$1.17', '$1,234.50'])
  })

  test('what it was counted from, one and many', () => {
    expect(said('agreed', counted({ value: 4, from: 7 }))).toEqual(['4 days', null, 'same', 'Middle value of 7 requirements documents'])
    expect(said('merged', counted({ value: 1, from: 9, leftOut: 1 }))).toEqual(['1 day', null, 'same', 'Middle value of 9 finished items. 1 more had no agreed requirements or no merged pull request.'])
    expect(said('sentBack', counted({ value: 0.25, from: 8, part: 2 }))).toEqual(['25%', null, 'same', '2 of 8 items, each counted once'])
    expect(said('tested', counted({ value: 0.5, from: 6, part: 3 }))).toEqual(['50%', null, 'same', '3 of 6 criteria'])
    expect(said('cost', counted({ value: 2, from: 5, totalUsd: 10 }))).toEqual(['$2.00', null, 'same', '$10.00 in all'])
    expect(said('cost', counted({ value: 2, from: 5, totalUsd: 10, leftOut: 3 }))[3]).toBe('$10.00 in all, work without a known cost not counted')
  })

  test('against the period before: shorter, less sent back, more tested and cheaper are good', () => {
    const against = (name: ResultNumberName, value: number, before: number) => said(name, counted({ value, before: { value: before, from: 8, part: 1 } })).slice(1, 3)
    expect(against('agreed', 3, 5)).toEqual(['2 days faster', 'good'])
    expect(against('merged', 5, 4.5)).toEqual(['12 hours slower', 'bad'])
    expect(against('sentBack', 0.1, 0.2)).toEqual(['was 20%', 'good'])
    expect(against('sentBack', 0.3, 0.2)).toEqual(['was 20%', 'bad'])
    expect(against('tested', 0.9, 0.8)).toEqual(['was 80%', 'good'])
    expect(against('tested', 0.7, 0.8)).toEqual(['was 80%', 'bad'])
    expect(against('cost', 1, 1.5)).toEqual(['$0.50 less', 'good'])
    expect(against('cost', 1.5, 1)).toEqual(['$0.50 more', 'bad'])
  })

  test('two values that read the same are the same', () => {
    expect(said('agreed', counted({ value: 3.01, before: { value: 3.04, from: 5, part: null } })).slice(1, 3)).toEqual(['as before', 'same'])
    expect(said('sentBack', counted({ value: 0.201, before: { value: 0.199, from: 5, part: 1 } })).slice(1, 3)).toEqual(['as before', 'same'])
    expect(said('cost', counted({ value: 0.001, before: { value: 0.002, from: 5, part: null } })).slice(1, 3)).toEqual(['as before', 'same'])
  })

  test('differences say how many were found too late, whatever the period before had', () => {
    expect(said('differences', counted({ value: 1, from: 6, part: 6 }))).toEqual(['6 of 6', 'none found too late', 'good', 'Code and documents said different things'])
    expect(said('differences', counted({ value: 0.5, from: 2, part: 1, before: { value: 1, from: 3, part: 3 } }))).toEqual(['1 of 2', 'one found too late', 'bad', 'Code and documents said different things. Before: 3 of 3.'])
    // more in time than before, and yet one too late: green or amber is not better or worse here
    const { tone, toneSays } = sayResult('differences', counted({ value: 0.875, from: 8, part: 7, before: { value: 0.5, from: 4, part: 2 } }), words)
    expect([tone, toneSays]).toEqual(['bad', null])
    expect(said('differences', counted({ value: 0, from: 4, part: 0 }))[1]).toBe('4 found too late')
  })

  test('without a value: why, how many there are, never a number, never a comparison', () => {
    const before = { value: 0.5, from: 9, part: 3 }
    expect(said('merged', none('few', { from: 1, before }))).toEqual(['Not enough yet, from 5 finished items on', null, 'same', '1 finished item has both'])
    expect(said('merged', none('few', { from: 0, leftOut: 4 }))[3]).toBe('0 finished items have both. 4 more had no agreed requirements or no merged pull request.')
    expect(said('agreed', none('few', { from: 2 }))).toEqual(['Not enough yet, from 5 agreed requirements on', null, 'same', '2 were agreed in this time'])
    expect(said('sentBack', none('few', { from: 1 }))).toEqual(['Not enough yet, from 5 items in review or finished on', null, 'same', '1 item came to review or was finished'])
    expect(said('tested', none('few', { from: 4, part: 2 }))).toEqual(['Not enough yet, from 5 criteria on', null, 'same', '2 of 4 criteria'])
    expect(said('tested', none('no_release'))).toEqual(['No release yet', null, 'same', 'No release was frozen in this time'])
    expect(said('differences', none('no_release', { from: 1 }))).toEqual(['No release yet', null, 'same', '1 was found. The first frozen release shows whether that was in time'])
    expect(said('differences', none('none_found'))).toEqual(['None found', null, 'same', 'No place was found in this time where code and documents say different things'])
    expect(said('differences', none('none_found', { before }))[3]).toBe('No place was found in this time where code and documents say different things. Before: 3 of 9.')
    // one of an old handbook is not of this time, but "None found" would read as if there were none at all
    expect(said('differences', none('none_found', { leftOut: 96 }))).toEqual(['96 from old documents', null, 'same', 'No place was found in this time where code and documents say different things. 96 from old documents wait for a decision today, and do not count here.'])
    expect(said('differences', none('none_found', { leftOut: 1, before }))).toEqual(['1 from old documents', null, 'same', 'No place was found in this time where code and documents say different things. Before: 3 of 9. 1 from old documents waits for a decision today, and does not count here.'])
    expect(said('differences', none('no_release', { from: 2, leftOut: 3 }))).toEqual(['No release yet', null, 'same', '2 were found. The first frozen release shows whether that was in time. 3 from old documents wait for a decision today, and do not count here.'])
    expect(said('differences', counted({ value: 1, from: 6, part: 6, leftOut: 3 }))).toEqual(['6 of 6', 'none found too late', 'good', 'Code and documents said different things. 3 from old documents wait for a decision today, and do not count here.'])
    expect(said('cost', none('few', { from: 3 }))).toEqual(['Not enough yet, from 5 finished items on', null, 'same', '3 items were finished in this time'])
    expect(said('cost', none('no_agent', { from: 6 }))[0]).toBe('No agent worked in this time')
    expect(said('cost', none('cost_unknown', { from: 6 }))[0]).toBe('Cost not known')
    for (const name of NAMES) expect(said(name, none('failed'))).toEqual(['Could not be counted just now', null, 'same', ''])
    for (const name of NAMES) for (const state of ['few', 'no_release', 'none_found', 'no_agent', 'cost_unknown', 'failed', 'a state of tomorrow']) expect(sayResult(name, none(state, { before }), words).value).not.toMatch(/%|\$|\b0\b/)
  })

  test('each number has a name and a sentence of its own, and none names a person or leaves a gap', () => {
    const all = NAMES.map((name) => sayResult(name, counted({ part: 1, totalUsd: 1 }), words))
    expect(new Set(all.map((n) => n.name)).size).toBe(6)
    expect(new Set(all.map((n) => n.how)).size).toBe(6)
    for (const n of all) for (const text of Object.values(n)) if (typeof text === 'string') expect(text).not.toMatch(/specs\.results|\{\{|undefined|null|NaN/)
  })
})
